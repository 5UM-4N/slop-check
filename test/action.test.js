import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatAnnotations, runAction } from '../src/action.js';
import { commitFile, git, makeDirtyBranch, makeTempDir } from './helpers.js';

const MARKER = '<!-- slop-check -->';
const BOT = { login: 'github-actions[bot]', type: 'Bot' };

function setup(t, { eventName = 'pull_request', event, inputs = {} } = {}) {
  const repo = makeDirtyBranch(t);
  const temp = makeTempDir(t, 'slop-check-action-');
  const baseSha = git(repo, 'rev-parse', 'main').trim();
  const eventPath = join(temp, 'event.json');
  writeFileSync(eventPath, JSON.stringify(event || { pull_request: { number: 7, base: { sha: baseSha } } }));
  writeFileSync(join(temp, 'summary.md'), '');
  writeFileSync(join(temp, 'output.txt'), '');
  const env = {
    GITHUB_EVENT_NAME: eventName,
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_STEP_SUMMARY: join(temp, 'summary.md'),
    GITHUB_OUTPUT: join(temp, 'output.txt'),
    GITHUB_REPOSITORY: 'someone/app',
    GITHUB_API_URL: 'https://api.github.test',
    'INPUT_MAX-SCORE': '',
    INPUT_COMMENT: 'true',
    'INPUT_GITHUB-TOKEN': 'test-token',
    ...inputs,
  };
  return { repo, temp, env, baseSha };
}

// Records every request and answers from a list of canned responses, in order.
function fakeFetch(responses) {
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    calls.push({ url, signal: options.signal, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    const next = responses.shift() || { status: 200, json: [] };
    return { ok: next.status < 300, status: next.status, headers: { get: () => next.link || null }, json: async () => next.json };
  };
  return { calls, fetchFn };
}

function quietly(fn) {
  const write = process.stdout.write;
  process.stdout.write = () => true;
  return fn().finally(() => {
    process.stdout.write = write;
  });
}

test('pull_request uses the PR base sha and writes summary and output', async (t) => {
  const { repo, env, baseSha } = setup(t);
  const { fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /Slop score: 25\/100/);
  assert.match(summary, /empty-catch/);
  assert.ok(summary.includes(baseSha.slice(0, 7)));
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'score=25\nfindings=1\nlabel=Needs a once-over\n');
});

// A schedule run on main after the empty catch was merged: HEAD is the base, so there is no diff.
function setupMergedSchedule(t, scope) {
  const { repo, env } = setup(t, { eventName: 'schedule', event: {}, inputs: { INPUT_SCOPE: scope, INPUT_COMMENT: 'false' } });
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--ff-only', 'feature');
  return { repo, env };
}

test('scope all checks every tracked file on a schedule run', async (t) => {
  const { repo, env } = setupMergedSchedule(t, 'all');
  const { fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
});

test('scope diff on a schedule run checks nothing and does not suggest --all', async (t) => {
  const { repo, env } = setupMergedSchedule(t, '');
  const { fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /Nothing to check\./);
  assert.doesNotMatch(summary, /--all/);
});

test('an unknown scope fails the job instead of checking the diff', async (t) => {
  const { repo, env } = setupMergedSchedule(t, 'al');
  const { fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
});

test('the findings output counts every finding', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'c.js', 'debugger;\n');
  await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const output = readFileSync(env.GITHUB_OUTPUT, 'utf8');
  assert.match(output, /^findings=2$/m);
  assert.match(output, /^label=.+$/m);
});

test('creates a marked comment when none exists', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [{ id: 1, body: 'hello' }] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(calls.map((call) => [call.method, call.url]), [
    ['GET', 'https://api.github.test/repos/someone/app/issues/7/comments?per_page=100'],
    ['POST', 'https://api.github.test/repos/someone/app/issues/7/comments'],
  ]);
  assert.ok(calls[1].body.body.startsWith(MARKER));
});

test('on-findings creates a comment only for findings and refreshes a stale report', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'on-findings' } });
  const first = fakeFetch([]);
  await quietly(() => runAction({ env, fetchFn: first.fetchFn, cwd: repo }));
  assert.deepEqual(first.calls.map((call) => call.method), ['GET', 'POST']);

  commitFile(repo, 'b.js', 'export const answer = 42;\n');
  const clean = fakeFetch([]);
  await quietly(() => runAction({ env, fetchFn: clean.fetchFn, cwd: repo }));
  assert.deepEqual(clean.calls.map((call) => call.method), ['GET']);

  const stale = fakeFetch([{ status: 200, json: [{ id: 42, body: MARKER, user: BOT }] }]);
  await quietly(() => runAction({ env, fetchFn: stale.fetchFn, cwd: repo }));
  assert.deepEqual(stale.calls.map((call) => call.method), ['GET', 'PATCH']);
  assert.match(stale.calls[1].body.body, /Slop score: 0\/100/);
});

test('comment true still creates a comment on a clean PR', async (t) => {
  const { repo, env } = setup(t);
  commitFile(repo, 'b.js', 'export const answer = 42;\n');
  const { calls, fetchFn } = fakeFetch([]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(calls.map((call) => call.method), ['GET', 'POST']);
});

test('updates the existing marked comment', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [{ id: 42, body: `${MARKER}\nold`, user: BOT }] }, { status: 200, json: {} }]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(calls.map((call) => [call.method, call.url]), [
    ['GET', 'https://api.github.test/repos/someone/app/issues/7/comments?per_page=100'],
    ['PATCH', 'https://api.github.test/repos/someone/app/issues/comments/42'],
  ]);
});

const human = { id: 41, body: `${MARKER}\nquoted`, user: { login: 'reviewer', type: 'User' } };
const commentsPath = '/repos/someone/app/issues/7/comments';

async function commentRequests(t, responses) {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch(responses);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  return calls.map(({ method, url }) => `${method} ${url.replace(env.GITHUB_API_URL, '')}`);
}

test('never edits a marked comment written by a user', async (t) => {
  const requests = await commentRequests(t, [
    { status: 200, json: [human] },
    { status: 403, json: { message: 'Resource not accessible by integration' } },
    { status: 201, json: {} },
  ]);
  assert.deepEqual(requests, [`GET ${commentsPath}?per_page=100`, 'GET /user', `POST ${commentsPath}`]);
});

test('skips a marked user comment and updates the bot comment after it', async (t) => {
  const requests = await commentRequests(t, [
    { status: 200, json: [human, { ...human, id: 43 }, { id: 42, body: `${MARKER}\nold`, user: BOT }] },
    { status: 403, json: {} },
    { status: 200, json: {} },
  ]);
  assert.deepEqual(requests, [
    `GET ${commentsPath}?per_page=100`,
    'GET /user',
    'PATCH /repos/someone/app/issues/comments/42',
  ]);
});

test('with a personal token, updates the marked comment its owner wrote', async (t) => {
  const own = { id: 42, body: `${MARKER}\nold`, user: { login: 'maintainer', type: 'User' } };
  const requests = await commentRequests(t, [
    { status: 200, json: [human, own] },
    { status: 200, json: { login: 'maintainer', type: 'User' } },
    { status: 200, json: {} },
  ]);
  assert.deepEqual(requests, [
    `GET ${commentsPath}?per_page=100`,
    'GET /user',
    'PATCH /repos/someone/app/issues/comments/42',
  ]);
});

test('a 403 on the comment warns and does not fail', async (t) => {
  const { repo, env } = setup(t);
  const { fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 403, json: { message: 'Resource not accessible by integration' } }]);
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  try {
    const result = await runAction({ env, fetchFn, cwd: repo });
    assert.equal(result.failed, false);
  } finally {
    process.stdout.write = write;
  }
  assert.ok(lines.join('').includes('::warning::'));
});

test('a timed-out comment request warns and keeps the summary', async (t) => {
  const { repo, env } = setup(t);
  const fetchFn = async () => { throw new DOMException('Request timed out', 'AbortError'); };
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(result.failed, false);
  assert.match(output, /::warning::.*Request timed out/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Slop score: 25/);
});

test('comment: false makes no requests', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const { calls, fetchFn } = fakeFetch([]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(calls.length, 0);
});

test("comment: 'False' and 'FALSE' make no requests", async (t) => {
  for (const value of ['False', 'FALSE']) {
    const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: value } });
    const { calls, fetchFn } = fakeFetch([]);
    await quietly(() => runAction({ env, fetchFn, cwd: repo }));
    assert.equal(calls.length, 0, value);
  }
});

test('a score above max-score fails', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': '10', INPUT_COMMENT: 'false' } });
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: true });
});

test('push with an all-zero before falls back to the default base', async (t) => {
  const event = { before: '0'.repeat(40), after: 'x' };
  const { repo, env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.score, 25);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes since main/);
});

test('a missing base commit fails with a clear error', async (t) => {
  const event = { pull_request: { number: 7, base: { sha: 'deadbeef'.repeat(5) } } };
  const { repo, env } = setup(t, { event, inputs: { INPUT_COMMENT: 'false' } });
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  let result;
  try {
    result = await runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo });
  } finally {
    process.stdout.write = write;
  }
  assert.equal(result.failed, true);
  assert.match(lines.join(''), /::error::.*fetch-depth: 0/);
});

function targetEvent(baseSha, headSha) {
  return { pull_request: { number: 7, base: { sha: baseSha }, head: { sha: headSha } } };
}

test('pull_request_target with the base branch checked out fails instead of reporting 0 (#42)', async (t) => {
  const { repo, env, baseSha } = setup(t, { eventName: 'pull_request_target' });
  const headSha = git(repo, 'rev-parse', 'feature').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(targetEvent(baseSha, headSha)));
  git(repo, 'checkout', '-q', 'main');
  const { calls, fetchFn } = fakeFetch([]);
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  let result;
  try {
    result = await runAction({ env, fetchFn, cwd: repo });
  } finally {
    process.stdout.write = write;
  }
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(lines.join(''), /::error::slop-check: .*pull_request_target.*github\.event\.pull_request\.head\.sha/);
  assert.equal(calls.length, 0);
  assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), '');
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), '');
});

test('pull_request_target with the PR head checked out checks the PR (#42)', async (t) => {
  const { repo, env, baseSha } = setup(t, { eventName: 'pull_request_target' });
  const headSha = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(targetEvent(baseSha, headSha)));
  const { fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
});

test('pull_request_target with a merge commit that contains the PR head checks the PR (#42)', async (t) => {
  const { repo, env, baseSha } = setup(t, { eventName: 'pull_request_target', inputs: { INPUT_COMMENT: 'false' } });
  const headSha = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(targetEvent(baseSha, headSha)));
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, 'c.js', 'export const c = 1;\n');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'feature');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.failed, false);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
});

test('an invalid max-score fails with a clear error', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': 'high', INPUT_COMMENT: 'false' } });
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  let result;
  try {
    result = await runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo });
  } finally {
    process.stdout.write = write;
  }
  assert.equal(result.failed, true);
  assert.match(lines.join(''), /::error::.*max-score must be a whole number from 0 to 100/);
});

test('a hex or exponent max-score fails with a clear error', async (t) => {
  for (const value of ['0x1e', '1e1']) {
    const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': value, INPUT_COMMENT: 'false' } });
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    assert.equal(result.failed, true, value);
    assert.match(output, /::error::.*max-score must be a whole number from 0 to 100/);
  }
});

function captureStdout(fn) {
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  return fn().finally(() => {
    process.stdout.write = write;
  }).then((result) => ({ result, output: lines.join('') }));
}

test('maxScore from .slopcheckrc.json is used when the input is empty', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 10, "rules": { "nope": "off" } }');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.failed, true);
  assert.match(output, /::warning::slop-check: unknown rule "nope"/);
  assert.ok(output.includes("max-score 10 (from .slopcheckrc.json)"));
});

test('max-score input takes precedence over the project configuration', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': '30', INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 10 }');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
});

test('a broken .slopcheckrc.json fails with exit code 2 and an error annotation', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": "0" }');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::slop-check: "maxScore" in \.slopcheckrc\.json must be a whole number/);
});

test('text from .slopcheckrc.json cannot start a workflow command in the log', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "a\\n::error file=x.js,line=1::forged": 1 }');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /^::error file=x\.js/m);
  assert.match(output, /::warning::slop-check: unknown key "a%0A::error file=x\.js,line=1::forged"/);
});

test('the Action distinguishes usage errors from scores above the limit', (t) => {
  const { repo, temp, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const main = fileURLToPath(new URL('../src/action-main.js', import.meta.url));
  const cases = [
    { cwd: repo, inputs: { 'INPUT_MAX-SCORE': '200' }, code: 2, message: 'slop-check: max-score must be' },
    { cwd: repo, inputs: { INPUT_COMMENT: 'maybe' }, code: 2, message: 'slop-check: comment must be' },
    { cwd: repo, inputs: { INPUT_ANNOTATIONS: 'maybe' }, code: 2, message: 'slop-check: annotations must be' },
    { cwd: repo, inputs: { INPUT_SCOPE: 'al' }, code: 2, message: 'slop-check: scope must be diff or all' },
    { cwd: temp, inputs: {}, code: 2, message: 'slop-check: not inside a git repository' },
    { cwd: repo, inputs: { 'INPUT_MAX-SCORE': '10' }, code: 1, message: 'Slop score 25 is above max-score 10' },
  ];
  for (const { cwd, inputs, code, message } of cases) {
    const result = spawnSync(process.execPath, [main], {
      env: { ...process.env, ...env, ...inputs, GITHUB_WORKSPACE: cwd },
      encoding: 'utf8',
    });
    assert.equal(result.status, code, message);
    assert.ok(result.stdout.includes(`::error::${message}`), result.stdout);
  }
});

test('push after a force push falls back to the default base', async (t) => {
  const event = { before: 'deadbeef'.repeat(5), after: 'x' };
  const { repo, env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
  const { result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
});

test('a push on a shallow clone with a missing before commit fails with the fetch-depth hint', async (t) => {
  // The default actions/checkout is shallow, so the commit in `before` is not in the clone.
  // Falling back to the default base there checked nothing and passed with any max-score (#89).
  const source = makeDirtyBranch(t);
  const parentSha = git(source, 'rev-parse', 'HEAD~1').trim();
  const work = makeTempDir(t, 'slop-check-clone-');
  git(work, 'clone', '-q', '--depth', '1', `file://${source}`, 'shallow');
  const clone = join(work, 'shallow');
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository').trim(), 'true');

  const event = { before: parentSha, after: 'x' };
  const { env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
  assert.equal(result.failed, true);
  assert.match(output, /::error::.*fetch-depth: 0/);
});

test('file names cannot run workflow commands in the log', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '::error::x.js', 'debugger;\n');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const stop = /^::stop-commands::(\S+)$/m.exec(output);
  assert.ok(stop, output);
  const resume = output.indexOf(`::${stop[1]}::`);
  assert.ok(output.indexOf('::error::x.js') > stop.index && output.indexOf('::error::x.js') < resume);
});

test('a file name with backticks cannot close the report code block', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'a```b.js', 'debugger;\n');
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /^````+text$/m);
});

test('long Action reports keep complete lines, the counts and the highest finding', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_ANNOTATIONS: 'false' } });
  git(repo, 'mv', 'b.js', 'z-last.js');
  commitFile(repo, 'a.js', 'debugger;\n'.repeat(3000));
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const { output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  const comment = calls.find((call) => call.method === 'POST').body.body;

  assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), comment);
  assert.ok(comment.length < 65536);
  assert.match(comment, /1 high, 3000 medium, 0 low\./);
  assert.match(comment, /^z-last\.js:3.*empty-catch/m);
  assert.ok(comment.indexOf('z-last.js:3') < comment.indexOf('a.js:1'));
  assert.match(comment, /Debug output left behind\.\n\.\.\. report cut short; see the full report in the job log\./);
  assert.equal(output.match(/debug-leftover/g).length, 3000);
});

test('the action entry runs even when its path goes through a symlink', (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const root = fileURLToPath(new URL('..', import.meta.url));
  const main = /^\s*main:\s*(\S+)/m.exec(readFileSync(join(root, 'action.yml'), 'utf8'))[1];
  const linkDir = makeTempDir(t, 'slop-check-link-');
  symlinkSync(root, join(linkDir, 'action'));
  spawnSync(process.execPath, [join(linkDir, 'action', main)], {
    env: { ...process.env, ...env, GITHUB_WORKSPACE: repo },
    encoding: 'utf8',
  });
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'score=25\nfindings=1\nlabel=Needs a once-over\n');
});

for (const scenario of ['found', 'missing', 'rate limited', 'foreign host', 'cycle', 'repository id path']) {
  test(`paginated comments: ${scenario}`, async (t) => {
    const { repo, env } = setup(t);
    const first = `${env.GITHUB_API_URL}/repos/someone/app/issues/7/comments?per_page=100`;
    const second = scenario === 'repository id path'
      ? `${env.GITHUB_API_URL}/repositories/123456/issues/7/comments?per_page=100&page=2`
      : `${first}&page=2`;
    const next = scenario === 'foreign host' ? 'https://elsewhere.test/comments' : second;
    const responses = [
      { status: 200, json: [{ id: 1, body: 'unrelated' }], link: `<${next}>; rel="next"` },
      { status: scenario === 'rate limited' ? 429 : 200,
        json: ['found', 'repository id path'].includes(scenario) ? [{ id: 42, body: `${MARKER} old`, user: BOT }] : [],
        link: scenario === 'cycle' ? `<${first}>; rel="next"` : null },
      { status: 200, json: {} },
    ];
    const { calls, fetchFn } = fakeFetch(responses);
    await quietly(() => runAction({ env, fetchFn, cwd: repo }));
    const expected = [['GET', first]];
    if (scenario !== 'foreign host') expected.push(['GET', second]);
    if (['found', 'repository id path'].includes(scenario)) expected.push(['PATCH', `${env.GITHUB_API_URL}/repos/someone/app/issues/comments/42`]);
    if (scenario === 'missing') expected.push(['POST', first.split('?')[0]]);
    assert.deepEqual(calls.map(({ method, url }) => [method, url]), expected);
    assert.ok(calls.every(({ signal }) => signal instanceof AbortSignal));
    assert.equal(new Set(calls.map(({ signal }) => signal)).size, calls.length);
  });
}

test('prints inline warning annotations for file findings by default', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /^::warning file=b\.js,line=3,title=empty-catch::.+$/m);
});

test('annotations: false suppresses inline annotations', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', INPUT_ANNOTATIONS: 'false' } });
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /^::warning file=/m);
});

test("annotations: 'False' suppresses inline annotations", async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', INPUT_ANNOTATIONS: 'False' } });
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /^::warning file=/m);
});

test('skips commit-message findings when printing annotations', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'clean2.js', 'const ok = 2;\n', 'feat: supercharge everything');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const annotations = output.match(/^::warning file=.*$/gm) || [];
  assert.equal(annotations.length, 1);
  assert.match(annotations[0], /^::warning file=b\.js,line=3,title=empty-catch::/);
});

test('caps annotations at 10 and prints highest-weight findings first', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const lines = [
    '// get alpha',
    'function getAlpha() {}',
    '// get beta',
    'function getBeta() {}',
    '// get gamma',
    'function getGamma() {}',
    '// get delta',
    'function getDelta() {}',
    '// get epsilon',
    'function getEpsilon() {}',
    'debugger;',
    'debugger;',
    'debugger;',
    'debugger;',
    'debugger;',
    'debugger;',
    '// TODO: implement',
  ].join('\n') + '\n';
  commitFile(repo, 'many.js', lines);
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const annotations = output.match(/^::warning file=.*$/gm) || [];
  assert.equal(annotations.length, 10);
  // First two must be the high-weight findings (empty-catch in b.js, placeholder-code in many.js).
  assert.match(annotations[0], /file=b\.js,line=3,title=empty-catch::/);
  assert.match(annotations[1], /file=many\.js,line=17,title=placeholder-code::/);
  // Next six must be medium-weight debug-leftover findings.
  for (let i = 2; i < 8; i += 1) {
    assert.match(annotations[i], /file=many\.js,line=\d+,title=debug-leftover::/);
  }
  // Remaining two slots go to low-weight restating-comment findings.
  assert.match(annotations[8], /file=many\.js,line=1,title=restating-comment::/);
  assert.match(annotations[9], /file=many\.js,line=3,title=restating-comment::/);
});

test('escapes commas and percent signs in file paths for annotations', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'a,b%c.js', 'debugger;\n');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /^::warning file=a%2Cb%25c\.js,line=1,title=debug-leftover::/m);
});

test('formatAnnotations escapes workflow command characters and skips non-file findings', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const annotations = formatAnnotations([
    { rule: 'buzzword', weight: 1, message: 'Brochure phrase.', commit: 'abc1234' },
    {
      rule: 'rule:a,b%c',
      weight: 5,
      message: '100% bad\r\nnext line: ok, fine',
      file: '::error::a,b%c\r\n.js',
      line: 4,
    },
  ]);
  assert.equal(annotations.length, 1);
  const split = annotations[0].lastIndexOf(' ');
  assert.equal(
    annotations[0].slice(0, split),
    '::warning file=%3A%3Aerror%3A%3Aa%2Cb%25c%0D%0A.js,line=4,title=rule%3Aa%2Cb%25c::100%25 bad%0D%0Anext line: ok, fine',
  );
  assert.equal(
    annotations[0].slice(split + 1),
    `https://github.com/tisankanj/slop-check/blob/v${version}/docs/rules.md#rule%253Aa%252Cb%2525c`,
  );
});

test('the token login request also has a timeout', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [human] },
    { status: 403, json: {} },
    { status: 201, json: {} },
  ]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  const userCall = calls.find((call) => call.url.endsWith('/user'));
  assert.ok(userCall.signal instanceof AbortSignal);
});

test('rejects invalid boolean values for comment and annotations', async (t) => {
  for (const [envKey, inputName, badValue] of [
    ['INPUT_COMMENT', 'comment', 'no'],
    ['INPUT_ANNOTATIONS', 'annotations', 'fasle'],
  ]) {
    const { repo, env } = setup(t, { inputs: { [envKey]: badValue } });
    const { calls, fetchFn } = fakeFetch([]);
    const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
    assert.match(output, new RegExp(`::error::slop-check: ${inputName} must be true or false`));
    assert.equal(calls.length, 0);
  }
});

test('accepts trimmed case-insensitive true, false, and empty defaults for comment and annotations', async (t) => {
  const { repo, env } = setup(t, {
    inputs: { INPUT_COMMENT: ' FALSE ', INPUT_ANNOTATIONS: '  True  ' },
  });
  const { calls, fetchFn } = fakeFetch([]);
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.equal(calls.length, 0);
  assert.match(output, /^::warning file=b\.js,line=3,title=empty-catch::/m);

  const emptyCase = setup(t, { inputs: { INPUT_COMMENT: '', INPUT_ANNOTATIONS: '' } });
  const emptyFetch = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const emptyRun = await captureStdout(() => runAction({ env: emptyCase.env, fetchFn: emptyFetch.fetchFn, cwd: emptyCase.repo }));
  assert.deepEqual(emptyRun.result, { score: 25, failed: false });
  assert.equal(emptyFetch.calls.length, 2);
  assert.match(emptyRun.output, /^::warning file=b\.js,line=3,title=empty-catch::/m);
});

test('working-directory checks a repo checked out into a subfolder', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_WORKING-DIRECTORY': 'app' } });
  const workspace = makeTempDir(t, 'slop-check-workspace-');
  mkdirSync(join(workspace, 'app'));
  cpSync(repo, join(workspace, 'app'), { recursive: true });
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: workspace }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.ok(calls[1].body.body.startsWith('<!-- slop-check: app -->'));
});

test('working-directory spellings of one folder share one PR comment (#162)', async (t) => {
  const markers = [];
  for (const dir of ['app', './app', 'app/', 'app/../app', '.']) {
    const { repo, env } = setup(t, { inputs: { 'INPUT_WORKING-DIRECTORY': dir } });
    const workspace = makeTempDir(t, 'slop-check-workspace-');
    mkdirSync(join(workspace, 'app'));
    cpSync(repo, join(workspace, 'app'), { recursive: true });
    // `.` points at the workspace itself, which holds the repo for that case.
    const cwd = dir === '.' ? join(workspace, 'app') : workspace;
    const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
    await quietly(() => runAction({ env, fetchFn, cwd }));
    markers.push(calls[1].body.body.split('\n')[0]);
  }
  assert.deepEqual(markers, [
    '<!-- slop-check: app -->',
    '<!-- slop-check: app -->',
    '<!-- slop-check: app -->',
    '<!-- slop-check: app -->',
    '<!-- slop-check -->',
  ]);
});

test('working-directory outside the workspace or missing fails', async (t) => {
  for (const dir of ['../outside', 'missing']) {
    const { repo, env } = setup(t, { inputs: { 'INPUT_WORKING-DIRECTORY': dir } });
    const { fetchFn } = fakeFetch([]);
    const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  }
});

test('merge_group uses merge_group.base_sha even without a main or master branch (#50)', async (t) => {
  const { repo, env, baseSha } = setup(t, {
    eventName: 'merge_group',
    inputs: { INPUT_COMMENT: 'true' },
  });
  git(repo, 'branch', '-m', 'main', 'develop');
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    merge_group: {
      base_sha: baseSha,
      head_sha: git(repo, 'rev-parse', 'HEAD').trim(),
      base_ref: 'refs/heads/develop',
    },
  }));
  const { calls, fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.equal(calls.length, 0);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /Slop score: 25\/100/);
  assert.match(summary, /empty-catch/);
  assert.ok(summary.includes(baseSha.slice(0, 7)));
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'score=25\nfindings=1\nlabel=Needs a once-over\n');
});

test('merge_group with a missing base_sha fails with the fetch-depth hint (#50)', async (t) => {
  const event = { merge_group: { base_sha: 'deadbeef'.repeat(5) } };
  const { repo, env } = setup(t, { eventName: 'merge_group', event, inputs: { INPUT_COMMENT: 'false' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::.*fetch-depth: 0/);
});
test('push that merges main into a feature branch scores only the feature branch lines (#90)', async (t) => {
  const { repo, env } = setup(t, { eventName: 'push', inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'b.js', 'export const ok = 1;\n');
  const before = git(repo, 'rev-parse', 'HEAD').trim();
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, 'teammate.js', 'try {\n  run();\n} catch (e) {}\ndebugger;\n');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge main into feature', 'main');
  const after = git(repo, 'rev-parse', 'HEAD').trim();

  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/heads/feature',
    before,
    after,
    repository: { default_branch: 'main' },
  }));
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  assert.doesNotMatch(output, /teammate\.js/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes since main/);
});

test('push that merges a non-main default branch still reports the feature branch own slop (#90)', async (t) => {
  const { repo, env } = setup(t, { eventName: 'push', inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'branch', '-m', 'main', 'develop');
  const before = git(repo, 'rev-parse', 'HEAD').trim();
  git(repo, 'checkout', '-q', 'develop');
  commitFile(repo, 'teammate.js', 'debugger;\n');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge develop into feature', 'develop');
  const after = git(repo, 'rev-parse', 'HEAD').trim();

  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/heads/feature',
    before,
    after,
    repository: { default_branch: 'develop' },
  }));
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(output, /^::warning file=b\.js,line=3,title=empty-catch::/m);
  assert.doesNotMatch(output, /teammate\.js/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes since develop/);
});

test('push to the default branch still uses before (#90)', async (t) => {
  const { repo, env } = setup(t, { eventName: 'push', inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'checkout', '-q', 'main');
  const before = git(repo, 'rev-parse', 'HEAD').trim();
  commitFile(repo, 'main-change.js', 'try {\n  run();\n} catch (e) {}\n');
  const after = git(repo, 'rev-parse', 'HEAD').trim();

  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/heads/main',
    before,
    after,
    repository: { default_branch: 'main' },
  }));
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(output, /^::warning file=main-change\.js,line=3,title=empty-catch::/m);
  assert.ok(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8').includes(before.slice(0, 7)));
});

test('push to a feature branch on a shallow clone without the default branch fails with the fetch-depth hint (#90)', async (t) => {
  const source = makeDirtyBranch(t);
  const parentSha = git(source, 'rev-parse', 'HEAD~1').trim();
  const work = makeTempDir(t, 'slop-check-clone-');
  git(work, 'clone', '-q', '--depth', '1', `file://${source}`, 'shallow');
  const clone = join(work, 'shallow');
  const event = {
    ref: 'refs/heads/feature',
    before: parentSha,
    after: git(clone, 'rev-parse', 'HEAD').trim(),
    repository: { default_branch: 'main' },
  };
  const { env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::.*fetch-depth: 0/);
});

test('push to a feature branch on a full single-branch clone without the default branch fails instead of falling back to before (#90)', async (t) => {
  const source = makeDirtyBranch(t);
  commitFile(source, 'b.js', 'export const ok = 1;\n');
  const validBefore = git(source, 'rev-parse', 'HEAD').trim();
  git(source, 'checkout', '-q', 'main');
  commitFile(source, 'teammate.js', 'try {\n  run();\n} catch (e) {}\ndebugger;\n');
  git(source, 'checkout', '-q', 'feature');
  git(source, 'merge', '-q', '--no-ff', '-m', 'Merge main into feature', 'main');
  git(source, 'checkout', '-q', 'main');

  const work = makeTempDir(t, 'slop-check-single-branch-');
  git(work, 'clone', '-q', '--branch', 'feature', '--single-branch', `file://${source}`, 'single');
  const clone = join(work, 'single');
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository').trim(), 'false');
  assert.doesNotThrow(() => git(clone, 'rev-parse', '--verify', '--quiet', `${validBefore}^{commit}`));
  const after = git(clone, 'rev-parse', 'HEAD').trim();

  for (const [label, before] of [['valid before', validBefore], ['all-zero before', '0'.repeat(40)]]) {
    const event = {
      ref: 'refs/heads/feature',
      before,
      after,
      repository: { default_branch: 'main' },
    };
    const { env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 }, label);
    assert.match(output, /::error::slop-check: base branch main is not in this clone\. Use actions\/checkout with fetch-depth: 0\./, label);
    assert.doesNotMatch(output, /teammate\.js/, label);
    assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), '', label);
  }
});

test('new-branch push and workflow_dispatch fail on a shallow clone with no default base (#121)', async (t) => {
  const source = makeDirtyBranch(t);
  git(source, 'checkout', '-q', 'main');
  const work = makeTempDir(t, 'slop-check-shallow-121-');
  git(work, 'clone', '-q', '--depth', '1', '--branch', 'feature', '--single-branch', `file://${source}`, 'shallow');
  const clone = join(work, 'shallow');
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository').trim(), 'true');

  const cases = [
    { eventName: 'push', event: { before: '0'.repeat(40), after: git(clone, 'rev-parse', 'HEAD').trim() } },
    { eventName: 'workflow_dispatch', event: {} },
  ];
  for (const { eventName, event } of cases) {
    const { env } = setup(t, { eventName, event, inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' } });
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 }, eventName);
    assert.match(output, /::error::.*fetch-depth: 0, or set scope: all/, eventName);
    assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), '', eventName);
  }

  const allRun = setup(t, {
    eventName: 'workflow_dispatch',
    event: {},
    inputs: { INPUT_SCOPE: 'all', INPUT_COMMENT: 'false' },
  });
  const allResult = await quietly(() => runAction({ env: allRun.env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
  assert.deepEqual(allResult, { score: 25, failed: false });
});

test('new-branch push and workflow_dispatch check changes since origin/main on a full clone (#121)', async (t) => {
  const source = makeDirtyBranch(t);
  git(source, 'checkout', '-q', 'main');
  const work = makeTempDir(t, 'slop-check-full-121-');
  git(work, 'clone', '-q', `file://${source}`, 'full');
  const clone = join(work, 'full');
  git(clone, 'checkout', '-q', 'feature');

  const cases = [
    { eventName: 'push', event: { before: '0'.repeat(40), after: git(clone, 'rev-parse', 'HEAD').trim() } },
    { eventName: 'workflow_dispatch', event: {} },
  ];
  for (const { eventName, event } of cases) {
    const { env } = setup(t, { eventName, event, inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' } });
    const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
    assert.deepEqual(result, { score: 25, failed: true }, eventName);
    const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
    assert.match(summary, /changes since origin\/main/, eventName);
    assert.match(summary, /empty-catch/, eventName);
  }
});

test('PR comment links each rule found once below the code block and omits links when clean', async (t) => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const baseUrl = `https://github.com/tisankanj/slop-check/blob/v${version}/docs/rules.md`;

  const dirty = setup(t, { inputs: { INPUT_ANNOTATIONS: 'false' } });
  commitFile(dirty.repo, 'c.js', 'debugger;\ndebugger;\n');
  const dirtyFetch = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env: dirty.env, fetchFn: dirtyFetch.fetchFn, cwd: dirty.repo }));
  const comment = dirtyFetch.calls.find((call) => call.method === 'POST').body.body;

  const fenceEnd = comment.lastIndexOf('\n```\n');
  assert.ok(fenceEnd !== -1);
  const belowFence = comment.slice(fenceEnd);
  assert.match(belowFence, new RegExp(`\\[\\\`empty-catch\\\`\\]\\(${baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#empty-catch\\)`));
  assert.match(belowFence, new RegExp(`\\[\\\`debug-leftover\\\`\\]\\(${baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#debug-leftover\\)`));
  assert.equal(comment.match(/#empty-catch\)/g).length, 1);
  assert.equal(comment.match(/#debug-leftover\)/g).length, 1);

  const clean = setup(t, { inputs: { INPUT_ANNOTATIONS: 'false' } });
  commitFile(clean.repo, 'b.js', 'export const answer = 42;\n');
  const cleanFetch = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env: clean.env, fetchFn: cleanFetch.fetchFn, cwd: clean.repo }));
  const cleanComment = cleanFetch.calls.find((call) => call.method === 'POST').body.body;
  assert.ok(!cleanComment.includes('Rules:'));
});

test('inline annotations end with the rule docs link at the running version', async (t) => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const expectedUrl = `https://github.com/tisankanj/slop-check/blob/v${version}/docs/rules.md#empty-catch`;
  const line = output.split('\n').find((item) => item.startsWith('::warning file=b.js,line=3,title=empty-catch::'));
  assert.ok(line, output);
  assert.ok(line.endsWith(` ${expectedUrl}`), line);
});
