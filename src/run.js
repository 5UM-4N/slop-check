// The whole check in one call. The CLI and the GitHub Action both start here.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkCommit, checkFile, MAX_LINE_LENGTH } from './check.js';
import { tracksMultilineStrings } from './comments.js';
import { enabledRules, isIgnored, loadConfig } from './config.js';
import { parseDiff } from './diff.js';
import { hasGoGeneratedHeader } from './generated.js';
import { defaultBaseRef, findBase, findBaseFromSha, findRepoRoot, getAllFiles, getCommentPrefix, getCommits, getDiffText, readCommitMessage, readSourceLines, requireCommits, SlopCheckError } from './git.js';
import { getExtension, getLanguage, getRuleExtension } from './languages.js';
import { scoreFindings } from './score.js';

// Enough for a licence block and a `//go:build` line ahead of the marker.
const HEADER_LINES = 40;

// The lines to look for a generated-code header in. A Go file a change modifies keeps its
// header above the diff, so it is read from the working tree; a file that is gone from it
// still has the lines the diff added.
function headerLines(root, file) {
  try {
    return readFileSync(join(root, file.path), 'utf8').split('\n', HEADER_LINES);
  } catch {
    return file.lines;
  }
}

function countScannedLines(files) {
  let count = 0;
  for (const file of files) {
    for (const line of file.lines) {
      if (line.text.trim() !== '' && line.text.length <= MAX_LINE_LENGTH) {
        count += 1;
      }
    }
  }
  return count;
}

function runCommitMessageCheck(options) {
  if (!options.commitMsg) {
    throw new SlopCheckError('--commit-msg needs a commit message file');
  }
  let config = options.config;
  if (!config) {
    try {
      config = loadConfig(findRepoRoot(options.cwd));
    } catch {
      config = loadConfig(options.cwd);
    }
  }
  const enabled = enabledRules(config);
  const commentPrefix = getCommentPrefix(options.cwd);
  const message = readCommitMessage(resolve(options.cwd, options.commitMsg), options.commitMsg, commentPrefix);
  const findings = checkCommit({ sha: 'message', message }, enabled);
  const addedLines = message.split('\n').filter((line) => line.trim() !== '').length;
  const score = scoreFindings(findings, addedLines);
  return {
    base: null,
    baseMissing: false,
    mode: 'commit-msg',
    files: 0,
    addedLines,
    findings,
    score: score.score,
    label: score.label,
    color: score.color,
  };
}

export function runCheck(options) {
  if (options.mode === 'commit-msg') {
    return runCommitMessageCheck(options);
  }
  const isStdin = options.mode === 'stdin';
  const root = isStdin ? options.cwd : findRepoRoot(options.cwd);
  const config = options.config || loadConfig(root);
  const enabled = enabledRules(config);
  const isChecked = (path) => !isIgnored(path, config) && getLanguage(path) !== null;

  let base = null;
  let baseMissing = false;
  let files;
  let commits = [];

  if (isStdin) {
    files = parseDiff(options.diffText || '').filter((file) => isChecked(file.path));
  } else if (options.mode === 'all') {
    files = getAllFiles(root, isChecked);
  } else if (options.mode === 'staged') {
    files = parseDiff(getDiffText(root, { mode: 'staged' })).filter((file) => isChecked(file.path));
  } else {
    requireCommits(root);
    if (options.baseSha) {
      base = findBaseFromSha(root, options.baseSha);
    } else if (options.ref) {
      base = findBase(root, options.ref);
    } else {
      const detected = defaultBaseRef(root);
      if (detected === null) {
        baseMissing = true;
      } else {
        base = findBase(root, detected);
      }
    }
    const diffText = getDiffText(root, { mode: 'branch', base: base ? base.sha : null });
    files = parseDiff(diffText).filter((file) => isChecked(file.path));
    commits = base ? getCommits(root, base.sha) : [];
  }

  // A generated Go file is named by a comment line, not by its path, so the skip comes after
  // the paths are known and the header has been read (#152).
  files = files.filter((file) => {
    if (getExtension(file.path) !== 'go') {
      return true;
    }
    const lines = options.mode === 'all' || isStdin ? file.lines : headerLines(root, file);
    return !hasGoGeneratedHeader(lines);
  });

  const hasOverrides = Boolean(config.overrides?.length);
  const findings = [];
  for (const file of files) {
    const sourceLines = options.mode !== 'all' && !isStdin && tracksMultilineStrings(getRuleExtension(file.path))
      ? readSourceLines(root, file.path, options.mode === 'staged')
      : null;
    const fileEnabled = hasOverrides ? enabledRules(config, file.path) : enabled;
    findings.push(...checkFile({ ...file, sourceLines }, fileEnabled));
  }
  for (const commit of commits) {
    findings.push(...checkCommit(commit, enabled));
  }

  const addedLines = countScannedLines(files);
  const score = scoreFindings(findings, addedLines);
  return {
    base: base ? base.name : null,
    baseMissing,
    mode: options.mode,
    files: files.length,
    addedLines,
    findings,
    score: score.score,
    label: score.label,
    color: score.color,
  };
}
