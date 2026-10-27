import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonProcess, researchEnvironment } from '../research-process.mjs';
import { codexCommand, codexConfig, RESEARCH_SYSTEM } from '../research-providers.mjs';
import { abortable } from '../research.mjs';

test(
  'official Codex runtime accepts the isolated ephemeral app-server protocol without inference',
  { timeout: 20000 },
  async (context) => {
    const tempRoot = fileURLToPath(new URL('../../smoke-output/', import.meta.url));
    await mkdir(tempRoot, { recursive: true });
    const directory = await mkdtemp(join(tempRoot, 'codex-rpc-'));
    const home = join(directory, 'home'),
      cwd = join(directory, 'work');
    await mkdir(home);
    await mkdir(cwd);
    const signal = AbortSignal.timeout(15000);
    const child = jsonProcess(
      codexCommand,
      [
        'app-server',
        '--listen',
        'stdio://',
        ...Object.entries(codexConfig).flatMap(([key, value]) => [
          '-c',
          `${key}=${typeof value === 'object' ? '{}' : JSON.stringify(value)}`,
        ]),
      ],
      {
        cwd,
        signal,
        env: {
          ...researchEnvironment(process.env),
          CODEX_HOME: home,
          HOME: home,
          USERPROFILE: home,
        },
      },
    );
    let serial = 0;
    /** @type {Map<number, {resolve: (value: any) => void, reject: (error: Error) => void}>} */
    const pending = new Map();
    child.onFailure((error) => {
      for (const request of pending.values()) request.reject(error);
      pending.clear();
    });
    child.onMessage((message) => {
      const request = pending.get(message.id);
      pending.delete(message.id);
      if (message.error)
        request?.reject(new Error('Native app-server rejected ' + message.error.code));
      else request?.resolve(message.result);
    });
    /** @param {string} method @param {Record<string, unknown>} params */
    const rpc = async (method, params) => {
      try {
        return await abortable(
          new Promise((resolve, reject) => {
            const id = ++serial;
            pending.set(id, { resolve, reject });
            child.send({ id, method, params });
          }),
          signal,
        );
      } catch (error) {
        if (signal.aborted)
          throw new Error(`Codex fixture exceeded its 15-second deadline during ${method}.`, {
            cause: error,
          });
        throw error;
      }
    };
    try {
      await rpc('initialize', {
        clientInfo: { name: 'auraboros_fixture', version: '0.0.1' },
        capabilities: { experimentalApi: true },
      });
      context.diagnostic('Native initialize completed.');
      child.send({ method: 'initialized', params: {} });
      const catalog = await rpc('skills/list', { cwds: [cwd], forceReload: true });
      context.diagnostic('Native skills/list completed.');
      const disabled = catalog.data.flatMap((/** @type {{skills: {path: string}[]}} */ entry) =>
        entry.skills.map((skill) => ({ path: skill.path, enabled: false })),
      );
      const result = await rpc('thread/start', {
        model: 'fixture',
        cwd,
        ephemeral: true,
        approvalPolicy: 'never',
        sandbox: 'read-only',
        baseInstructions: RESEARCH_SYSTEM,
        developerInstructions: RESEARCH_SYSTEM,
        config: { ...codexConfig, 'skills.config': disabled },
      });
      context.diagnostic('Native thread/start completed.');
      assert.equal(result.thread.ephemeral, true);
      assert.ok(result.thread.id);
      assert.deepEqual(result.instructionSources || [], []);
    } finally {
      await child.close();
      assert.equal(directory.startsWith(tempRoot), true);
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  },
);

test(
  'research cancellation terminates the Windows child process tree',
  { timeout: 10000 },
  async () => {
    const controller = new AbortController();
    const cwd = fileURLToPath(new URL('../../smoke-output/', import.meta.url));
    await mkdir(cwd, { recursive: true });
    const script =
      "const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'}); process.stdout.write(JSON.stringify({pid:child.pid})+'\\n'); setInterval(()=>{},1000);";
    const child = jsonProcess(process.execPath, ['-e', script], {
      cwd,
      env: researchEnvironment(process.env),
      signal: controller.signal,
    });
    let pid = 0;
    try {
      const ready = new Promise((/** @type {(value: number) => void} */ resolve, reject) => {
        child.onFailure(reject);
        child.onMessage((message) => resolve(message.pid));
      });
      const readySignal = AbortSignal.timeout(5000);
      try {
        pid = await abortable(ready, readySignal);
      } catch (error) {
        if (readySignal.aborted)
          throw new Error('Process-tree fixture did not report its child PID within 5 seconds.', {
            cause: error,
          });
        throw error;
      }
      assert.ok(pid > 0);
      controller.abort();
    } finally {
      await child.close();
    }
    assert.throws(() => process.kill(pid, 0));
  },
);
