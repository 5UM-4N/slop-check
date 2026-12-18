#!/usr/bin/env node
// Runs slop-check with every rule enabled against a pinned set of human-written
// repositories to measure false-positive rates before changing or adding a rule.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { SlopCheckError } from '../src/git.js';
import { RULES } from '../src/rules.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const BIN_PATH = fileURLToPath(new URL('../bin/slop-check.js', import.meta.url));
export const DEFAULT_CACHE_DIR = join(ROOT_DIR, '.calibrate-cache');

export const REPOS = [
  {
    name: 'express',
    url: 'https://github.com/expressjs/express.git',
    commit: '43fca52d28a422c8be48fd489cbd4f2d6152bab6',
  },
  {
    name: 'requests',
    url: 'https://github.com/psf/requests.git',
    commit: '76dfda3dbbe33933fa68700320ad889a3b97aa6a',
  },
  {
    name: 'cobra',
    url: 'https://github.com/spf13/cobra.git',
    commit: '27be41434d8149d6d08273b751ec070ad9bf6479',
  },
  {
    name: 'ky',
    url: 'https://github.com/sindresorhus/ky.git',
    commit: '1feef4d0774c3704a5bf1e36f3c9f4e10367b72a',
  },
];

const HELP = `Usage: npm run calibrate [-- options]
       node scripts/calibrate.js [options]

Clones four pinned human-written repos (express, requests, cobra, ky) into
.calibrate-cache/ once, reuses them on later runs, and runs slop-check
--all --json with every rule turned on (em-dash included).

Options:
  --rule <id>         print every finding of one rule with file and line
  --json              print machine-readable JSON instead of text
  --cache-dir <path>  store cloned repos in <path> instead of .calibrate-cache
  -h, --help          show this help

Examples:
  npm run calibrate
  npm run calibrate -- --rule em-dash
  node scripts/calibrate.js --json

Exit codes: 0 done, 2 invalid arguments, git failure, or check failure.
`;

const CLI_OPTIONS = {
  rule: { type: 'string' },
  json: { type: 'boolean' },
  'cache-dir': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const MAX_SNIPPET_LENGTH = 120;
const MAX_JSON_BUFFER = 64 * 1024 * 1024;
const CACHE_MARKER_FILE = '.slop-check-calibrate';
const CACHE_MARKER_OWNER = 'slop-check-calibrate';

export function parseCliArgs(argv, rules = RULES) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: CLI_OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new SlopCheckError(`${error.message}. Run with --help.`);
  }
  if (parsed.positionals.length > 0) {
    throw new SlopCheckError(`unexpected argument "${parsed.positionals[0]}". Run with --help.`);
  }
  const flags = parsed.values;
  if (flags.rule !== undefined) {
    const knownIds = rules.map((rule) => rule.id);
    if (!knownIds.includes(flags.rule)) {
      throw new SlopCheckError(`unknown rule "${flags.rule}". Valid rules: ${knownIds.join(', ')}`);
    }
  }
  if (flags['cache-dir'] !== undefined && flags['cache-dir'].trim() === '') {
    throw new SlopCheckError('--cache-dir must not be empty');
  }
  return {
    help: Boolean(flags.help),
    json: Boolean(flags.json),
    rule: flags.rule ?? null,
    cacheDir: flags['cache-dir'] ? resolve(flags['cache-dir']) : DEFAULT_CACHE_DIR,
  };
}

export function allRulesConfig(rules = RULES) {
  const settings = Object.fromEntries(rules.map((rule) => [rule.id, 'on']));
  return { rules: settings };
}

function runGit(args, cwd) {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    const stderr = String(error.stderr || error.message).trim();
    const firstLine = stderr.split('\n')[0] || 'unknown git error';
    throw new SlopCheckError(`git ${args[0]} failed: ${firstLine}`);
  }
}

function pathExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function isRealDirectory(path) {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function markerPath(repoDir) {
  return join(repoDir, '.git', CACHE_MARKER_FILE);
}

function writeCacheMarker(repoDir, repoName) {
  const payload = { managedBy: CACHE_MARKER_OWNER, repo: repoName };
  writeFileSync(markerPath(repoDir), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function isOwnedCacheRepo(repoDir, repoName) {
  if (!isRealDirectory(repoDir) || !isRealDirectory(join(repoDir, '.git'))) {
    return false;
  }
  const path = markerPath(repoDir);
  try {
    if (!lstatSync(path).isFile()) {
      return false;
    }
    const marker = JSON.parse(readFileSync(path, 'utf8'));
    if (marker?.managedBy !== CACHE_MARKER_OWNER || marker?.repo !== repoName) {
      return false;
    }
    const top = runGit(['rev-parse', '--show-toplevel'], repoDir).trim();
    return realpathSync(top) === realpathSync(repoDir);
  } catch {
    return false;
  }
}

function readHeadCommit(repoDir) {
  try {
    return runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], repoDir).trim();
  } catch {
    return null;
  }
}

function assertCleanWorkingTree(repoDir) {
  const status = runGit(['status', '--porcelain', '--untracked-files=all', '--ignored'], repoDir);
  if (status.trim() !== '') {
    throw new SlopCheckError(
      `${repoDir} has local modifications or untracked files (including ignored files). Clean or remove it, or use a different --cache-dir.`,
    );
  }
}

// runRepoCheck writes .slopcheckrc.json and removes it when the check ends. A run that
// was stopped mid-check (Ctrl-C) leaves it behind, and the clean check below would then
// refuse the cache. The file is ours only while git does not track it.
function removeLeftoverConfig(repoDir) {
  const status = runGit(['status', '--porcelain', '--untracked-files=all', '--', '.slopcheckrc.json'], repoDir);
  if (status.trim() === '?? .slopcheckrc.json') {
    unlinkSync(join(repoDir, '.slopcheckrc.json'));
  }
}

function hasCommit(repoDir, commit) {
  try {
    runGit(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], repoDir);
    return true;
  } catch {
    return false;
  }
}

function fetchCommit(repoDir, url, commit) {
  try {
    runGit(['remote', 'set-url', 'origin', url], repoDir);
  } catch {
    runGit(['remote', 'add', 'origin', url], repoDir);
  }
  try {
    runGit(['fetch', '--depth', '1', '--no-tags', 'origin', commit], repoDir);
  } catch {
    // Some remotes (including local test repos) disallow fetching a raw SHA directly.
    runGit(['fetch', '--no-tags', 'origin'], repoDir);
  }
}

export function ensureRepo(repo, cacheDir, options = {}) {
  const log = options.log || (() => {});
  if (pathExists(cacheDir) && !isRealDirectory(cacheDir)) {
    throw new SlopCheckError(`${cacheDir} exists and is not a directory. Choose a different --cache-dir.`);
  }
  mkdirSync(cacheDir, { recursive: true });
  const repoDir = join(cacheDir, repo.name);

  if (pathExists(repoDir)) {
    if (!isOwnedCacheRepo(repoDir, repo.name)) {
      throw new SlopCheckError(
        `${repoDir} already exists and is not a calibration cache checkout for ${repo.name}. Remove it or choose a different --cache-dir.`,
      );
    }
    removeLeftoverConfig(repoDir);
    assertCleanWorkingTree(repoDir);
    if (readHeadCommit(repoDir) === repo.commit) {
      return { dir: repoDir, cached: true };
    }
  } else {
    mkdirSync(repoDir);
    runGit(['init', '-q'], repoDir);
    writeCacheMarker(repoDir, repo.name);
  }

  if (!hasCommit(repoDir, repo.commit)) {
    log(`Fetching ${repo.name} (${repo.commit.slice(0, 7)})...\n`);
    fetchCommit(repoDir, repo.url, repo.commit);
  }
  runGit(['checkout', '--detach', '--quiet', '--no-overwrite-ignore', repo.commit], repoDir);

  const verifiedHead = readHeadCommit(repoDir);
  if (verifiedHead !== repo.commit) {
    throw new SlopCheckError(
      `${repo.name}: expected commit ${repo.commit}, got ${verifiedHead || 'none'}`,
    );
  }
  return { dir: repoDir, cached: false };
}

export function runRepoCheck(repoDir, options = {}) {
  const binPath = options.binPath || BIN_PATH;
  const rules = options.rules || RULES;
  const rcPath = join(repoDir, '.slopcheckrc.json');
  const hadConfig = existsSync(rcPath);
  const originalConfig = hadConfig ? readFileSync(rcPath) : null;

  writeFileSync(rcPath, `${JSON.stringify(allRulesConfig(rules), null, 2)}\n`, 'utf8');
  try {
    const stdout = execFileSync(process.execPath, [binPath, '--all', '--json'], {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_JSON_BUFFER,
    });
    return JSON.parse(stdout);
  } catch (error) {
    const stderr = String(error.stderr || error.message).trim();
    const firstLine = stderr.split('\n')[0] || 'slop-check failed';
    throw new SlopCheckError(`check failed in ${repoDir}: ${firstLine}`);
  } finally {
    if (hadConfig) {
      writeFileSync(rcPath, originalConfig);
    } else if (existsSync(rcPath)) {
      unlinkSync(rcPath);
    }
  }
}

function perThousand(count, totalLines) {
  return totalLines > 0 ? (count * 1000) / totalLines : 0;
}

function formatRate(count, totalLines) {
  return perThousand(count, totalLines).toFixed(2);
}

export function summarizeResults(repoRuns, rules = RULES) {
  const repos = repoRuns.map(({ repo, result }) => ({
    name: repo.name,
    url: repo.url,
    commit: repo.commit,
    files: result.files,
    addedLines: result.addedLines,
    findings: result.findings.length,
  }));
  const totalFiles = repos.reduce((sum, item) => sum + item.files, 0);
  const totalLines = repos.reduce((sum, item) => sum + item.addedLines, 0);

  const countMap = new Map();
  for (const rule of rules) {
    const byRepo = Object.fromEntries(repos.map((repo) => [repo.name, 0]));
    countMap.set(rule.id, byRepo);
  }
  for (const { repo, result } of repoRuns) {
    for (const finding of result.findings) {
      const byRepo = countMap.get(finding.rule);
      if (byRepo) {
        byRepo[repo.name] += 1;
      }
    }
  }

  const ruleRows = rules.map((rule) => {
    const counts = countMap.get(rule.id);
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    return {
      id: rule.id,
      defaultOn: rule.defaultOn,
      scope: rule.scope,
      counts,
      total,
      per1k: Number(perThousand(total, totalLines).toFixed(4)),
    };
  });

  const lineRules = ruleRows.filter((row) => row.scope === 'line');
  const defaultByRepo = Object.fromEntries(repos.map((repo) => [repo.name, 0]));
  const allByRepo = Object.fromEntries(repos.map((repo) => [repo.name, 0]));
  for (const row of lineRules) {
    for (const repo of repos) {
      allByRepo[repo.name] += row.counts[repo.name];
      if (row.defaultOn) {
        defaultByRepo[repo.name] += row.counts[repo.name];
      }
    }
  }
  const defaultTotal = Object.values(defaultByRepo).reduce((sum, n) => sum + n, 0);
  const allTotal = Object.values(allByRepo).reduce((sum, n) => sum + n, 0);

  return {
    repos,
    totalFiles,
    totalLines,
    rules: ruleRows,
    totals: {
      defaultRules: {
        counts: defaultByRepo,
        total: defaultTotal,
        per1k: Number(perThousand(defaultTotal, totalLines).toFixed(4)),
      },
      allRules: {
        counts: allByRepo,
        total: allTotal,
        per1k: Number(perThousand(allTotal, totalLines).toFixed(4)),
      },
    },
  };
}

function sanitizeSnippet(text) {
  // Strip control bytes so untrusted repo contents cannot inject terminal escape sequences.
  const cleaned = text.replace(/\r$/, '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  if (cleaned.length <= MAX_SNIPPET_LENGTH) {
    return cleaned;
  }
  return `${cleaned.slice(0, MAX_SNIPPET_LENGTH - 3)}...`;
}

function readSourceLine(repoDir, relPath, lineNumber, fileCache) {
  const key = `${repoDir}\0${relPath}`;
  let lines = fileCache.get(key);
  if (lines === undefined) {
    try {
      lines = readFileSync(join(repoDir, relPath), 'utf8').split('\n');
    } catch {
      lines = null;
    }
    fileCache.set(key, lines);
  }
  if (!lines || lineNumber < 1 || lineNumber > lines.length) {
    return '';
  }
  return sanitizeSnippet(lines[lineNumber - 1]);
}

function byFileThenLine(a, b) {
  if (a.file !== b.file) {
    return a.file < b.file ? -1 : 1;
  }
  return a.line - b.line;
}

export function collectRuleFindings(repoRuns, ruleId) {
  const fileCache = new Map();
  const findings = [];
  for (const { repo, dir, result } of repoRuns) {
    const matched = result.findings.filter((item) => item.rule === ruleId).sort(byFileThenLine);
    for (const item of matched) {
      findings.push({
        repo: repo.name,
        commit: repo.commit,
        file: item.file,
        line: item.line,
        message: item.message,
        text: dir && item.file ? readSourceLine(dir, item.file, item.line, fileCache) : '',
      });
    }
  }
  return findings;
}

function formatTableRow(cells, widths, rightAlign) {
  return cells
    .map((cell, index) => (rightAlign[index] ? String(cell).padStart(widths[index]) : String(cell).padEnd(widths[index])))
    .join('  ');
}

function displayCachePath(cacheDir) {
  const rel = relative(ROOT_DIR, cacheDir);
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
    return rel.replace(/\\/g, '/');
  }
  return cacheDir;
}

export function formatSummaryTable(summary, cacheDir) {
  const out = [];
  out.push(`Calibration repos (cached in ${displayCachePath(cacheDir)}):`);
  const nameWidth = Math.max('total'.length, ...summary.repos.map((repo) => repo.name.length));
  const fileWidth = Math.max(String(summary.totalFiles).length, ...summary.repos.map((repo) => String(repo.files).length));
  const lineWidth = Math.max(String(summary.totalLines).length, ...summary.repos.map((repo) => String(repo.addedLines).length));
  for (const repo of summary.repos) {
    out.push(
      `  ${repo.name.padEnd(nameWidth)}  ${repo.commit.slice(0, 7)}  ${String(repo.files).padStart(fileWidth)} files  ${String(repo.addedLines).padStart(lineWidth)} lines`,
    );
  }
  out.push(
    `  ${'total'.padEnd(nameWidth)}           ${String(summary.totalFiles).padStart(fileWidth)} files  ${String(summary.totalLines).padStart(lineWidth)} lines`,
  );
  out.push('');

  const lineRules = summary.rules.filter((row) => row.scope === 'line');
  const commitRules = summary.rules.filter((row) => row.scope === 'commit');
  const repoNames = summary.repos.map((repo) => repo.name);
  const headers = ['Rule', ...repoNames, 'total', 'per 1k'];
  const rightAlign = [false, ...repoNames.map(() => true), true, true];

  const displayLabel = (row) => (row.defaultOn ? row.id : `${row.id} *`);
  const dataRows = lineRules.map((row) => [
    displayLabel(row),
    ...repoNames.map((name) => String(row.counts[name])),
    String(row.total),
    formatRate(row.total, summary.totalLines),
  ]);
  const totalRows = [
    [
      'default rules',
      ...repoNames.map((name) => String(summary.totals.defaultRules.counts[name])),
      String(summary.totals.defaultRules.total),
      formatRate(summary.totals.defaultRules.total, summary.totalLines),
    ],
    [
      'all rules',
      ...repoNames.map((name) => String(summary.totals.allRules.counts[name])),
      String(summary.totals.allRules.total),
      formatRate(summary.totals.allRules.total, summary.totalLines),
    ],
  ];

  const allRows = [headers, ...dataRows, ...totalRows];
  const widths = headers.map((_, index) => Math.max(...allRows.map((row) => row[index].length)));
  const divider = widths.map((width) => '-'.repeat(width)).join('  ');

  out.push(formatTableRow(headers, widths, rightAlign));
  out.push(divider);
  for (const row of dataRows) {
    out.push(formatTableRow(row, widths, rightAlign));
  }
  out.push(divider);
  for (const row of totalRows) {
    out.push(formatTableRow(row, widths, rightAlign));
  }
  out.push('');

  const notes = [];
  if (lineRules.some((row) => !row.defaultOn)) {
    notes.push('* off by default.');
  }
  if (commitRules.length > 0) {
    const names = commitRules.map((row) => row.id).join(', ');
    notes.push(`Commit-only rules (${names}) are not checked by --all.`);
  }
  if (notes.length > 0) {
    out.push(notes.join(' '));
  }
  return `${out.join('\n')}\n`;
}

export function formatRuleReport(summary, ruleId, findings) {
  const rule = summary.rules.find((item) => item.id === ruleId);
  const per1k = formatRate(findings.length, summary.totalLines);
  const out = [
    `Rule: ${ruleId} (${findings.length} ${findings.length === 1 ? 'finding' : 'findings'} across ${summary.totalLines} lines, ${per1k} per 1k lines)`,
  ];
  if (rule && rule.scope === 'commit') {
    out.push(`Note: ${ruleId} only checks commit messages and is not exercised by --all.`);
  }
  if (findings.length === 0) {
    out.push('', 'No findings.');
    return `${out.join('\n')}\n`;
  }

  for (const repo of summary.repos) {
    const repoFindings = findings.filter((item) => item.repo === repo.name);
    if (repoFindings.length === 0) {
      continue;
    }
    const word = repoFindings.length === 1 ? 'finding' : 'findings';
    out.push('', `${repo.name} (${repo.commit.slice(0, 7)})  ${repoFindings.length} ${word}`);
    for (const item of repoFindings) {
      const location = `${item.file}:${item.line}`;
      out.push(item.text ? `  ${location}  ${item.text}` : `  ${location}`);
    }
  }
  return `${out.join('\n')}\n`;
}

export function runCalibration(options = {}) {
  const repos = options.repos || REPOS;
  const rules = options.rules || RULES;
  const cacheDir = options.cacheDir || DEFAULT_CACHE_DIR;
  const binPath = options.binPath || BIN_PATH;
  const log = options.log || (() => {});

  const repoRuns = [];
  for (const repo of repos) {
    const { dir } = ensureRepo(repo, cacheDir, { log });
    log(`Checking ${repo.name}...\n`);
    const result = runRepoCheck(dir, { binPath, rules });
    repoRuns.push({ repo, dir, result });
  }
  const summary = summarizeResults(repoRuns, rules);
  const findings = options.rule ? collectRuleFindings(repoRuns, options.rule) : null;
  return { summary, findings, repoRuns };
}

export function buildJsonPayload(summary, options = {}) {
  const cacheLabel = displayCachePath(options.cacheDir || DEFAULT_CACHE_DIR);
  if (!options.rule) {
    return { cacheDir: cacheLabel, ...summary };
  }
  const findings = options.findings || [];
  const ruleRow = summary.rules.find((row) => row.id === options.rule);
  const repos = summary.repos.map((repo) => ({
    ...repo,
    findings: ruleRow ? ruleRow.counts[repo.name] : 0,
  }));
  return {
    rule: options.rule,
    cacheDir: cacheLabel,
    repos,
    totalFiles: summary.totalFiles,
    totalLines: summary.totalLines,
    totalFindings: findings.length,
    per1k: Number(perThousand(findings.length, summary.totalLines).toFixed(4)),
    findings,
  };
}

function main(argv) {
  const flags = parseCliArgs(argv);
  if (flags.help) {
    process.stdout.write(HELP);
    return 0;
  }

  const log = (message) => process.stderr.write(message);
  const { summary, findings } = runCalibration({
    cacheDir: flags.cacheDir,
    rule: flags.rule,
    log,
  });

  if (flags.json) {
    const payload = buildJsonPayload(summary, {
      cacheDir: flags.cacheDir,
      rule: flags.rule,
      findings,
    });
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }

  if (flags.rule) {
    process.stdout.write(formatRuleReport(summary, flags.rule, findings));
  } else {
    process.stdout.write(formatSummaryTable(summary, flags.cacheDir));
  }
  return 0;
}

function isDirectEntry() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isDirectEntry()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (error instanceof SlopCheckError) {
      process.stderr.write(`calibrate: ${error.message}\n`);
    } else {
      process.stderr.write(`${error.stack ?? error}\n`);
    }
    process.exitCode = 2;
  }
}
