# Auraboros repository instructions

Auraboros is a Windows x64 desktop learning app. `app/` contains Python, PySide6,
QML, SQLite persistence, and credential protection. `backend/` is a separate Node
ESM process using the Pi SDK and official Claude Code package. `test/` contains
Python tests; `backend/test/` contains Node tests. `docs/` records validation and
releases; `licenses/` and the third-party notices accompany the packaged app.

The root instructions apply everywhere. Read the closest folder instructions
before changing its code. Source, manifests, tests, and scripts establish current
behavior; report discrepancies with documentation instead of guessing.

## Working agreement

- Be direct and evidence-based. Verify suggested diagnoses and patches against
  the code, and challenge assumptions when evidence disagrees.
- For reviews and planning, inspect and report. For implementation requests,
  continue through changes and relevant validation while in-scope work remains.
- Before editing, identify the files or subsystems being changed and why. Keep
  changes focused and preserve unrelated worktree changes.
- Ask about material product decisions or scope expansions; resolve routine
  implementation details from the repository and user instructions.
- Use `rg` and `rg --files` for searches. Consult primary documentation when
  current third-party behavior matters.
- Write code comments, new engineering documentation, and commit messages in
  English. Preserve Russian product text, prompts, and existing user documentation
  unless translation is part of the task.
- Report the outcome, checks actually run, and remaining limitations. Never claim
  that a skipped or unavailable validation passed.

## Dependencies and generated files

- Use uv for Python: `uv sync --locked`, `uv add <package>`, and
  `uv add --dev <package>`. PyInstaller belongs in the `build` dependency group.
- Use npm in `backend/`; add tools with `npm install --save-dev <package>`.
  Keep Node types aligned with the supported Node major.
- Let package managers choose current stable versions for new dependencies.
  Preserve deliberate runtime pins and the pinned adapter archive unless a
  dependency upgrade is requested. Call out added runtime dependencies.
- Regenerate lockfiles with their owning package manager; never edit them by
  hand. Verify locked installs after changing dependencies.
- Do not edit generated adapters in `backend/vendor/`, bundled Node in
  `backend/bin/`, installed dependencies, or build output. Update their source or
  preparation/build process instead.

## Contracts and product behavior

- Treat Python–QML properties, slots, signals, and JSON field names as contracts.
  Treat Python–Node messages and SQLite state as contracts too. Update every
  affected producer, consumer, and regression test together.
- Preserve persisted courses, branches, sub-lessons, quizzes, drafts, and camera
  state. Durable schema/data changes require an explicit migration strategy.
- Do not introduce compatibility layers, fallback UI, or architecture changes
  without a concrete requirement. Preserve useful regression coverage during
  refactors.
- Keep model errors visible. Do not substitute demo answers for failed real
  requests, or present fixture tests as proof of authenticated provider access.

## Validation

Setup: `./setup.ps1` with uv and Node.js 24.19+ with npm on PATH.
The supported full-test/build environment is Windows x64. Tests use synthetic
credentials, isolated profiles, headless Qt, and a loopback HTTP fixture.

- `uv run poe run`: launch the source application.
- `uv run poe format` and `uv run poe lint:fix`: source-rewriting fixes; review their diff.
- `uv run poe format:check`, `uv run poe lint`, `uv run poe typecheck`, and
  `uv run poe test`: non-rewriting quality checks.
- `uv run poe check`: the complete local gate.
- Target tests first: `uv run pytest test/test_workspace.py` or
  `npm --prefix backend test`. Run both sides for protocol changes.
- `uv run poe build`: Windows bundle, including production-only backend packages.
  Packaging changes require source and frozen smoke checks with isolated profiles.
- Keep documented narrow typing/lint exceptions at dynamic Qt/FFI boundaries.
  Do not use blanket ignores or exclude authored files to make checks pass.
- Documentation-only changes need formatting and static checks, not unrelated
  application suites. Real OAuth and provider/subscription access are manual
  validations and must be reported separately.

## Git and sensitive data

- Commit hooks format/lint changed files; push hooks run the full gate.
  Conventional Commits are enforced by the commit-message hook. Do not bypass
  hooks; review and re-stage formatter changes.
- Do not stage, commit, push, publish, or deploy unless explicitly requested.
  A request to implement or validate is not permission to release.
- Never discard user changes or perform destructive Git/filesystem operations
  without authorization. Preserve user-supplied task inputs.
- Never log or commit tokens, credentials, authorization headers, profile data,
  raw provider diagnostics, or sensitive session data. Use synthetic fixtures.
- Do not read/import another application's credentials or mutate external
  accounts, shared data, or release assets without explicit authorization.
