import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { finalizeTurn, parseResult, runTurn } from '../turn.mjs';

test('invalid plans and invalid quiz answers are rejected', () => {
  assert.throws(() => parseResult('{"title":"x","lessons":[]}', 'plan'));
  assert.throws(() =>
    parseResult(
      JSON.stringify({
        text: 'x',
        quiz: { question: 'x', options: ['a', 'b'], correct: 8, explanation: 'x' },
      }),
      'lesson',
    ),
  );
  assert.throws(() => parseResult('Обычный ответ', 'lesson'), {
    code: 'text_instead_of_json',
  });
  assert.throws(
    () => parseResult('Приватная учебная формулировка 7f8a', 'lesson'),
    (error) => !String(/** @type {{message?: unknown}} */ (error).message).includes('7f8a'),
  );
  assert.throws(() => parseResult('{"title":"Шаг","text":"Ответ"', 'lesson'), {
    code: 'invalid_json',
  });
  assert.throws(() => parseResult('{"title":"Шаг","text":"Ответ","complete":"нет"}', 'lesson'), {
    code: 'invalid_schema',
  });
  const valid = parseResult('{"title":"Шаг","text":"Ответ","complete":false}', 'lesson');
  assert.ok('complete' in valid);
  assert.equal(valid.title, 'Шаг');
  assert.equal(valid.text, 'Ответ');
  assert.equal(valid.complete, false);
  assert.equal(valid.factCheck?.status, 'unchecked');
});

test('incomplete completion and bounded format recovery remain distinct', async () => {
  let incompletePrompts = 0;
  const incompleteSession = {
    messages: [
      /** @type {import('@earendil-works/pi-ai').AssistantMessage} */ (
        /** @type {unknown} */ ({ role: 'assistant', stopReason: 'length' })
      ),
    ],
    getLastAssistantText: () => '{"title":"Шаг","text":"Осмысленный, но оборванный ответ',
    setActiveToolsByName() {},
    async prompt() {
      incompletePrompts++;
    },
  };
  await assert.rejects(
    finalizeTurn(
      /** @type {import('@earendil-works/pi-coding-agent').AgentSession} */ (
        /** @type {unknown} */ (incompleteSession)
      ),
      'lesson',
      undefined,
      true,
    ),
    { code: 'incomplete' },
  );
  assert.equal(incompletePrompts, 0, 'a truncated response must never be retried automatically');

  const valid = '{"title":"Шаг","text":"Исправленный ответ","complete":false}';
  let attempts = 0;
  let tools = ['research_web'];
  const session = {
    messages: [
      /** @type {import('@earendil-works/pi-ai').AssistantMessage} */ (
        /** @type {unknown} */ ({ role: 'assistant', stopReason: 'stop' })
      ),
    ],
    getLastAssistantText: () => (attempts === 0 ? 'Обычный текст' : valid),
    /** @param {string[]} next */
    setActiveToolsByName(next) {
      tools = next;
    },
    async prompt() {
      attempts++;
      this.messages.push(
        /** @type {import('@earendil-works/pi-ai').AssistantMessage} */ (
          /** @type {unknown} */ ({ role: 'assistant', stopReason: 'stop' })
        ),
      );
    },
  };
  await assert.rejects(
    finalizeTurn(
      /** @type {import('@earendil-works/pi-coding-agent').AgentSession} */ (
        /** @type {unknown} */ (session)
      ),
      'lesson',
      undefined,
      false,
    ),
    { code: 'text_instead_of_json' },
  );
  assert.equal(attempts, 0, 'paid or unknown-price requests must not retry automatically');
  const result = await finalizeTurn(
    /** @type {import('@earendil-works/pi-coding-agent').AgentSession} */ (
      /** @type {unknown} */ (session)
    ),
    'lesson',
    undefined,
    true,
  );
  assert.equal(attempts, 1);
  assert.deepEqual(tools, []);
  assert.ok('text' in result && result.text === 'Исправленный ответ');
});

test('real Pi SDK streams from a local fixture and has no coding tools', async () => {
  /** @type {{tools?: unknown[], reasoning?: unknown} | undefined} */
  let requestBody;
  let calls = 0;
  const validResponse = JSON.stringify({
    title: 'Шаг',
    text: 'Настоящий поток через Pi SDK.',
    complete: false,
    knowledgeDelta: {
      processedEvents: ['teacher'],
      concepts: [{ id: 'stream', label: 'Поток', domain: 'Транспорт', aliases: [] }],
      observations: [
        {
          event: 'teacher',
          concept: 'stream',
          outcome: 'introduced',
          reason: 'Объяснение транспорта.',
          misconception: '',
        },
      ],
      relations: [],
    },
    quiz: {
      question: 'Что проверяем?',
      options: ['Поток', 'Файлы'],
      correct: 0,
      explanation: 'Проверяем транспорт.',
    },
  });
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requestBody = JSON.parse(body);
      calls++;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const part of [validResponse.slice(0, 60), validResponse.slice(60)])
        res.write(
          'data: ' +
            JSON.stringify({
              id: 'fixture',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: { content: part }, finish_reason: null }],
            }) +
            '\n\n',
        );
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'fixture',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          }) +
          '\n\n',
      );
      res.end('data: [DONE]\n\n');
    });
  });
  const tempRoot = fileURLToPath(new URL('../../smoke-output/', import.meta.url));
  await mkdir(tempRoot, { recursive: true });
  const cwd = await mkdtemp(join(tempRoot, 'pi-test-'));
  try {
    await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    /** @type {import('@earendil-works/pi-ai').CredentialStore} */
    const credentials = {
      async read() {
        return undefined;
      },
      async list() {
        return [];
      },
      async modify() {
        return undefined;
      },
      async delete() {},
    };
    const runtime = await ModelRuntime.create({
      credentials,
      refreshOnCreate: false,
      modelsPath: null,
    });
    runtime.registerProvider('fixture', {
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      api: 'openai-completions',
      apiKey: 'fixture-not-a-real-key',
      models: [
        {
          id: 'fixture',
          name: 'Local fixture',
          api: 'openai-completions',
          reasoning: false,
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 32000,
          maxTokens: 3000,
        },
      ],
    });
    /** @type {string[]} */
    const deltas = [];
    const model = runtime.getModel('fixture', 'fixture');
    assert.ok(model);
    const result = await runTurn({
      runtime,
      model,
      kind: 'lesson',
      prompt: 'Проверка',
      system: 'Верни JSON.',
      cwd,
      onDelta: (text) => deltas.push(text),
      onSession: (session) => assert.deepEqual(session.getActiveToolNames(), []),
    });
    assert.ok('text' in result && 'quiz' in result && result.quiz);
    assert.equal(result.text, 'Настоящий поток через Pi SDK.');
    assert.equal(result.quiz.correct, 0);
    assert.deepEqual(result.knowledgeDelta?.processedEvents, ['teacher']);
    assert.ok(deltas.some((text) => text.includes('Поток') || text.includes('поток')));
    assert.ok(requestBody);
    assert.ok(!requestBody.tools || requestBody.tools.length === 0);

    runtime.registerProvider('fixture-reasoning', {
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      api: 'openai-completions',
      apiKey: 'fixture-not-a-real-key',
      models: [
        {
          id: 'fixture-required-reasoning',
          name: 'Required reasoning fixture',
          api: 'openai-completions',
          reasoning: true,
          thinkingLevelMap: { off: null, minimal: 'minimal' },
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 32000,
          maxTokens: 3000,
          compat: { thinkingFormat: 'openrouter' },
        },
        {
          id: 'fixture-no-reasoning',
          name: 'No reasoning fixture',
          api: 'openai-completions',
          reasoning: false,
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 32000,
          maxTokens: 3000,
          compat: { thinkingFormat: 'openrouter' },
        },
      ],
    });
    const reasoningModel = runtime.getModel('fixture-reasoning', 'fixture-required-reasoning');
    assert.ok(reasoningModel);
    await runTurn({
      runtime,
      model: reasoningModel,
      kind: 'test',
      prompt: 'Reasoning payload',
      system: 'Test',
      cwd,
      thinkingLevel: 'minimal',
    });
    assert.deepEqual(requestBody?.reasoning, { effort: 'minimal' });

    const plainModel = runtime.getModel('fixture-reasoning', 'fixture-no-reasoning');
    assert.ok(plainModel);
    await runTurn({
      runtime,
      model: plainModel,
      kind: 'test',
      prompt: 'Plain payload',
      system: 'Test',
      cwd,
      thinkingLevel: 'off',
    });
    assert.equal(requestBody?.reasoning, undefined);

    await assert.rejects(
      runTurn({
        runtime,
        model,
        kind: 'lesson',
        prompt: 'Cancelled',
        system: 'Test',
        cwd,
        isCancelled: () => true,
      }),
      /остановлен/,
    );
    assert.equal(calls, 3, 'Cancellation before inference must not send a request');
  } finally {
    await new Promise((done) => server.close(done));
    const childPath = relative(tempRoot, cwd);
    assert.ok(childPath && !childPath.startsWith('..') && !isAbsolute(childPath));
    assert.equal(dirname(cwd), tempRoot.replace(/[\\/]$/, ''));
    await rm(cwd, { recursive: true, force: true });
  }
});
