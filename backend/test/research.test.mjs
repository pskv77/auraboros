import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { Research, loadSkill } from '../research.mjs';
import { SourceRegistry, validateFactCheck } from '../factcheck.mjs';
import { parseResult, runTurn } from '../turn.mjs';
import { isPublicAddress, publicUrl, readPublicPage } from '../web-reader.mjs';
import { searchCodex, searchClaude, codexConfig } from '../research-providers.mjs';
import { researchEnvironment } from '../research-process.mjs';

const quote =
  'The supported release is version 24. This text is authoritative for the fixture only.';
const page = {
  url: 'https://sources.example/article',
  title: 'Primary source',
  text: quote.repeat(4),
};
const claim = {
  text: 'Version 24 is supported.',
  target: 'explanation',
  verdict: 'confirmed',
  explanation: 'The primary source states the supported version.',
  citations: [{ source: 'S1', quote }],
};

test('only read sources and exact quotations are accepted; damaged checks preserve teaching', () => {
  const registry = new SourceRegistry();
  const raw = { claims: [claim], limitation: '' };
  assert.equal(validateFactCheck(raw, registry).status, 'error');
  registry.register(page);
  assert.equal(registry.register(page).id, 'S1');
  const valid = validateFactCheck(raw, registry);
  assert.equal(valid.status, 'complete');
  assert.match(valid.sources[0].contentHash, /^[0-9a-f]{64}$/);
  assert.equal(
    validateFactCheck(
      { claims: [{ ...claim, citations: [{ source: 'S1', quote: 'Invented quotation' }] }] },
      registry,
    ).status,
    'error',
  );
  assert.equal(
    validateFactCheck({ claims: [{ ...claim, citations: [] }] }, registry).status,
    'error',
  );
  assert.equal(validateFactCheck(raw, registry, {}, 'quiz').status, 'error');
  const result = parseResult(
    JSON.stringify({ title: 'Teaching', text: 'Useful teaching', factCheck: raw }),
    'lesson',
  );
  assert.ok('text' in result && result.text === 'Useful teaching');
  assert.equal(result.factCheck?.status, 'error');
});

test('public reader rejects local, private, metadata, mapped IPv6, credentials, and non-web URLs', async () => {
  for (const url of [
    'file:///C:/Windows',
    'http://localhost/',
    'http://localhost./',
    'http://127.1/',
    'http://2130706433/',
    'http://10.0.0.1/',
    'http://169.254.169.254/',
    'https://x.local/',
    'https://user:secret@example.org/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fc00::1]/',
    'https://example.org:8443/',
  ]) {
    assert.throws(() => publicUrl(url), url);
  }
  for (const address of [
    '0.0.0.0',
    '192.168.1.1',
    '100.64.0.1',
    '198.18.1.1',
    '::',
    '::ffff:8.8.8.8',
    '3fff::1',
  ])
    assert.equal(isPublicAddress(address), false, address);
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  await assert.rejects(readPublicPage('http://127.0.0.1/', AbortSignal.timeout(100)), /публичные/);
});

test('one deadline covers search, reading, repeated calls, and cancellation; partial sources survive', async () => {
  let searches = 0;
  const research = new Research({
    budgetMs: 40,
    search: async () => {
      searches++;
      return { searched: true, urls: [page.url, 'https://sources.example/fail'] };
    },
    readPage: async (url, signal) => {
      if (url === page.url) return page;
      await new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }),
      );
      return page;
    },
  });
  try {
    await research.research({ question: 'Check', claims: [] });
    assert.equal(research.registry.sources.length, 1);
    assert.match(research.limitation, /90 секунд/);
    await research.research({ question: 'Again', claims: [] });
    assert.equal(searches, 1);
    const result = validateFactCheck({ claims: [claim] }, research.registry, research);
    assert.equal(result.status, 'partial');
  } finally {
    await research.dispose();
  }
  const controller = new AbortController();
  let stopped = false;
  const cancelled = new Research({
    signal: controller.signal,
    search: (_input, signal) =>
      new Promise((_, reject) =>
        signal.addEventListener(
          'abort',
          () => {
            stopped = true;
            reject(new Error('cancel'));
          },
          { once: true },
        ),
      ),
  });
  const pending = cancelled.research({ question: 'Cancel', claims: [] });
  controller.abort();
  await pending;
  await cancelled.dispose();
  assert.equal(stopped, true);
  const unavailable = new Research({
    search: async () => {
      throw new Error('synthetic auth expired');
    },
  });
  try {
    await unavailable.research({ question: 'Check', claims: [] });
    assert.match(unavailable.limitation, /недоступны/);
    assert.equal(unavailable.registry.sources.length, 0);
  } finally {
    await unavailable.dispose();
  }
});

test('skills are a fixed registry and research environment excludes ambient accounts and keys', async () => {
  await assert.rejects(loadSkill('../private'));
  assert.match(await loadSkill('verify_claims'), /individual factual claims/);
  assert.deepEqual(
    researchEnvironment({
      PATH: 'path',
      OPENAI_API_KEY: 'synthetic',
      ANTHROPIC_API_KEY: 'synthetic',
      CODEX_HOME: 'unrelated',
      CLAUDE_CONFIG_DIR: 'app-profile',
    }),
    { PATH: 'path', CLAUDE_CONFIG_DIR: 'app-profile' },
  );
});

/** @param {(message: Record<string, any>, emit: (message: Record<string, any>) => void) => void} respond */
function fakeProcess(respond) {
  /** @type {(message: Record<string, any>) => void} */
  let handler;
  let closed = false;
  /** @type {Parameters<typeof import('../research-process.mjs').jsonProcess> | undefined} */
  let launchArgs;
  /** @type {typeof import('../research-process.mjs').jsonProcess} */
  const launch = (...args) => {
    launchArgs = args;
    return {
      onMessage(fn) {
        handler = fn;
      },
      onFailure() {},
      send(message) {
        queueMicrotask(() => respond(message, handler));
      },
      end() {},
      async close() {
        closed = true;
      },
    };
  };
  return {
    launch,
    get closed() {
      return closed;
    },
    get args() {
      return launchArgs;
    },
  };
}

test('Codex JSON-RPC uses external tokens, live search, ephemeral threads and host refresh', async () => {
  /** @type {Record<string, any>[]} */
  const methods = [];
  /** @type {boolean[]} */
  const refreshes = [];
  const fixture = fakeProcess((message, emit) => {
    if (message.method) methods.push(message);
    if (message.id && message.method)
      emit({
        id: message.id,
        result:
          message.method === 'thread/start'
            ? { thread: { id: 'fixture-thread' } }
            : message.method === 'skills/list'
              ? { data: [{ skills: [{ path: 'app-home/skill' }] }] }
              : {},
      });
    if (message.method === 'turn/start') {
      emit({
        method: 'account/chatgptAuthTokens/refresh',
        id: 900,
        params: { reason: 'unauthorized' },
      });
    }
    if (message.id === 900) {
      emit({ method: 'item/completed', params: { item: { type: 'webSearch' } } });
      emit({
        method: 'item/completed',
        params: { item: { type: 'agentMessage', text: JSON.stringify({ urls: [page.url] }) } },
      });
      emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    }
  });
  const result = await searchCodex(
    {
      cwd: 'app-work',
      home: 'app-home',
      model: 'selected-model',
      input: { question: 'Check', claims: ['claim'] },
      signal: AbortSignal.timeout(1000),
      tokens: async (refresh) => {
        refreshes.push(refresh);
        return { accessToken: 'synthetic-token', chatgptAccountId: 'synthetic-account' };
      },
    },
    fixture.launch,
  );
  assert.equal(result.searched, true);
  assert.deepEqual(refreshes, [false, true]);
  assert.equal(fixture.closed, true);
  const start = methods.find((m) => m.method === 'thread/start');
  assert.ok(start);
  assert.equal(start.params.ephemeral, true);
  assert.equal(start.params.sandbox, 'read-only');
  assert.equal(start.params.model, 'selected-model');
  assert.deepEqual(start.params.config['skills.config'], [
    { path: 'app-home/skill', enabled: false },
  ]);
  assert.equal(codexConfig['features.shell_tool'], false);
  assert.equal(codexConfig.web_search, 'live');
  assert.equal(fixture.args?.[2].env.CODEX_HOME, 'app-home');
});

test('Claude only has WebSearch/WebFetch; answer without a search does not establish web access', async () => {
  const fixture = fakeProcess((message, emit) => {
    if (message.type === 'user')
      emit({ type: 'result', subtype: 'success', result: JSON.stringify({ urls: [page.url] }) });
  });
  const result = await searchClaude(
    {
      cwd: 'app-work',
      model: 'selected-model',
      input: { question: 'Check', claims: [] },
      signal: AbortSignal.timeout(1000),
    },
    fixture.launch,
  );
  assert.equal(result.searched, false);
  const args = fixture.args?.[1] || [];
  assert.equal(args[args.indexOf('--tools') + 1], 'WebSearch,WebFetch');
  assert.ok(
    args.includes('--safe-mode') &&
      args.includes('--restricted') &&
      args.includes('--no-session-persistence'),
  );
  assert.equal(fixture.closed, true);
});

test('Claude web access requires a successful search tool result and denies executable tools', async () => {
  for (const isError of [false, true]) {
    const fixture = fakeProcess((message, emit) => {
      if (message.type !== 'user') return;
      emit({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', name: 'WebSearch', id: 'search-1' }] },
      });
      emit({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'search-1',
              is_error: isError,
              content: 'Fixture search result',
            },
          ],
        },
      });
      emit({ type: 'result', subtype: 'success', result: JSON.stringify({ urls: [page.url] }) });
    });
    const result = await searchClaude(
      {
        cwd: 'app-work',
        model: 'selected',
        input: { question: 'Check', claims: [] },
        signal: AbortSignal.timeout(1000),
      },
      fixture.launch,
    );
    assert.equal(result.searched, !isError);
  }
  const forbidden = fakeProcess((message, emit) => {
    if (message.type === 'user')
      emit({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', name: 'Bash', id: 'forbidden' }] },
      });
  });
  await assert.rejects(
    searchClaude(
      {
        cwd: 'app-work',
        model: 'selected',
        input: { question: 'Check', claims: [] },
        signal: AbortSignal.timeout(1000),
      },
      forbidden.launch,
    ),
    /запрещённый/,
  );
  assert.equal(forbidden.closed, true);
});

test('HTTP fixtures cover redirect validation, final URLs, formats, limits, cancellation, and DNS rebinding', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/redirect-local') {
      res.writeHead(302, { Location: 'http://127.0.0.1/private' });
      res.end();
    } else if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/plain' });
      res.end();
    } else if (req.url === '/loop') {
      res.writeHead(302, { Location: '/loop' });
      res.end();
    } else if (req.url === '/pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      res.end('unsupported');
    } else if (req.url === '/large') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('x'.repeat(1_500_001));
    } else if (req.url === '/slow') {
      /* The caller's AbortSignal must close this socket. */
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(quote.repeat(4));
    }
  });
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const local = `http://127.0.0.1:${address.port}`;
    let connections = 0;
    const transport = {
      lookup: /** @type {typeof import('node:dns/promises').lookup} */ (
        /** @type {unknown} */ (async () => [{ address: '93.184.216.34', family: 4 }])
      ),
      httpRequest: /** @type {typeof request} */ (
        (url, options, callback) => {
          connections++;
          assert.equal(typeof options.lookup, 'function');
          return request(
            local + new URL(String(url)).pathname,
            { signal: options.signal },
            callback,
          );
        }
      ),
      httpsRequest: /** @type {typeof import('node:https').request} */ (
        (url, options, callback) => {
          connections++;
          assert.equal(typeof options.lookup, 'function');
          return request(
            local + new URL(String(url)).pathname,
            { signal: options.signal },
            callback,
          );
        }
      ),
    };
    const result = await readPublicPage(
      'https://sources.example/redirect',
      AbortSignal.timeout(1000),
      transport,
    );
    assert.equal(result.url, 'https://sources.example/plain');
    assert.equal(result.text, quote.repeat(4));
    await assert.rejects(
      readPublicPage(
        'https://sources.example/redirect-local',
        AbortSignal.timeout(1000),
        transport,
      ),
      /публичные/,
    );
    await assert.rejects(
      readPublicPage('https://sources.example/loop', AbortSignal.timeout(1000), transport),
      /перенаправлений/,
    );
    await assert.rejects(
      readPublicPage('https://sources.example/pdf', AbortSignal.timeout(1000), transport),
      /формат/,
    );
    await assert.rejects(
      readPublicPage('https://sources.example/large', AbortSignal.timeout(1000), transport),
      /размера/,
    );
    await assert.rejects(
      readPublicPage('https://sources.example/slow', AbortSignal.timeout(30), transport),
    );
    const before = connections;
    const privateDns = {
      ...transport,
      lookup: /** @type {typeof import('node:dns/promises').lookup} */ (
        /** @type {unknown} */ (async () => [{ address: '127.0.0.1', family: 4 }])
      ),
    };
    await assert.rejects(
      readPublicPage('https://sources.example/plain', AbortSignal.timeout(1000), privateDns),
      /непубличный/,
    );
    assert.equal(connections, before);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('real Pi tool loop reads a fixture page, validates citations, and streams the final assistant message', async () => {
  /** @type {Record<string, any>[]} */
  const requests = [];
  let calls = 0;
  const final = {
    title: 'Verified lesson',
    text: 'Final explanation',
    complete: false,
    factCheck: { claims: [claim] },
    quiz: {
      question: 'Version?',
      options: ['24', 'Other'],
      correct: 0,
      explanation: 'Version 24',
      factCheck: { claims: [{ ...claim, target: 'quiz' }] },
    },
  };
  const server = createServer((req, res) => {
    if (req.url === '/article') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(
        `<html><title>Primary source</title><body><article><p>${quote.repeat(4)}</p><script>throw new Error('must never run')</script></article></body></html>`,
      );
      return;
    }
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push(JSON.parse(body));
      const index = calls++;
      const tool =
        index === 0
          ? { name: 'load_skill', arguments: JSON.stringify({ name: 'verify_claims' }) }
          : {
              name: 'research_web',
              arguments: JSON.stringify({
                question: 'Which version is supported?',
                claims: ['Version 24 is supported.'],
              }),
            };
      const delta =
        index < 2
          ? {
              content: JSON.stringify({ text: 'Intermediate ' + index }),
              tool_calls: [{ index: 0, id: 'tool-' + index, type: 'function', function: tool }],
            }
          : { content: JSON.stringify(final) };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const [part, finish] of [
        [delta, null],
        [{}, index < 2 ? 'tool_calls' : 'stop'],
      ])
        res.write(
          'data: ' +
            JSON.stringify({
              id: 'fixture',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: part, finish_reason: finish }],
            }) +
            '\n\n',
        );
      res.end('data: [DONE]\n\n');
    });
  });
  const tempRoot = fileURLToPath(new URL('../../smoke-output/', import.meta.url));
  await mkdir(tempRoot, { recursive: true });
  const cwd = await mkdtemp(join(tempRoot, 'research-test-'));
  /** @type {Research | undefined} */
  let research;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const local = `http://127.0.0.1:${address.port}`;
    const transport = {
      lookup: /** @type {typeof import('node:dns/promises').lookup} */ (
        /** @type {unknown} */ (async () => [{ address: '93.184.216.34', family: 4 }])
      ),
      httpRequest: /** @type {typeof request} */ (
        (url, options, callback) =>
          request(local + new URL(String(url)).pathname, { signal: options.signal }, callback)
      ),
      httpsRequest: /** @type {typeof import('node:https').request} */ (
        (url, options, callback) =>
          request(local + new URL(String(url)).pathname, { signal: options.signal }, callback)
      ),
    };
    research = new Research({
      search: async () => ({ searched: true, urls: [page.url] }),
      readPage: (url, signal) => readPublicPage(url, signal, transport),
    });
    const runtime = await ModelRuntime.create({
      credentials: {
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
      },
      modelsPath: null,
      refreshOnCreate: false,
    });
    runtime.registerProvider('fixture', {
      baseUrl: local + '/v1',
      api: 'openai-completions',
      apiKey: 'synthetic',
      models: [
        {
          id: 'fixture',
          name: 'Fixture',
          api: 'openai-completions',
          reasoning: false,
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 32000,
          maxTokens: 5000,
        },
      ],
    });
    const model = runtime.getModel('fixture', 'fixture');
    assert.ok(model);
    /** @type {string[]} */
    const deltas = [];
    const result = await runTurn({
      runtime,
      model,
      kind: 'lesson',
      prompt: 'Teach',
      system: 'Return JSON',
      cwd,
      research,
      onDelta: (text) => deltas.push(text),
      onSession: (session) =>
        assert.deepEqual(session.getActiveToolNames().toSorted(), ['load_skill', 'research_web']),
    });
    assert.ok('text' in result && 'quiz' in result);
    assert.equal(result.factCheck?.status, 'complete');
    assert.equal(result.quiz?.factCheck?.status, 'complete');
    assert.equal(result.factCheck?.sources[0].url, page.url);
    assert.equal(deltas.at(-1), 'Final explanation');
    assert.equal(calls, 3);
    assert.deepEqual(
      requests[0].tools
        .map((/** @type {{function: {name: string}}} */ t) => t.function.name)
        .toSorted(),
      ['load_skill', 'research_web'],
    );
    assert.ok(JSON.stringify(requests[2]).includes(quote));
  } finally {
    await research?.dispose();
    await new Promise((resolve) => server.close(resolve));
    assert.equal(cwd.startsWith(tempRoot), true);
    await rm(cwd, { recursive: true, force: true });
  }
});
