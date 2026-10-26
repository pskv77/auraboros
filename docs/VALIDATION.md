# Проверка локальной alpha 0.0.1

Проверено 23 октября 2026 года на Windows x64.

- 10 Python-проверок: холст, выбор модели, редактируемый план, учебный цикл,
  квиз, завершение, смена Space, отсечение веток, сохранение и DPAPI.
- 2 Node-проверки: валидация ответа и настоящий Pi SDK с HTTP/SSE-фикстурой
  на 127.0.0.1; отсутствие инструментов работы с файлами и отмена до запроса.
- Собранный `Auraboros.exe --smoke --check-backend` завершился с кодом 0:
  Qt загрузился, встроенный Node запустил Pi, каталоги моделей получены,
  скриншот сохранён, используется JetBrainsMono Nerd Font.
- Существующие пользовательские учётные данные не использовались.
- Проверки выше выполнены перед подготовкой первого публичного alpha-релиза.

Следующая ручная проверка выполняется пользователем в приложении:
браузерный вход ChatGPT/Codex или Claude, выбор модели, «Проверить ответ модели»,
создание курса, прохождение урока, тест и продолжение после перезапуска.
Проверки с фикстурами не доказывают доступность конкретной модели по подписке.

Пользователь дополнительно запустил приложение и сообщил, что основной сценарий работает.
Это не означает отдельную проверку всех провайдеров и всех моделей.

## Web verification implementation — 2026-10-26

Validated on Windows x64 with synthetic credentials, local HTTP/SSE fixtures,
and isolated application profiles:

- `npm ci --offline --cache ../.cache/npm --no-audit --no-fund` completed in
  `backend/`; the existing Pi/Claude runtime pins and adapter archive are unchanged.
- `uv run poe check` passed: formatting, Python/JS/QML lint, Python/JS type checks,
  39 Python tests and 16 Node tests. pytest reported an existing cache-directory
  ACL warning while updating `.pytest_cache`; all tests passed.
- The real Pi SDK fixture exercised skill loading, research, HTML reading,
  source/quote validation, quiz evidence, and streaming after multiple tool calls.
- Fixtures cover unavailable search, partial results, a shared shortened deadline,
  cancellation, external-token refresh messages, forged citations, unsupported
  content, response size, redirects, private DNS results, and local-address denial.
- The official Codex 0.164.0 binary completed `initialize`, skill discovery, and
  creation of an isolated ephemeral thread without login or inference. A separate
  process test confirmed Windows child-process-tree termination on cancellation.
- Desktop regressions cover v2 migration, persistence/rechecks, original-Space
  targeting, stale/deleted responses, source links, literal source titles, quiz
  evidence hiding, ungraded disputed quizzes, and mastery/route separation.
- `uv run poe build` completed with production-only npm dependencies. Packaged
  backend modules matched source hashes; backend tests and TypeScript were absent.
  The official provider binaries, built-in skills, and Apache license were present.
- Source and frozen `--smoke --check-backend` runs exited 0 with separate profiles.
  Screenshots `smoke-output/factcheck-source.png` and
  `smoke-output/factcheck-frozen.png` were visually inspected.
- An additional fixture probe using the bundled Node and packaged backend passed
  skill loading, HTML-worker extraction, registry creation, and citation validation.
  One sandboxed probe reached its 10-second test deadline; the ordinary Windows
  run passed. The application retains its 12-second page and 90-second research
  limits. Native process checks were run with ordinary Windows permissions.

The build emitted the existing warning for an unused Qt asset-downloader plugin;
the source/frozen Qt smoke checks passed. No real credentials, OAuth login,
authenticated provider search, subscription entitlement, or real token renewal
were tested. Those manual steps remain required for both providers; see
[Web verification](FACTCHECK.md#manual-validation-still-required).
