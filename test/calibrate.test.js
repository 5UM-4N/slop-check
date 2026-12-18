import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  allRulesConfig,
  buildJsonPayload,
  DEFAULT_CACHE_DIR,
  ensureRepo,
  formatRuleReport,
  formatSummaryTable,
  parseCliArgs,
  REPOS,
  runCalibration,
  runRepoCheck,
  summarizeResults,
} from '../scripts/calibrate.js';
import { EM_DASH, RULES } from '../src/rules.js';
import { commitFile, git, makeRepo, makeTempDir } from './helpers.js';

const SCRIPT = fileURLToPath(new URL('../scripts/calibrate.js', import.meta.url));

function runScript(args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('REPOS pins the four human-written repos at full commit SHAs and cache dir is git-ignored', () => {
  assert.deepEqual(REPOS.map((repo) => repo.name), ['express', 'requests', 'cobra', 'ky']);
  for (const repo of REPOS) {
    assert.match(repo.url, /^https:\/\/github\.com\/[^/]+\/[^/]+\.git$/);
    assert.match(repo.commit, /^[0-9a-f]{40}$/);
  }
  const gitignore = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8');
  assert.match(gitignore, /^\.calibrate-cache\/?$/m);
});

test('allRulesConfig turns every rule on, including off-by-default rules', () => {
  const config = allRulesConfig();
  assert.equal(config.rules['em-dash'], 'on');
  assert.equal(config.rules['ai-attribution'], 'on');
  for (const rule of RULES) {
    assert.equal(config.rules[rule.id], 'on', rule.id);
  }
});

test('parseCliArgs accepts valid flags and rejects bad inputs', () => {
  assert.deepEqual(parseCliArgs([]), {
    help: false,
    json: false,
    rule: null,
    cacheDir: DEFAULT_CACHE_DIR,
  });

  const parsed = parseCliArgs(['--rule', 'em-dash', '--json', '--cache-dir', 'tmp-cache']);
  assert.equal(parsed.rule, 'em-dash');
  assert.equal(parsed.json, true);
  assert.ok(parsed.cacheDir.endsWith('tmp-cache'));

  assert.throws(() => parseCliArgs(['--rule', 'not-a-rule']), /unknown rule "not-a-rule"/);
  assert.throws(() => parseCliArgs(['--unknown']), /Run with --help/);
  assert.throws(() => parseCliArgs(['extra']), /unexpected argument "extra"/);
  assert.throws(() => parseCliArgs(['--cache-dir', '   ']), /--cache-dir must not be empty/);
});

test('ensureRepo clones a pinned commit once, reuses the cache, and updates when pinned commit changes', (t) => {
  const origin = makeRepo(t);
  const firstSha = git(origin, 'rev-parse', 'HEAD').trim();
  commitFile(origin, 'later.js', 'const b = 2;\n', 'feat: second commit');
  const secondSha = git(origin, 'rev-parse', 'HEAD').trim();

  const cacheDir = makeTempDir(t, 'slop-cal-cache-');
  const first = ensureRepo({ name: 'sample', url: origin, commit: firstSha }, cacheDir);
  assert.equal(first.cached, false);
  assert.equal(git(first.dir, 'rev-parse', 'HEAD').trim(), firstSha);
  assert.ok(!existsSync(join(first.dir, 'later.js')));

  // Switching to a newer pinned commit fetches and updates the cached checkout.
  const updated = ensureRepo({ name: 'sample', url: origin, commit: secondSha }, cacheDir);
  assert.equal(updated.cached, false);
  assert.equal(git(updated.dir, 'rev-parse', 'HEAD').trim(), secondSha);
  assert.ok(existsSync(join(updated.dir, 'later.js')));

  // Remove the origin to prove the next run reuses the cache without touching the remote.
  rmSync(origin, { recursive: true, force: true });
  const reused = ensureRepo({ name: 'sample', url: origin, commit: secondSha }, cacheDir);
  assert.equal(reused.cached, true);
  assert.equal(reused.dir, updated.dir);
});

test('ensureRepo refuses unowned directories, user repos, and files without deleting or mutating them', (t) => {
  const origin = makeRepo(t);
  const sha = git(origin, 'rev-parse', 'HEAD').trim();

  // Plain pre-existing folder with user files must never be deleted or initialized.
  const plainCache = makeTempDir(t, 'slop-cal-unowned-');
  const userDir = join(plainCache, 'sample');
  mkdirSync(userDir, { recursive: true });
  const userFile = join(userDir, 'keep.txt');
  writeFileSync(userFile, 'important user data\n');

  assert.throws(
    () => ensureRepo({ name: 'sample', url: origin, commit: sha }, plainCache),
    /not a calibration cache checkout for sample/,
  );
  assert.equal(readFileSync(userFile, 'utf8'), 'important user data\n');
  assert.ok(!existsSync(join(userDir, '.git')));

  // Existing user git repo (without calibration marker) must also be refused untouched.
  const repoCache = makeTempDir(t, 'slop-cal-user-git-');
  const userRepo = join(repoCache, 'sample');
  mkdirSync(userRepo, { recursive: true });
  git(userRepo, 'init', '-q', '-b', 'main');
  git(userRepo, 'config', 'user.name', 'Test');
  git(userRepo, 'config', 'user.email', 'test@example.com');
  git(userRepo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(userRepo, 'mine.js'), 'export const keep = 1;\n');
  git(userRepo, 'add', '.');
  git(userRepo, 'commit', '-q', '-m', 'chore: user commit');

  assert.throws(
    () => ensureRepo({ name: 'sample', url: origin, commit: sha }, repoCache),
    /not a calibration cache checkout for sample/,
  );
  assert.equal(readFileSync(join(userRepo, 'mine.js'), 'utf8'), 'export const keep = 1;\n');
  assert.ok(!existsSync(join(userRepo, '.git', '.slop-check-calibrate')));

  // A file at cacheDir or repoDir must fail cleanly without removal.
  const fileParent = makeTempDir(t, 'slop-cal-file-');
  const blockingFile = join(fileParent, 'not-a-dir');
  writeFileSync(blockingFile, 'stay\n');
  assert.throws(
    () => ensureRepo({ name: 'sample', url: origin, commit: sha }, blockingFile),
    /exists and is not a directory/,
  );
  assert.equal(readFileSync(blockingFile, 'utf8'), 'stay\n');

  // An owned checkout whose marker belongs to another repo must be refused.
  const wrongMarkerCache = makeTempDir(t, 'slop-cal-wrong-marker-');
  ensureRepo({ name: 'other', url: origin, commit: sha }, wrongMarkerCache);
  const ownedOther = join(wrongMarkerCache, 'other');
  writeFileSync(join(ownedOther, '.git', '.slop-check-calibrate'), JSON.stringify({ managedBy: 'slop-check-calibrate', repo: 'different' }));
  assert.throws(
    () => ensureRepo({ name: 'other', url: origin, commit: sha }, wrongMarkerCache),
    /not a calibration cache checkout for other/,
  );
});

test('ensureRepo fails clearly on dirty or untracked cache checkouts without mutating files', (t) => {
  const origin = makeRepo(t);
  const firstSha = git(origin, 'rev-parse', 'HEAD').trim();
  commitFile(origin, 'second.js', 'const b = 2;\n', 'feat: second');
  const secondSha = git(origin, 'rev-parse', 'HEAD').trim();

  const cacheDir = makeTempDir(t, 'slop-cal-dirty-');
  const { dir } = ensureRepo({ name: 'sample', url: origin, commit: firstSha }, cacheDir);

  // Modified tracked file must fail even when HEAD already matches the pinned commit.
  const trackedPath = join(dir, 'clean.js');
  writeFileSync(trackedPath, 'const edited = true;\n');
  assert.throws(
    () => ensureRepo({ name: 'sample', url: origin, commit: firstSha }, cacheDir),
    /local modifications or untracked files/,
  );
  assert.equal(readFileSync(trackedPath, 'utf8'), 'const edited = true;\n');

  // Updating to a different pinned commit must also refuse a dirty checkout untouched.
  assert.throws(
    () => ensureRepo({ name: 'sample', url: origin, commit: secondSha }, cacheDir),
    /local modifications or untracked files/,
  );
  assert.equal(readFileSync(trackedPath, 'utf8'), 'const edited = true;\n');
  assert.equal(git(dir, 'rev-parse', 'HEAD').trim(), firstSha);

  // Restore tracked file and add an untracked file: must still fail and keep the untracked file.
  writeFileSync(trackedPath, 'const a = 1;\n');
  const untrackedPath = join(dir, 'notes.txt');
  writeFileSync(untrackedPath, 'scratch\n');
  assert.throws(
    () => ensureRepo({ name: 'sample', url: origin, commit: firstSha }, cacheDir),
    /local modifications or untracked files/,
  );
  assert.equal(readFileSync(untrackedPath, 'utf8'), 'scratch\n');
});

test('ensureRepo removes a .slopcheckrc.json that a stopped run left behind', (t) => {
  const origin = makeRepo(t);
  const firstSha = git(origin, 'rev-parse', 'HEAD').trim();
  const cacheDir = makeTempDir(t, 'slop-cal-leftover-');
  const { dir } = ensureRepo({ name: 'sample', url: origin, commit: firstSha }, cacheDir);

  writeFileSync(join(dir, '.slopcheckrc.json'), '{}\n');
  const again = ensureRepo({ name: 'sample', url: origin, commit: firstSha }, cacheDir);
  assert.equal(again.cached, true);
  assert.ok(!existsSync(join(dir, '.slopcheckrc.json')));
});

test('ensureRepo refuses ignored files and never overwrites them when switching pinned commits', (t) => {
  const origin = makeRepo(t);
  commitFile(origin, '.gitignore', 'ignored.txt\n', 'chore: ignore file');
  const firstSha = git(origin, 'rev-parse', 'HEAD').trim();
  commitFile(origin, '.gitignore', '', 'chore: stop ignoring file');
  commitFile(origin, 'ignored.txt', 'tracked version from new pin\n', 'feat: track file');
  const secondSha = git(origin, 'rev-parse', 'HEAD').trim();

  const cacheDir = makeTempDir(t, 'slop-cal-ignored-');
  const { dir } = ensureRepo({ name: 'sample', url: origin, commit: firstSha }, cacheDir);

  const ignoredPath = join(dir, 'ignored.txt');
  writeFileSync(ignoredPath, 'user ignored data\n');

  // Switching to a pin that tracks ignored.txt must fail and preserve the user's file.
  assert.throws(
    () => ensureRepo({ name: 'sample', url: origin, commit: secondSha }, cacheDir),
    /local modifications or untracked files/,
  );
  assert.equal(readFileSync(ignoredPath, 'utf8'), 'user ignored data\n');
  assert.equal(git(dir, 'rev-parse', 'HEAD').trim(), firstSha);

  // Reusing the same pin with an ignored file present must also fail without removing it.
  assert.throws(
    () => ensureRepo({ name: 'sample', url: origin, commit: firstSha }, cacheDir),
    /local modifications or untracked files/,
  );
  assert.equal(readFileSync(ignoredPath, 'utf8'), 'user ignored data\n');
});

test('runRepoCheck enables em-dash and restores or removes .slopcheckrc.json', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'prose.md', `A sentence ${EM_DASH} with a dash.\n`);

  const first = runRepoCheck(dir);
  assert.ok(first.findings.some((finding) => finding.rule === 'em-dash'));
  assert.ok(!existsSync(join(dir, '.slopcheckrc.json')));

  const existing = JSON.stringify({ rules: { 'em-dash': 'off' }, maxScore: 0 });
  writeFileSync(join(dir, '.slopcheckrc.json'), existing);
  const second = runRepoCheck(dir);
  assert.ok(second.findings.some((finding) => finding.rule === 'em-dash'));
  assert.equal(readFileSync(join(dir, '.slopcheckrc.json'), 'utf8'), existing);
});

test('runCalibration summarizes per rule, per repo, per 1,000 lines, filtered JSON, and --rule output', (t) => {
  const repoA = makeRepo(t);
  commitFile(repoA, 'app.js', [
    'try {',
    '  work();',
    '} catch (err) {}',
    `// note ${EM_DASH} with \x1b[31mcontrol\x1b[0m text`,
  ].join('\n') + '\n');
  const shaA = git(repoA, 'rev-parse', 'HEAD').trim();

  const repoB = makeRepo(t);
  commitFile(repoB, 'notes.md', `Two words ${EM_DASH} another line.\n`);
  const shaB = git(repoB, 'rev-parse', 'HEAD').trim();

  const cacheDir = makeTempDir(t, 'slop-cal-run-');
  const repos = [
    { name: 'alpha', url: repoA, commit: shaA },
    { name: 'beta', url: repoB, commit: shaB },
  ];

  const { summary, findings } = runCalibration({ repos, cacheDir, rule: 'em-dash' });
  const emptyCatch = summary.rules.find((row) => row.id === 'empty-catch');
  const emDash = summary.rules.find((row) => row.id === 'em-dash');

  assert.equal(emptyCatch.counts.alpha, 1);
  assert.equal(emptyCatch.counts.beta, 0);
  assert.equal(emptyCatch.total, 1);

  assert.equal(emDash.counts.alpha, 1);
  assert.equal(emDash.counts.beta, 1);
  assert.equal(emDash.total, 2);

  assert.equal(summary.totals.defaultRules.total, 1);
  assert.equal(summary.totals.allRules.total, 3);
  assert.ok(summary.totalLines > 0);
  assert.equal(
    emDash.per1k,
    Number(((2 * 1000) / summary.totalLines).toFixed(4)),
  );

  // Unfiltered JSON reports all-rule counts per repo (alpha has 2, beta has 1).
  const fullJson = buildJsonPayload(summary, { cacheDir: DEFAULT_CACHE_DIR });
  assert.equal(fullJson.cacheDir, '.calibrate-cache');
  assert.equal(fullJson.repos.find((r) => r.name === 'alpha').findings, 2);
  assert.equal(fullJson.repos.find((r) => r.name === 'beta').findings, 1);

  // Filtered JSON reports single-rule counts per repo matching totalFindings.
  const filteredJson = buildJsonPayload(summary, {
    cacheDir: DEFAULT_CACHE_DIR,
    rule: 'em-dash',
    findings,
  });
  assert.equal(filteredJson.rule, 'em-dash');
  assert.equal(filteredJson.totalFindings, 2);
  assert.equal(filteredJson.repos.find((r) => r.name === 'alpha').findings, 1);
  assert.equal(filteredJson.repos.find((r) => r.name === 'beta').findings, 1);

  const singleRepoSummary = summarizeResults([
    {
      repo: { name: 'alpha', url: repoA, commit: shaA },
      result: {
        files: 2,
        addedLines: 5,
        findings: [
          { rule: 'empty-catch', file: 'app.js', line: 3, message: 'err' },
          { rule: 'em-dash', file: 'app.js', line: 4, message: 'dash' },
        ],
      },
    },
  ]);
  const singleFiltered = buildJsonPayload(singleRepoSummary, {
    cacheDir,
    rule: 'em-dash',
    findings: [{ repo: 'alpha', commit: shaA, file: 'app.js', line: 4, message: 'dash', text: '' }],
  });
  assert.equal(singleFiltered.totalFindings, 1);
  assert.equal(singleFiltered.repos[0].findings, 1);

  const table = formatSummaryTable(summary, DEFAULT_CACHE_DIR);
  assert.match(table, /cached in \.calibrate-cache\)/);
  assert.match(table, /alpha/);
  assert.match(table, /beta/);
  assert.match(table, /em-dash \*/);
  assert.match(table, /default rules/);
  assert.match(table, /all rules/);
  assert.match(table, /per 1k/);
  assert.match(table, /ai-attribution/);

  assert.equal(findings.length, 2);
  assert.equal(findings[0].repo, 'alpha');
  assert.equal(findings[0].file, 'app.js');
  assert.equal(findings[0].line, 4);
  assert.ok(!findings[0].text.includes('\x1b'));

  const ruleText = formatRuleReport(summary, 'em-dash', findings);
  assert.match(ruleText, /Rule: em-dash \(2 findings across/);
  assert.match(ruleText, /app\.js:4/);
  assert.match(ruleText, /notes\.md:1/);

  const commitRuleText = formatRuleReport(summary, 'ai-attribution', []);
  assert.match(commitRuleText, /only checks commit messages/);
  assert.match(commitRuleText, /No findings\./);
});

test('formatSummaryTable and formatRuleReport format per-1k rates consistently without double-rounding', () => {
  // 1 * 1000 / 542 = 1.845018... -> single rounding to 2 decimals is 1.85 in both views.
  const summary = summarizeResults([
    {
      repo: { name: 'sample', url: 'https://example.invalid/sample.git', commit: 'a'.repeat(40) },
      result: {
        files: 1,
        addedLines: 542,
        findings: [{ rule: 'em-dash', file: 'doc.md', line: 1, message: 'dash' }],
      },
    },
  ]);
  const findings = [{ repo: 'sample', commit: 'a'.repeat(40), file: 'doc.md', line: 1, message: 'dash', text: 'text' }];

  const table = formatSummaryTable(summary, DEFAULT_CACHE_DIR);
  const detail = formatRuleReport(summary, 'em-dash', findings);

  assert.match(table, /em-dash \*\s+1\s+1\s+1\.85/);
  assert.match(table, /all rules\s+1\s+1\s+1\.85/);
  assert.match(detail, /1\.85 per 1k lines/);
});

test('summarizeResults handles zero scanned lines without NaN', () => {
  const summary = summarizeResults([
    {
      repo: { name: 'empty', url: 'https://example.invalid/empty.git', commit: '0'.repeat(40) },
      result: { files: 0, addedLines: 0, findings: [] },
    },
  ]);
  assert.equal(summary.totalLines, 0);
  assert.equal(summary.totals.allRules.per1k, 0);
  for (const row of summary.rules) {
    assert.equal(row.per1k, 0);
  }
});

test('CLI --help exits 0 and invalid arguments exit 2 without cloning', () => {
  const help = runScript(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /--rule <id>/);
  assert.match(help.stdout, /--json/);

  const badRule = runScript(['--rule', 'nope']);
  assert.equal(badRule.code, 2);
  assert.match(badRule.stderr, /^calibrate: unknown rule "nope"/);

  const badFlag = runScript(['--nope']);
  assert.equal(badFlag.code, 2);
  assert.match(badFlag.stderr, /^calibrate: /);
});
