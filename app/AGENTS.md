# Desktop application instructions

These rules extend the root instructions for Python, QML, and bundled fonts.

## Ownership and contracts

- `main.py` owns application startup, the workspace, SQLite persistence, and QML
  context setup. `ai.py` owns the Node process, protected credentials, and learning
  orchestration. `contracts.py` describes persisted Python shapes; QML consumes
  their JSON-compatible maps. The app remains directly launchable as a script.
- Preserve QML-visible property/slot/signal names, context properties, object
  names used by tests, and map keys unless all consumers change together.
- Keep Qt objects on their owning thread. Use Qt signals/process events and
  timers for asynchronous work; never block the GUI event loop with network I/O
  or long-running commands. Shut down processes and timers before releasing
  workspace/database resources.
- Preserve Python and Qt ownership of QML engines/windows during tests. Initialize
  the headless environment before loading Qt and reuse one GUI application.

## State, learning, and credentials

- Persist through the workspace save/flush lifecycle. Preserve branches,
  sub-lessons, quizzes, drafts, camera positions, and partial/interrupted replies.
- Context follows ancestors of the selected node; siblings and deleted branches
  must not leak into the prompt. Associate streamed results with the originating
  space even if the user changes the active space.
- Preserve cancellation, retries, quiz answer gating, and lesson completion.
  Do not replace real errors with synthetic success or demo content.
- Keep credentials separate from SQLite. ChatGPT credentials use Windows DPAPI;
  Claude Code manages its own app-owned profile. Preserve atomic vault writes,
  native allocation cleanup, environment filtering, and diagnostic redaction.
- Do not reuse host credentials, API keys, or another application's profile.
  Never run tests against the user's real learning database or account.

## Tooling and validation

- Run `uv run poe lint:python`, `uv run poe typecheck:python`, and relevant pytest
  tests for Python changes. Run QML format checks/lint and the GUI tests after
  changing bindings or components.
- Qt map properties use a narrow constructor-stub exception. Keep it local and
  use the typed Python getters from Python code rather than weakening Qt typing.
- QML context-property settings list only deliberately injected Python names.
  Qualify other accesses through component IDs instead of disabling the entire
  warning category. Use Qt's formatter without import/property reordering.
- Keep fonts and QML resource paths valid in source and PyInstaller layouts.
  Validate packaging changes with an isolated source/frozen smoke run. Retain
  font and Qt license files in the distribution.
