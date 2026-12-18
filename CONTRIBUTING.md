# Contributing to slop-check

Thanks for helping. Please follow the [code of conduct](CODE_OF_CONDUCT.md), and
report security problems privately as described in [SECURITY.md](SECURITY.md).

The most useful things you can send, in order:

1. **A false positive.** slop-check flagged a line a careful person wrote on
   purpose. This is the bug that matters most, because one silly finding is
   enough for someone to uninstall the tool.
   [Report it here](https://github.com/tisankanj/slop-check/issues/new?template=false-positive.yml).
2. **A missed leftover.** AI left something in a diff that no rule caught.
   [Suggest a rule](https://github.com/tisankanj/slop-check/issues/new?template=rule-idea.yml).
3. **A pull request** for one of the
   [good first issues](https://github.com/tisankanj/slop-check/labels/good%20first%20issue).

Questions, feature ideas and stories about how you use slop-check go in
[Discussions](https://github.com/tisankanj/slop-check/discussions).

## Setup

```bash
git clone https://github.com/tisankanj/slop-check.git
cd slop-check
node --test                      # run every test (Node.js 20 or newer)
node bin/slop-check.js --all     # run slop-check on itself, should score 0
```

There is nothing to install. Zero dependencies is on purpose; please keep it that
way.

## How the code is laid out

| File | Job |
| --- | --- |
| `bin/slop-check.js` | Reads flags, prints the report, sets the exit code |
| `src/run.js` | Runs the whole check; the CLI and the Action both call it |
| `src/git.js` | Every git command: repo root, base, diff, commit messages |
| `src/diff.js` | Turns `git diff` output into added lines per file |
| `src/comments.js` | Finds the comment part of a line |
| `src/check.js` | Runs the enabled rules over each file and commit |
| `src/rules.js` | Every rule, one plain object each |
| `src/score.js` | Score, label and badge |
| `src/report.js` | Text and JSON output |
| `src/config.js` | `.slopcheckrc.json` and ignore patterns |
| `src/action.js` | GitHub Action: summary, PR comment, pass or fail |
| `src/action-main.js` | The file GitHub runs; it only starts `src/action.js` |
| `scripts/calibrate.js` | Runs every rule on pinned human-written repos to check false positives |

## Adding or changing a rule

1. Add or change the rule object in `src/rules.js`. Keep the message to one
   plain sentence that says what to do.
2. Add tests with two kinds of cases: lines it **flags**, and lines it **does
   not flag**. Every false positive you know about becomes a "does not flag" case.
3. Check your rule on human code with the calibration script
   ([scripts/calibrate.js](scripts/calibrate.js)):

   ```bash
   npm run calibrate                       # summary table across express, requests, cobra and ky
   npm run calibrate -- --rule <rule-id>   # every finding of one rule with file, line and text
   node scripts/calibrate.js --json        # machine-readable JSON for scripts or comparisons
   ```

   The first run clones the four pinned repos into `.calibrate-cache/` (git-ignored) and
   later runs reuse that cache offline. Existing unowned or modified cache folders are
   never deleted or overwritten; remove `.calibrate-cache/` manually or pass a clean
   `--cache-dir` to start fresh.

   **The bar: the rule may be wrong at most once in ten findings.** Paste the
   calibration table or `--rule` counts in the pull request and say how many
   findings were wrong.
4. Add a section to `docs/rules.md` with a bad and a good example, and a row to
   the rules table in `README.md`.

## Code style

- Plain names, short functions, no clever one-liners.
- Comments explain why, never what the next line does. (slop-check checks this.)
- Errors the user can fix are thrown as `SlopCheckError` with a message that
  says what to do. Anything else is a bug and may crash with a stack trace.
- Commit messages: `feat:`, `fix:`, `docs:`, `test:` or `chore:`, then a short
  plain sentence.

## Pull requests

Keep each pull request to one change. CI runs the tests on Node 20, 24 and 26
and runs slop-check on your diff with `max-score: 0`, so your change has to pass
its own tool.

## Releases

Add your change under [Unreleased](CHANGELOG.md#unreleased) in each pull request.
You do not need to add yourself to the README: after your pull request merges,
a workflow adds your name to the contributors list.

Merged changes reach npm with the next release, not on every merge. To release,
the maintainer bumps the version in `package.json`, moves the Unreleased entries in
`CHANGELOG.md` under the new version, and publishes a GitHub release named
`vX.Y.Z`. The [release workflow](.github/workflows/release.yml) then runs the
tests, publishes that version to npm with provenance, and moves the `v1` tag.
