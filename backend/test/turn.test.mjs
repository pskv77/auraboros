import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { parseResult, runTurn } from '../turn.mjs';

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
  const lesson = parseResult('Обычный ответ', 'lesson');
  assert.ok('text' in lesson);
  assert.equal(lesson.text, 'Обычный ответ');
});

test('real Pi SDK streams from a local fixture and has no coding tools', async () => {
  /** @type {{tools?: unknown[]} | undefined} */
  let requestBody;
  let calls = 0;
  const response = JSON.stringify({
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
      for (const part of [response.slice(0, 60), response.slice(60)])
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
    assert.equal(calls, 1, 'Cancellation before inference must not send a request');
  } finally {
    await new Promise((done) => server.close(done));
    const childPath = relative(tempRoot, cwd);
    assert.ok(childPath && !childPath.startsWith('..') && !isAbsolute(childPath));
    assert.equal(dirname(cwd), tempRoot.replace(/[\\/]$/, ''));
    await rm(cwd, { recursive: true, force: true });
  }
});
