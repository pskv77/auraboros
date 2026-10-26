# Node backend instructions

These rules extend the root instructions for the Node ESM backend.

## Ownership and protocol

- `bridge.mjs` owns newline-delimited JSON over stdin/stdout, credentials via the
  Python host, provider authentication, and operation lifecycle. `turn.mjs` owns
  Pi sessions, streaming, cancellation, and structured model-result validation.
  `prepare.mjs` generates the adapter and bundles the Node executable.
- Stdout is exclusively the JSON protocol in the running bridge. Do not add
  console diagnostics there. Keep message types, IDs, fields, error behavior,
  and cancellation semantics synchronized with the Python consumer and tests.
- Validate model responses before sending them to the UI. Preserve bounded
  strings, plan/quiz validation, and partial streaming behavior.
- Keep the learning session's coding/file tools disabled and its context isolated
  from host extensions, skills, files, and unrelated sessions.

## Providers and generated assets

- Use only app-owned profiles and credentials supplied through the host protocol.
  Do not discover or import unrelated host accounts or environment API keys.
- Preserve serialized credential updates, login/generation exclusivity, timeout
  cleanup, session disposal, and cancellation before inference.
- Keep provider errors redacted. Do not log access/refresh tokens, authorization
  headers, raw child-process diagnostics, or authentication codes.
- Preserve the pinned source archive and official Claude package during tooling
  changes. npm's project-local remote/script approvals cover intentional package
  sources; do not replace them with blanket script permissions.
- Generated `vendor/` files and `bin/node.exe` are outputs. Change the preparation
  source and authored declaration overlay, then regenerate them. Do not edit
  installed dependencies or generated JavaScript to fix type errors.

## Development and packaging

- Keep `.mjs` ESM sources. Add JSDoc and concrete SDK types for authored code;
  TypeScript checks without emitting application code. Keep declarations for the
  generated adapter narrow and aligned with its pinned upstream API.
- From this folder use `npm run format`, `npm run lint`, `npm run typecheck`,
  `npm test`, and `npm run prepare:runtime`; root Poe tasks supply repository-wide
  formatting paths.
- Run Node's existing test runner, using synthetic credentials and loopback
  HTTP/SSE fixtures. Clean up servers, sessions, and temporary directories on
  failures. Add meaningful protocol/validation/cancellation regressions when
  changing behavior; use Python tests for the other side of the boundary.
- Packaging stages a production-only npm tree. Do not ship lint/type tools,
  development tests, or redundant optional-platform Claude binaries. Preserve the
  official Claude binary, bundled Node runtime, adapter, and license notices.
