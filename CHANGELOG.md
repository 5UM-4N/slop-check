# Changelog

This file tracks notable changes to slop-check in the [Keep a
Changelog](https://keepachangelog.com/en/1.1.0/) format.

## [Unreleased]

### Added

- `lint-escape` rule (low weight, on by default, skips tests) flags bare lint suppressions
  that name no rule: `eslint-disable` / `eslint-disable-next-line` / `eslint-disable-line`
  in JavaScript and TypeScript, `# noqa` and `# pylint: disable=all` in Python, `//nolint`
  in Go, `@SuppressWarnings("all")` in Java and Kotlin, and `#pragma warning disable` in C#
  ([#189](https://github.com/tisankanj/slop-check/issues/189)).
- `slop-check --explain <rule>` prints a rule's severity, default status, reason and examples
  from `docs/rules.md`, which is now included in the npm package. Action PR comments and
  inline annotations link each rule to its section in `docs/rules.md` at the running version
  tag ([#194](https://github.com/tisankanj/slop-check/issues/194)).
- `.slopcheckrc.json` supports `overrides` to turn rules on or off for matching paths using the
  same glob patterns as `ignore`. Later entries win over earlier ones and over top-level `rules`;
  commit messages are unaffected ([#192](https://github.com/tisankanj/slop-check/issues/192)).
- `--stdin` reads a unified diff from standard input without requiring a git repository
  ([#193](https://github.com/tisankanj/slop-check/issues/193)).
- `--commit-msg <file>` checks a commit message file before committing, skipping Git comment
  lines (respecting `core.commentChar` and `core.commentString`) and verbose scissors diffs,
  alongside a `slop-check-commit-msg` hook with `stages: [commit-msg]` in
  `.pre-commit-hooks.yaml` ([#45](https://github.com/tisankanj/slop-check/issues/45)).
- `focused-test` flags focused calls such as `it.only()` and `fdescribe()` in
  JavaScript and TypeScript test files ([#185](https://github.com/tisankanj/slop-check/issues/185)).
- Support for Zig (`.zig`), Solidity (`.sol`), PowerShell (`.ps1`, `.psm1`) and Julia (`.jl`) files,
  including PowerShell `<# ... #>` and nested Julia `#= ... =#` block comments
  ([#195](https://github.com/tisankanj/slop-check/issues/195)).
- `npm run calibrate` ([scripts/calibrate.js](scripts/calibrate.js)) clones pinned commits of
  express, requests, cobra and ky into `.calibrate-cache/` once and runs `slop-check --all --json`
  with every rule turned on (`em-dash` included). Prints findings per rule, per repo and per
  1,000 lines, and supports `--rule <id>` to inspect each finding with its file and line, plus
  `--json` for machine-readable output ([#196](https://github.com/tisankanj/slop-check/issues/196)).

- `debug-leftover` recognizes debug-only print messages in Java, Go, C#, Kotlin,
  Ruby, Rust and PHP ([#78](https://github.com/tisankanj/slop-check/issues/78)).

- Python docstrings are read as comments, so `disclaimer-comment`, `narration-comment` and
  `placeholder-code` check them. A docstring is a triple-quoted string right after a `def` or
  `class` header, or at the top of a module; doctest lines (`>>>` and the `...` below one) are
  not read as code, and `restating-comment` and `change-history-comment` leave docstrings alone
  ([#38](https://github.com/tisankanj/slop-check/issues/38)).

### Changed

- For JavaScript, TypeScript, Go and Python, a diff now reads the whole file around each
  change. A line added inside an existing Python docstring, or inside a block comment that
  starts on a line the change did not touch, is read as a comment, as `--all` reads it, so
  the comment rules can now flag it. In JavaScript, TypeScript and Go, a block comment that
  starts after code, such as `foo(); /*`, is followed onto the next lines
  ([#67](https://github.com/tisankanj/slop-check/issues/67)).

- `empty-catch` detects empty handlers on discarded JavaScript and TypeScript
  promise chains. It skips empty handlers on held promises, including
  `Fake.catch(function () {})` ([#9](https://github.com/tisankanj/slop-check/issues/9)).

### Fixed

- On macOS, a reader that closes stdout early no longer makes the CLI print a stack trace and
  exit 2. The run ends quietly with the exit code it already had
  ([#140](https://github.com/tisankanj/slop-check/issues/140)).
- The Action uses `merge_group.base_sha` on `merge_group` runs instead of falling back to a
  guessed default branch, and the README workflow example includes `merge_group`
  ([#50](https://github.com/tisankanj/slop-check/issues/50)).
- On a `push` event to a branch other than the default branch, the Action diffs against the
  default-branch merge base instead of `before`, so merging the default branch into a feature
  branch does not score teammates' lines. Pushes to the default branch still use `before`
  ([#90](https://github.com/tisankanj/slop-check/issues/90)). Such a push now scores the whole
  branch since the merge base and needs the default branch in the checkout: a shallow
  single-branch checkout, such as `fetch-depth: 2`, now fails with a `fetch-depth: 0` hint instead
  of scoring from the previous commit.
- In the GitHub Action, a new-branch `push` (all-zero `before`) or an event with no base such as
  `workflow_dispatch` fails with the `fetch-depth: 0` hint on a shallow clone when no default base
  branch is present, instead of checking nothing and passing with score 0
  ([#121](https://github.com/tisankanj/slop-check/issues/121)). A `schedule` or `workflow_dispatch`
  run with the default `scope: diff` on a shallow checkout now fails the same way; set
  `scope: all` there to check every file.

- `empty-catch` no longer flags a catch that names only a generic type whose arguments carry a
  comma, such as `catch (MyEx<A, B>)` in C# or `catch (std::pair<int, int>)` in C++. A catch
  that also names the error stays flagged ([#149](https://github.com/tisankanj/slop-check/issues/149)).

- Comment rules ignore Ruby and shell heredoc contents, including when the opener is
  on an unchanged line ([#180](https://github.com/tisankanj/slop-check/issues/180)).

- Comment rules ignore text inside JavaScript and TypeScript template literals, Go raw
  strings, and Python triple-quoted strings used as values, also when the string starts on
  a line the change did not touch ([#67](https://github.com/tisankanj/slop-check/issues/67)).

- An `ignore` pattern that repeats `**/` or `**` no longer stalls slop-check. Ten `**/` in a row
  took 27 seconds for each file 30 folders deep, and each extra one took about 4.5 times longer.
  Patterns give the same results as before, except that `**` now also matches across a line
  break in a file name ([#169](https://github.com/tisankanj/slop-check/issues/169)).
- The Action escapes text from `.slopcheckrc.json` in its warnings and errors, so a config key
  that holds a newline can no longer print a forged workflow command, such as an `::error`
  annotation, in the job log ([#169](https://github.com/tisankanj/slop-check/issues/169)).
- The Action fails with an error under `pull_request_target` when the checkout is not the pull
  request's head commit (or a merge containing it), instead of reporting a clean score of 0. The
  README shows the safe setup ([#42](https://github.com/tisankanj/slop-check/issues/42)).
- The Action's PR comment marker for `working-directory` is built from the folder's path inside the
  workspace, so `app`, `./app` and `app/` update one comment, and `.` uses the same comment as an
  empty input. The README and `action.yml` now say the input does not narrow the check to part of a
  repository ([#162](https://github.com/tisankanj/slop-check/issues/162)).
- More generated files are skipped by name: `*_pb2_grpc.py` and the Dart files `*.pb.dart`, `*.pbenum.dart`,
  `*.pbgrpc.dart` and `*.pbjson.dart`. A Go file whose header holds the generated-code marker
  (`// Code generated ... DO NOT EDIT.`) is skipped too, whatever its name, so `stringer`, `mockgen`,
  `sqlc` and `protoc-gen-go` output no longer pulls the score down
  ([#152](https://github.com/tisankanj/slop-check/issues/152)).
- `change-history-comment` no longer flags a past participle that describes the value
  (`// Converted to UTC before we compare`), and `disclaimer-comment` no longer flags
  advice to the caller or a fake in a test file
  ([#77](https://github.com/tisankanj/slop-check/issues/77)).
- `narration-comment` reads `Sure` as a chat opener only as `Sure!` or `Sure, here`, and
  `Here's the updated ...` only before a code noun such as `function` or `version`, so the
  wrapped second line of a "make sure" comment and `// Here is the complete description...`
  stay clean ([#161](https://github.com/tisankanj/slop-check/issues/161)).

## [1.4.0] - 2026-12-09

### Added

- The Action accepts `comment: on-findings`. It creates a PR comment only when there are findings,
  and still updates a comment it posted before
  ([#130](https://github.com/tisankanj/slop-check/pull/130),
  [@KiranSinha872](https://github.com/KiranSinha872)).
- An unknown top-level key in `.slopcheckrc.json`, such as `maxscore` or `ignores`, gives a warning,
  with a "Did you mean" hint when it is close to a real key
  ([#104](https://github.com/tisankanj/slop-check/pull/104),
  [@mrityunjay5004](https://github.com/mrityunjay5004)).
- A run that fails `--max-score` says why, with a line such as `Score 25 is above the limit of 3.`,
  and the JSON report gets `maxScore` and `passed`
  ([#105](https://github.com/tisankanj/slop-check/pull/105),
  [@iyazici00](https://github.com/iyazici00)).
- slop-check reads more file types: `.cxx`, `.hh`, `.hxx`, `.gradle`, `.phtml`, `.pm`, `.rake` and
  `.tfvars`, and files named `Rakefile`, `Gemfile` and `Dockerfile.*`
  ([#112](https://github.com/tisankanj/slop-check/pull/112),
  [@ryzetv7505](https://github.com/ryzetv7505)).
- Generated files are skipped by default: `*.pb.go`, `*_pb2.py`, `*.g.dart` and `*.freezed.dart`,
  beside `*.gen.*` and `*.generated.*`. Their lines counted towards the score and their comments
  were flagged, so a change with one empty catch and two generated files scored 2, not 25
  ([#151](https://github.com/tisankanj/slop-check/pull/151),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).

### Changed

- A broken `.slopcheckrc.json` stops the run with exit code 2 in the CLI and the Action: JSON that
  does not parse, a file that is not an object, or an invalid `maxScore`. Before, slop-check printed
  a warning, dropped the setting and went on, so a `maxScore` gate could pass without being applied
  ([#118](https://github.com/tisankanj/slop-check/pull/118),
  [@Dani-Google](https://github.com/Dani-Google)).
- The GitHub Action exits 2 for invalid inputs and Git errors. A score above `max-score` still exits
  1, so the two are told apart ([#126](https://github.com/tisankanj/slop-check/pull/126),
  [@imshah-id](https://github.com/imshah-id)).
- The repository has a security policy, a code of conduct and a `funding.json`. The README shows how
  to use `--ignore`, the Action outputs and `max-score`, and says what branch mode does when it
  finds no base branch.

### Fixed

- `empty-catch` and `catch-rethrow` read C# and Java catches whose `{` is on the next line, and
  `catch-rethrow` knows the C# `throw;`. A catch that only rethrows before another catch of the same
  `try` is left alone, because it lets that error skip the broader handler
  ([#127](https://github.com/tisankanj/slop-check/pull/127),
  [@Dani-Google](https://github.com/Dani-Google)).
- A Python `except` that only re-raises before another `except` of the same `try` no longer triggers
  `catch-rethrow` ([#129](https://github.com/tisankanj/slop-check/pull/129),
  [@KiranSinha872](https://github.com/KiranSinha872)).
- `empty-catch` flags empty Go error checks that assign `err` in the `if`, such as `if err := f();
  err != nil {}` ([#110](https://github.com/tisankanj/slop-check/pull/110),
  [@Dani-Google](https://github.com/Dani-Google)).
- `empty-catch` no longer flags a catch whose name says the error is dropped on purpose: `_`,
  `_error`, `ignore` or `ignored`, including Java's `catch (IOException ignored)` and Kotlin's
  `catch (_: IOException)`. `catch (e) {}` is still flagged
  ([#123](https://github.com/tisankanj/slop-check/pull/123),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)). In Dart only the first name counts, so
  `catch (e, _) {}` is still flagged and `catch (_, stack) {}` is left alone
  ([#138](https://github.com/tisankanj/slop-check/pull/138),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `empty-catch` recognizes deliberate PHP names such as `$ignored` and `$_`, and C++ names after a
  qualified type such as `const std::exception& ignored`
  ([#136](https://github.com/tisankanj/slop-check/pull/136),
  [@tanveerchana](https://github.com/tanveerchana)).
- `empty-catch` no longer flags a C++, C# or PHP catch that names only a type, such as `catch (...)
  {}`, `catch (const std::exception&) {}` or `catch (IOException) {}`. A named catch is still
  flagged, also with no space after `&` or `*` and with a comma in a template type
  ([#143](https://github.com/tisankanj/slop-check/pull/143),
  [@Phantom6Paradise7](https://github.com/Phantom6Paradise7);
  [#146](https://github.com/tisankanj/slop-check/pull/146) and
  [#147](https://github.com/tisankanj/slop-check/pull/147),
  [@miscos330](https://github.com/miscos330)).
- `placeholder-value` recognizes more API key and credential placeholder formats
  ([#106](https://github.com/tisankanj/slop-check/pull/106),
  [@RACHITALAAD](https://github.com/RACHITALAAD)).
- `placeholder-value` no longer flags the same words inside a sentence: `placeholder="Paste in your
  API key here"` is copy the field shows the user, not a value left behind. A value that stands on
  its own (`"your-api-key-here"`, `TOKEN=YOUR_API_KEY`) is still flagged
  ([#142](https://github.com/tisankanj/slop-check/pull/142),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `placeholder-value` and `debug-leftover` skip a file inside an `example`, `examples`, `sample`,
  `samples`, `demo`, `demos` or `fixtures` folder, not only one named `*.example.*`. A runnable
  sample holds `YOUR_API_KEY` and prints on purpose. Folders under `java/`, `kotlin/`, `scala/` or
  `groovy/` are a package name, so code in a `com.example` package is still checked
  ([#150](https://github.com/tisankanj/slop-check/pull/150),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `debug-leftover`, `type-escape` and the other rules that skip tests skip the pytest layouts
  (`tests.py`, `conftest.py`, `order_tests.py`), Cypress specs (`*.cy.ts`, a `cypress/` or `e2e/`
  folder) and manual mocks in `__mocks__/`, instead of checking them as production code
  ([#124](https://github.com/tisankanj/slop-check/pull/124),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `narration-comment` flags `I've`, `I have` and `I'll` only before an edit verb, as in `// I've
  added a cache`, and `let me` only as whole words. Comments such as `// I'll be honest, this is
  slow` and `// let members join later` are left alone
  ([#131](https://github.com/tisankanj/slop-check/pull/131) and
  [#133](https://github.com/tisankanj/slop-check/pull/133),
  [@monchorox](https://github.com/monchorox)).
- A `//` comment after a JavaScript regex literal that holds a quote, such as `t.replace(/'/g, '');
  // strip quotes`, is read as a comment ([#107](https://github.com/tisankanj/slop-check/pull/107),
  [@mndoumghar](https://github.com/mndoumghar)).
- Perl POD blocks (`=head1` down to `=cut`) and the text after `__END__` or `__DATA__` in `.pl` and
  `.pm` files count as documentation, so code rules such as `placeholder-code` skip them
  ([#117](https://github.com/tisankanj/slop-check/pull/117),
  [@monchorox](https://github.com/monchorox)).
- Ruby rescue and debug checks cover Rakefiles, Gemfiles, `.rake`, `.gemspec` and `.ru` files, and
  PHP debug checks cover `.phtml` templates
  ([#115](https://github.com/tisankanj/slop-check/pull/115),
  [@Bembaby](https://github.com/Bembaby)).
- Branch mode falls back to another base when the remote's default branch was deleted or renamed
  ([#109](https://github.com/tisankanj/slop-check/pull/109),
  [@PandaHUN777](https://github.com/PandaHUN777)).
- When branch mode finds no `main`, `master` or `origin/HEAD`, it says so on stderr and in the scope
  line instead of quietly checking only uncommitted changes
  ([#134](https://github.com/tisankanj/slop-check/pull/134),
  [@monchorox](https://github.com/monchorox)).
- Tracked symbolic links are skipped in `--all` and branch mode, so a linked file is not counted
  twice or read outside the repository ([#108](https://github.com/tisankanj/slop-check/pull/108),
  [@iyazici00](https://github.com/iyazici00)).
- A closed stdout pipe, such as `slop-check --all | head -1`, ends the run quietly with its normal
  exit code (1 if the score is above the limit) instead of a stack trace and exit 1
  ([#103](https://github.com/tisankanj/slop-check/pull/103),
  [@mrityunjay5004](https://github.com/mrityunjay5004)).
- `.slopcheckrc.json` files saved with a UTF-8 byte order mark are read
  ([#98](https://github.com/tisankanj/slop-check/pull/98),
  [@PandaHUN777](https://github.com/PandaHUN777)).
- Long Action reports keep complete lines and show the severity counts and highest-priority findings
  first. The job log still has the full report
  ([#139](https://github.com/tisankanj/slop-check/pull/139),
  [@dongheun89](https://github.com/dongheun89)).
- In the GitHub Action, a broken `.slopcheckrc.json` shows each config error as an `::error::`
  annotation in the run summary instead of only in the raw step log, and the README says which
  config problems only give a warning ([#122](https://github.com/tisankanj/slop-check/pull/122),
  [@yztutu](https://github.com/yztutu)).
- On a `push` event, a shallow checkout whose `before` commit is not in the clone fails with the
  `fetch-depth: 0` hint instead of falling back to the default base and passing without checking
  anything. A force push on a full clone still falls back
  ([#119](https://github.com/tisankanj/slop-check/pull/119),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- The Action fails with a clear message when `comment` is not `true`, `false` or `on-findings`, or
  `annotations` is not `true` or `false` ([#102](https://github.com/tisankanj/slop-check/pull/102),
  [@iyazici00](https://github.com/iyazici00)).
- The Action documents its score limit fallback and reports where the active limit came from
  ([#100](https://github.com/tisankanj/slop-check/pull/100),
  [@iyazici00](https://github.com/iyazici00)).
- The README pre-commit example sets a score limit, so the hook can block commits
  ([#97](https://github.com/tisankanj/slop-check/pull/97),
  [@iyazici00](https://github.com/iyazici00)).
- The README explains that pre-commit hides a passing hook's output and shows where `verbose: true`
  goes ([#101](https://github.com/tisankanj/slop-check/pull/101),
  [@hasan2733](https://github.com/hasan2733)).

## [1.3.0] - 2026-12-06

### Added

- `debug-leftover` flags Python `print(f"{x=}")` and `print` calls whose text says
  `debug`, `here`, `test` or `>>>`, such as `print("here")` and `print("debug:", user)`
  ([#57](https://github.com/tisankanj/slop-check/pull/57), [@hasan2733](https://github.com/hasan2733)).
- The Action has `findings` and `label` outputs next to `score`
  ([#64](https://github.com/tisankanj/slop-check/pull/64), [@kalongol](https://github.com/kalongol)).
- A repeatable `--ignore <glob>` flag skips matching paths on top of the config's `ignore` list
  ([#56](https://github.com/tisankanj/slop-check/pull/56), [@90053Ayush2007](https://github.com/90053Ayush2007)).
- A workflow adds the author of each merged pull request to the README contributors list, once.
- `debug-leftover` flags Rust `dbg!`, Ruby `binding.pry`, `binding.irb` and `byebug`, and PHP
  `var_dump`, `dd` and `dump`, each only in its own language
  ([#28](https://github.com/tisankanj/slop-check/pull/28), [@Tejaa11](https://github.com/Tejaa11)).
- `CHANGELOG.md` records every release ([#29](https://github.com/tisankanj/slop-check/pull/29),
  [@chenxiaokeng666-prog](https://github.com/chenxiaokeng666-prog)).
- A GitHub release workflow runs the tests on Node.js 26, publishes stable releases to npm with
  provenance, and advances the `v1` tag after publishing.

### Changed

- The npm package leaves out `action.yml`, `src/action.js` and `src/action-main.js`, the GitHub
  Action code the CLI never loads
  ([#66](https://github.com/tisankanj/slop-check/pull/66), [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- The README links to the Action's GitHub Marketplace listing, updates contributor credits, and
  invites readers to star the repository.
- The README explains how to run slop-check, documents supported languages and language-specific
  rules, and answers common questions.

### Fixed

- `--max-score` accepts only digits: an empty value, `0x1e` and `1e1` are rejected in
  both the CLI and the Action, with the existing "whole number from 0 to 100" error
  ([#58](https://github.com/tisankanj/slop-check/pull/58), [@hasan2733](https://github.com/hasan2733)).
- A change with at least one finding scores at least 1, so `--max-score 0` no longer passes a
  large change that has a finding ([#60](https://github.com/tisankanj/slop-check/pull/60), [@Dani-Google](https://github.com/Dani-Google)).
- Folder patterns such as `docs`, `docs/`, `./docs/**` and `/docs/**` in `ignore` match the
  folder ([#65](https://github.com/tisankanj/slop-check/pull/65), [@viditsharma1405](https://github.com/viditsharma1405)).
- `placeholder-code` reads JSX comments such as `{/* ... existing code ... */}`
  ([#61](https://github.com/tisankanj/slop-check/pull/61), [@s1reyash](https://github.com/s1reyash)).
- Files under a capitalized test folder such as Symfony's `Tests/` count as test code
  ([#63](https://github.com/tisankanj/slop-check/pull/63), [@kalongol](https://github.com/kalongol)).
- The Action turns the PR comment off for `comment: False` and `comment: FALSE`, not
  just `comment: false`, so `comment` and `annotations` are read the same way
  ([#59](https://github.com/tisankanj/slop-check/pull/59), [@hasan2733](https://github.com/hasan2733)).
- The CLI rejects a base ref supplied with `--staged` or `--all` and exits with code 2
  ([#27](https://github.com/tisankanj/slop-check/pull/27),
  [@rishav-raj-genx](https://github.com/rishav-raj-genx)).
- Tests remove their temporary repositories during teardown
  ([#26](https://github.com/tisankanj/slop-check/pull/26),
  [@chenxiaokeng666-prog](https://github.com/chenxiaokeng666-prog)).

## [1.2.0] - 2026-12-06

### Added

- Added a pre-commit hook. Use `rev: v1.2.0` in `.pre-commit-config.yaml`
  ([#20](https://github.com/tisankanj/slop-check/pull/20),
  [@Prakash-codeMaker](https://github.com/Prakash-codeMaker)).

### Fixed

- The GitHub Action follows GitHub's pagination links to find its report on pull requests with more
  than 100 comments ([#6](https://github.com/tisankanj/slop-check/pull/6),
  [@flipcyde101](https://github.com/flipcyde101)).
- The Action updates only its own marked comment, preserving comments that quote the report
  ([#19](https://github.com/tisankanj/slop-check/pull/19),
  [@flipcyde101](https://github.com/flipcyde101)).
- The Action limits each GitHub API request to ten seconds
  ([#18](https://github.com/tisankanj/slop-check/pull/18), [@kr-subh](https://github.com/kr-subh)).
- Unexpected CLI failures keep their stack trace and exit with code 2
  ([#17](https://github.com/tisankanj/slop-check/pull/17),
  [@haseemajaz](https://github.com/haseemajaz)).

Workflows using `tisankanj/slop-check@v1` picked up this release automatically.

## [1.1.0] - 2026-11-30

### Added

- `empty-catch` detects empty `if err != nil` blocks in Go and leaves error returns and blocks with
  `else` alone ([#5](https://github.com/tisankanj/slop-check/pull/5)).
- `empty-catch` detects empty Ruby `rescue` blocks that omit the exception class or catch
  `StandardError` or `Exception`. Specific exception classes, rescues with comments, and inline
  `rescue nil` stay quiet ([#7](https://github.com/tisankanj/slop-check/pull/7)).
- The GitHub Action annotates up to ten findings per step on the pull request diff, starting with
  the highest weights. Set `annotations: false` to turn off annotations
  ([#8](https://github.com/tisankanj/slop-check/pull/8)).

Workflows using `tisankanj/slop-check@v1` picked up this release automatically.

Thanks to [@flipcyde101](https://github.com/flipcyde101), the project's first outside contributor,
for all three changes.

## [1.0.0] - 2026-11-19

### Added

- Released the `slop-check` CLI to scan lines added by a branch for AI leftovers and score the
  change from 0 to 100. The first release had 14 rules, with 12 enabled by default, tuned against
  Express, Requests, Cobra, and Ky.
- Added a GitHub Action that writes a job summary, keeps one pull request comment up to date, and
  can fail the check when the score exceeds `max-score`.
- Included `--all` and `--staged` scan modes, `--json` and `--badge` output, `.slopcheckrc.json`
  configuration, and `slop-check-ignore` comments.
- Published the dependency-free CLI as `@tisankan/slop-check` for Node.js 20 or later.

[Unreleased]: https://github.com/tisankanj/slop-check/compare/v1.4.0...main
[1.4.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.4.0
[1.3.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.3.0
[1.2.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.2.0
[1.1.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.1.0
[1.0.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.0.0
