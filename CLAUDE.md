# Devot

Architecture and agreed decisions: read `docs/architecture.md` (the overview) first, then only the spec under `docs/specs/` for the area you are touching. Design system: `design/README.md`.

Rules here hold for every contributor; add shared rules here. Personal or machine-specific rules (local paths, how you run agents) go in an untracked `CLAUDE.local.md` beside this file, which is read together with it and never committed.

## Rules for every change

- Never push to `main`. Work on a branch and open a pull request; merge only after CI passes.
- Pull request titles follow Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `refactor:`, `chore:`); pull requests are squash-merged under that title.
- Work test-first. Every PR includes tests for the logic it changes.
- Never mock the database in tests: use better-sqlite3 (TypeScript) or rusqlite (Rust) on a temporary file.
- Tests make temporary folders only through `tempDir` (`tests/support/temp-dirs.ts`, removed when the test file ends) or Rust's `tempfile` (removed on drop); a policy test refuses `mkdtempSync(join(tmpdir(), …))` and `env::temp_dir()` by hand. Nothing a test makes may outlive the run.
- The core library (`src/core`) must not import `@tauri-apps/*`, `better-sqlite3` or `node:*`; the UI (`src/renderer`) must not import Node modules.
- `unsafe` Rust is allowed only in `src-tauri/src/native/macos/` and `src-tauri/src/native/ios/`, with a `SAFETY` comment on every block. Guard every private API call with `respondsToSelector:` and fall back instead of crashing.
- Every new Tauri command is declared in its area's list in `src-tauri/build_commands.rs` (which `src-tauri/build.rs` passes to Tauri) and granted in `src-tauri/capabilities/`; it validates its arguments in Rust.
- Tests that touch WebKit must run on the main thread: put them in a `harness = false` test under `src-tauri/tests/`.
- Error messages and logs carry codes and IDs, never note content.
- Components use theme design tokens only, never primitives or colour literals (`design/README.md`); after editing tokens, run `pnpm tokens` (CI fails when its output is stale).
- Glass layout follows `design/layout.md`: keylines, one stroke rule, one caption style, the note type scale. A new element in the Glass interface snaps to them, and a new rule goes there.
- Motion follows `design/motion.md`: every new or changed interaction is classified there before it is built, and the spec is updated with it.
- Stateful code follows `docs/specs/stateful-code.md`: a lifecycle with more than two phases is one tagged union or enum changed in one place, an asynchronous answer is checked against the request that asked for it, and every failure, cancel or teardown resets the state it leaves.
- Modularity and refactoring follow `docs/specs/modularity.md`: every rule, schema and primitive has one source of truth and one canonical implementation, abstractions earn their keep by the deletion test, dependencies point inward without runtime cycles, a migration deletes the path it replaces in the same change, and settled rules are enforced by types, lint or `tests/policy/`.
- UI text is English and comes from the i18n message catalog by key; never inline a user-facing string. A new key goes in the module of `src/renderer/src/i18n/en/` that lists its prefix (`en/index.ts`); after editing the catalog, run `pnpm i18n:apple` (CI fails when its Swift or Rust output is stale). A new key also gets its Simplified Chinese text in the matching module of `src/renderer/src/i18n/zh-Hans/`. CJK characters appear only in those translation catalogs and the generated `Localizable.xcstrings`, nowhere else in tracked files (a test enforces it); write CJK test data elsewhere with `\u` escapes.
- Rust tools come from rustup. A non-interactive shell may not read your shell profile: put rustup's `bin` folder on `PATH` before running `cargo` (with Homebrew's rustup, `$(brew --prefix rustup)/bin`). The git hooks add the usual locations themselves.
- A test that checks a time limit uses `expectWithinBudget` (`tests/support/budget.ts`), which skips on an overloaded machine and stretches by `DEVOT_BUDGET_SCALE` on a slower one (a cloud container); a policy test refuses `expect(ms).toBeLessThan(…)` by hand. Name a test file that takes seconds `*.bench.test.ts` (benchmarks, big inputs) or `*.build.test.ts` (real builds, which never share the CPU with a timing): `pnpm test:fast` and the pre-push hook leave both out, CI runs them.
- A flaky test never blocks CI (`docs/specs/quality.md`, Flaky tests): CI runs a failed Vitest, Playwright or XCUITest test once more, and one that passes then is annotated as flaky, and tracked in a `flaky` issue when that happens on main, in the merge queue or nightly; a test that fails twice fails CI unless it is quarantined. A known flaky Vitest or Playwright test goes in `tests/support/quarantine.ts` with its issue, and on CI its failure is a skip with a warning, never a time budget or growth check, whose skip would hide a slowdown; fix it at its cause and remove its entry, and never skip or disable a test by hand. A test waits for the state it asserts instead of reading it once after an action, and an iPhone UI test's wait goes through `waitLimit`.
- Local test runs are capped so a local run leaves the machine usable: Vitest 3 workers (`DEVOT_TEST_WORKERS`), Playwright 2 (`DEVOT_UI_WORKERS`), cargo 4 jobs (`CARGO_BUILD_JOBS`). Raise them with those variables if you like; CI sets its own.
- New architecture detail goes into the matching spec under `docs/specs/`; `docs/architecture.md` changes only when a boundary or a constraint changes, and a new spec gets a line in its index. Write docs one sentence per line, so a change touches only its own sentences.
- Comment sparingly. Names and structure should explain the code; write a comment only for what the code cannot say: a non-obvious reason, a constraint, a workaround with its cause, or a link to an issue or ADR. Never comment what a line does, restate a name or type, narrate a change, or leave commented-out code. Prefer one short line; a doc comment only on exported APIs whose behaviour is not obvious from the signature. When you touch a file, delete comments that break this rule rather than matching them.
- Repository text (docs, issues, commits, comments, code) describes Devot on its own terms. Never name other note apps as a source or model for Devot.

## Compact instructions

When compacting, keep: the task and its issue numbers, the branch and worktree, files changed and why, failing tests with their error lines, decisions the user made, and open next steps. Drop: full logs and command output, file contents that can be read again, and finished side investigations.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for devot-notes/devot, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the default five triage labels (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
