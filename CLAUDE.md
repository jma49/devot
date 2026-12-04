# Devot

Local-first Markdown notes for Mac and iPhone: a TypeScript core (`src/core`) and UI (`src/renderer`), a Rust shell (`src-tauri`) and native Swift iPhone screens (`src-tauri/apple`).

## Checks are the rules

The codebase's rules are lint, types and the tests in `tests/policy/`; a failure names its rule. Fix the cause, never the check.

- Always: `pnpm format && pnpm lint && pnpm typecheck && pnpm test:fast` (Node 24, pnpm).
- Touched Rust: `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.
- Touched the message catalog (`src/renderer/src/i18n/`): `pnpm i18n:apple`. Touched design tokens: `pnpm tokens`.
- Touched the UI: `pnpm test:ui` for the specs of that area.

## What no check catches

- Work on a branch and open a pull request with a Conventional Commits title; never push to `main`.
- Work test-first: every change comes with tests for the logic it changes, at the layer the neighbouring code is tested at.
- A new user-facing string is a catalog key with English and Simplified Chinese text.
- A Tauri command validates its arguments in Rust; errors and logs carry codes and IDs, never note content.
- A test waits for the state it asserts; a flaky one is fixed at its cause or listed in `tests/support/quarantine.ts`.
- Comment only what the code cannot say: a reason, a constraint, a workaround with its cause.
- Describe Devot on its own terms; never name other note apps as a source or model.
