# Development

The supported desktop/test/build platform is Windows x64. Install
[uv](https://docs.astral.sh/uv/getting-started/installation/) and Node.js 24.19+
with npm on PATH. Setup reports missing commands and unsupported Node versions
before installing anything. Python 3.12 is selected by the version file; uv
manages the project environment.

```powershell
.\setup.ps1
uv run poe run
```

Setup synchronizes the committed Python lockfile, runs `npm ci` in the backend,
prepares the adapter/bundled Node runtime, and installs Git hooks. Repeat setup
after cloning or changing dependency lockfiles. No environment activation is
needed. For a separate application profile:

```powershell
uv run python app/main.py --data-dir smoke-output/manual-profile
```

## Everyday commands

Run all commands from the repository root. `uv run poe` lists available tasks.

| Command                      | Purpose                                                         |
| ---------------------------- | --------------------------------------------------------------- |
| `uv run poe format`          | Format Python, QML, authored JS/JSON, and supported config/docs |
| `uv run poe format:check`    | Check formatting without changing source files                  |
| `uv run poe lint`            | Ruff, Oxlint, and Qt QML lint                                   |
| `uv run poe lint:fix`        | Apply safe Python/JavaScript lint fixes                         |
| `uv run poe typecheck`       | Pyrefly plus TypeScript checking of JavaScript/JSDoc            |
| `uv run poe test`            | Python and Node test suites                                     |
| `uv run poe check`           | All non-rewriting checks above                                  |
| `uv run poe prepare:runtime` | Regenerate the adapter and copy Node from PATH                  |
| `uv run poe hooks:install`   | Install or repair all three Git hook stages                     |
| `uv run poe build`           | Build the Windows distribution                                  |

Tasks also have `:python`, `:js`, or `:qml` variants where applicable. Examples:

```powershell
uv run pytest test/test_ai.py -k branch
uv run poe typecheck:python
npm --prefix backend test
```

Ruff formats Python; Oxfmt formats supported JavaScript/config/document files;
Qt formats QML. QML import/property reordering is disabled. The QML checker
compares formatter output without rewriting files, and lint settings name the
three Python-injected context properties explicitly. QML static checks do not
prove that arbitrary dynamic Python maps have all required keys; GUI tests cover
the active bindings too.

## Dependencies

Python dependencies and tool settings live in the root project manifest. uv's
lockfile is committed. PySide6 is a runtime dependency, developer tools are in
`dev`, and PyInstaller is in `build`. Use uv to update both manifest and lockfile:

```powershell
uv add <runtime-package>
uv add --dev <development-tool>
uv add --group build <build-tool>
uv sync --locked
```

JavaScript keeps its existing npm project and committed lockfile:

```powershell
Push-Location backend
npm install <runtime-package>
npm install --save-dev <development-tool>
npm ci
npm run prepare:runtime
Pop-Location
```

Preserve deliberate runtime pins unless upgrading them is the task. Keep Node
types on the supported Node major. npm's project-local configuration permits the
pinned adapter archive; reviewed install-script approvals are recorded in the
manifest. Review new script requirements rather than enabling all scripts.
The adapter declaration sidecars describe the two consumed upstream entrypoints;
update them against the pinned upstream types when upgrading the adapter.

Never hand-edit lockfiles or generated `backend/vendor/` and `backend/bin/`
outputs. Run locked installs after dependency changes.

## Git hooks

- **pre-commit:** whitespace/config validation, safe lint fixes, formatting, and
  QML lint for changed files. Review and re-stage any formatter changes.
- **pre-push:** the complete `uv run --locked poe check` gate.
- **commit-msg:** Conventional Commits through Commitizen, for example
  `feat: add lesson navigation` or `chore(tooling): update developer checks`.

Hooks reuse the locked local tools and require the dependencies from setup.
If the environment is recreated or moved, rerun `uv run poe hooks:install`.
Fix the reported check and retry; do not bypass hooks. Manual hook checks:

```powershell
uv run pre-commit run --all-files
uv run pre-commit run --hook-stage pre-push --all-files
uv run cz check --message "chore(tooling): verify hook configuration"
```

## Tests and packaging

pytest runs the existing unittest-style tests with a shared headless Qt
environment. Node uses its built-in test runner and a loopback HTTP/SSE server.
Tests create synthetic credentials and disposable profiles under `smoke-output`.
They do not use real user accounts. Python tests run serially because they share
one Qt GUI application; no additional parallel or browser test framework is needed.

```powershell
uv run poe check
uv run python app/main.py --smoke --check-backend --data-dir smoke-output/source-profile --screenshot smoke-output/source.png
.\build.ps1
dist\Auraboros\Auraboros.exe --smoke --check-backend --data-dir smoke-output/frozen-profile --screenshot smoke-output/frozen.png
```

Building installs the `build` Python group and creates a separate production-only
npm tree under `build/`. It preserves the working development dependencies and
excludes developer tools/tests and the duplicate optional-platform Claude binary
from the shipped backend. Distribute the entire `dist/Auraboros` folder, including
`_internal` and license notices.

OAuth/browser login, subscription limits, and real provider/model access require
manual checks in the app with an intentionally selected profile. Fixture tests
and the unauthenticated smoke check do not establish those results.

See [Web verification](FACTCHECK.md) for research isolation, evidence validation,
the v2 state migration, provider integration limits, and the manual account check.
