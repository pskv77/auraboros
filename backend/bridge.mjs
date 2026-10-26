import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { createClaudeCodeProvider } from './vendor/pi-claude-code/provider.mjs';
import { getClaudeStatus } from './vendor/pi-claude-code/claude-cli.mjs';
import {
  cleanError,
  copilotModelRejectedMessage,
  isCopilotModelRejectedError,
  isOAuthCredentialError,
  loginOAuth,
  logoutOAuth,
  oauthProviderStatus,
  reauthMessage,
  shouldRemoveCredentialEnvironment,
} from './oauth-support.mjs';
import { runTurn } from './turn.mjs';
import { Research } from './research.mjs';
import { providerSearch } from './research-providers.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const profile = process.argv[2];
if (!profile) throw new Error('Profile path is required');
await mkdir(profile, { recursive: true });
for (const key of Object.keys(process.env))
  if (shouldRemoveCredentialEnvironment(key)) delete process.env[key];
process.env.CLAUDE_CONFIG_DIR = join(profile, 'claude');
process.env.PI_CLAUDE_CODE_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;
const claudeCommand = join(root, 'node_modules/@anthropic-ai/claude-code/bin/claude.exe');
process.env.PI_CLAUDE_CODE_COMMAND = claudeCommand;
await mkdir(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
/** @param {Record<string, unknown>} value */
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
/** @type {Map<string, import('./types/contracts.d.mts').Pending>} */
const pending = new Map();
/** @type {Map<string, Promise<unknown>>} */
const locks = new Map();
let serial = 0;
/** @type {import('./types/contracts.d.mts').Job | null} */
let job = null;
/** @type {AbortController | null} */
let loginController = null;
/** @type {import('node:child_process').ChildProcess | null} */
let claudeLogin = null;
const reauthRequired = new Set();
const verifiedProviders = new Set();
/** @type {Map<string, Set<string>>} */
const rejectedModels = new Map();
/**
 * @param {string} op
 * @param {Record<string, unknown>} [data]
 * @returns {Promise<unknown>}
 */
function host(op, data = {}) {
  const id = 'host-' + ++serial;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Хранилище приложения не ответило.'));
    }, 30000);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    send({ type: 'credential', id, op, ...data });
  });
}
/**
 * @template T
 * @param {string} provider
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function locked(provider, fn) {
  const prior = locks.get(provider) || Promise.resolve();
  const next = prior.catch(() => {}).then(fn);
  locks.set(provider, next);
  try {
    return await next;
  } finally {
    if (locks.get(provider) === next) locks.delete(provider);
  }
}
/** @type {import('@earendil-works/pi-ai').CredentialStore} */
const credentials = {
  read: async (provider) =>
    /** @type {import('@earendil-works/pi-ai').Credential | undefined} */ (
      (await host('read', { provider })) || undefined
    ),
  list: () =>
    /** @type {Promise<readonly import('@earendil-works/pi-ai').CredentialInfo[]>} */ (
      host('list')
    ),
  modify: (provider, fn) =>
    locked(provider, async () => {
      const current = /** @type {import('@earendil-works/pi-ai').Credential | undefined} */ (
        await host('read', { provider })
      );
      const next = await fn(current || undefined);
      if (next !== undefined) await host('write', { provider, value: next });
      return next === undefined ? current : next;
    }),
  delete: (provider) =>
    locked(provider, async () => {
      await host('delete', { provider });
    }),
};
const runtime = await ModelRuntime.create({
  credentials,
  modelsPath: null,
  modelsStorePath: join(profile, 'models-cache.json'),
  refreshOnCreate: false,
});
runtime.registerNativeProvider(createClaudeCodeProvider());
const allowed = ['openai-codex', 'github-copilot', 'claude-code'];
/** @type {Record<string, string>} */
const names = {
  'openai-codex': 'ChatGPT / Codex',
  'github-copilot': 'GitHub Copilot',
  'claude-code': 'Claude',
};
async function status() {
  const stored = await credentials.list();
  const claude = await getClaudeStatus(process.env, AbortSignal.timeout(15000));
  const providers = [];
  for (const id of allowed) {
    if (id === 'claude-code') {
      providers.push({
        id,
        name: names[id],
        connected: claude.loggedIn,
        credentialStored: claude.loggedIn,
        serviceStatus: claude.loggedIn ? 'available' : 'not_configured',
        serviceAvailable: claude.loggedIn,
        modelsAvailability: claude.loggedIn ? 'account' : 'not_authenticated',
        models: runtime.getModels(id).map((m) => ({ id: m.id, name: m.name })),
      });
    } else {
      providers.push(
        await oauthProviderStatus({
          id,
          name: names[id],
          runtime,
          credentials,
          stored: stored.some((c) => c.providerId === id),
          reauthRequired: reauthRequired.has(id),
          verified: verifiedProviders.has(id),
          rejectedModelIds: [...(rejectedModels.get(id) || [])],
        }),
      );
    }
  }
  return { providers };
}
/**
 * @param {import('@earendil-works/pi-ai').AuthPrompt} request
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<string>}
 */
function authPrompt(request, signal) {
  const id = 'prompt-' + ++serial;
  return new Promise((resolve, reject) => {
    const abort = () => {
      pending.delete(id);
      send({ type: 'auth_prompt_clear', id });
      reject(new Error('Вход отменён.'));
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    pending.set(id, {
      resolve: (v) => {
        signal?.removeEventListener('abort', abort);
        resolve(/** @type {string} */ (v));
      },
      reject,
    });
    send({ type: 'auth_prompt', id, prompt: request });
  });
}
/** @param {AbortSignal} signal */
async function loginClaude(signal) {
  await new Promise((resolve, reject) => {
    const child = spawn(claudeCommand, ['auth', 'login', '--claudeai'], {
      cwd: profile,
      env: process.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    claudeLogin = child;
    let output = '',
      prompted = false;
    const abort = () => {
      child.kill();
      reject(new Error('Вход отменён.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    /** @param {Buffer} chunk */
    const read = (chunk) => {
      // oxlint-disable-next-line no-control-regex -- Strip ANSI escape sequences from CLI output.
      const text = chunk.toString('utf8').replace(/\x1b\[[0-9;]*m/g, '');
      output = (output + text).slice(-12000);
      // oxlint-disable-next-line no-control-regex -- Exclude ESC from detected URLs.
      const urls = text.match(/https:\/\/[^\s<>"\x1b]+/g) || [];
      for (const url of urls)
        if (url.includes('oauth') || url.includes('authorize'))
          send({
            type: 'auth_event',
            event: {
              type: 'auth_url',
              url,
              open: false,
              instructions: 'Заверши вход в браузере Claude Code.',
            },
          });
      if (!prompted && /paste.*(?:code|url)|enter.*(?:code|url)/i.test(text)) {
        prompted = true;
        authPrompt(
          {
            type: 'manual_code',
            message: 'Если браузер не вернул ответ автоматически, вставь код Claude Code.',
          },
          signal,
        )
          .then((code) => child.stdin.write(code + '\n'))
          .catch(() => {});
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('error', reject);
    child.once('close', (code) => {
      signal.removeEventListener('abort', abort);
      claudeLogin = null;
      if (code === 0) resolve(undefined);
      else
        reject(
          new Error(
            signal.aborted ? 'Вход отменён.' : 'Claude Code не завершил вход. Попробуй ещё раз.',
          ),
        );
    });
  });
}
/** @param {import('./types/contracts.d.mts').Command} message */
async function handle(message) {
  if (message.type === 'host_reply' || message.type === 'auth_reply') {
    const callback = pending.get(message.id);
    if (callback) {
      pending.delete(message.id);
      if (message.error) callback.reject(new Error(message.error));
      else callback.resolve(message.value);
    }
    return;
  }
  if (message.type === 'cancel') {
    loginController?.abort();
    claudeLogin?.kill();
    if (job) {
      job.cancelled = true;
      job.controller.abort();
      await job.session?.abort();
    }
    return;
  }
  const id = message.id;
  try {
    if (message.type === 'status') {
      send({ type: 'result', id, data: await status() });
      return;
    }
    if (message.type === 'logout') {
      if (job || loginController) throw new Error('Сначала останови текущую операцию.');
      if (message.provider === 'claude-code')
        await new Promise((resolve, reject) => {
          const c = spawn(claudeCommand, ['auth', 'logout'], {
            cwd: profile,
            env: process.env,
            windowsHide: true,
            stdio: 'ignore',
          });
          c.once('error', reject);
          c.once('close', (code) =>
            code === 0 ? resolve(undefined) : reject(new Error('Не удалось выйти из Claude.')),
          );
        });
      else if (['openai-codex', 'github-copilot'].includes(message.provider))
        await logoutOAuth(runtime, message.provider);
      else throw new Error('Неизвестный провайдер');
      reauthRequired.delete(message.provider);
      verifiedProviders.delete(message.provider);
      rejectedModels.delete(message.provider);
      send({ type: 'result', id, data: await status() });
      return;
    }
    if (message.type === 'login') {
      if (job || loginController) throw new Error('Дождись завершения текущей операции.');
      if (!allowed.includes(message.provider)) throw new Error('Неизвестный провайдер');
      const controller = new AbortController();
      loginController = controller;
      const timer = setTimeout(() => controller.abort(), 600000);
      try {
        if (message.provider === 'claude-code') await loginClaude(controller.signal);
        else {
          let deviceId;
          try {
            deviceId = await readFile(join(profile, 'device-id'), 'utf8');
          } catch {
            deviceId = 'urn:uuid:' + randomUUID();
            await writeFile(join(profile, 'device-id'), deviceId, { mode: 0o600 });
          }
          await loginOAuth(
            runtime,
            message.provider,
            controller.signal,
            authPrompt,
            /** @param {import('@earendil-works/pi-ai').AuthEvent} event */
            (event) => send({ type: 'auth_event', event }),
            () => deviceId,
          );
        }
        reauthRequired.delete(message.provider);
        verifiedProviders.add(message.provider);
        rejectedModels.delete(message.provider);
        send({ type: 'result', id, data: await status() });
      } finally {
        clearTimeout(timer);
        loginController = null;
      }
      return;
    }
    if (message.type === 'generate' || message.type === 'web_test') {
      if (job || loginController) throw new Error('Сначала заверши текущую операцию.');
      if (!allowed.includes(message.provider)) throw new Error('Выбери провайдера в настройках.');
      if (reauthRequired.has(message.provider))
        throw new Error(`OAuth refresh failed for ${message.provider}`);
      if (['openai-codex', 'github-copilot'].includes(message.provider)) {
        const available = await runtime.getAvailable(message.provider);
        if (!available.some((candidate) => candidate.id === message.model))
          throw new Error(
            'Выбранная модель недоступна для подключённого аккаунта. Обнови список или выполни вход заново.',
          );
      }
      const model = runtime.getModel(message.provider, message.model);
      if (!model) throw new Error('Выбранная модель не найдена. Обнови список в настройках.');
      /** @type {import('./types/contracts.d.mts').Job} */
      const active = {
        id,
        session: null,
        cancelled: false,
        controller: new AbortController(),
        research: null,
      };
      job = active;
      const research = new Research({
        signal: active.controller.signal,
        onStage: (stage) => send({ type: 'research_stage', id, stage }),
        search: providerSearch({
          profile,
          provider: message.provider,
          model: message.model,
          tokens: async (refresh, signal) => {
            if (refresh) {
              const oauth = runtime.getProvider('openai-codex')?.auth.oauth;
              if (!oauth) throw new Error('Авторизация Codex недоступна.');
              await credentials.modify('openai-codex', async (current) => {
                if (current?.type !== 'oauth') throw new Error('Войди в ChatGPT заново.');
                return oauth.refresh(current, signal);
              });
            }
            const auth = await runtime.getAuth(model, { signal });
            const stored = await credentials.read('openai-codex');
            if (
              !auth?.auth.apiKey ||
              stored?.type !== 'oauth' ||
              typeof stored.accountId !== 'string'
            )
              throw new Error('Войди в ChatGPT заново.');
            return { accessToken: auth.auth.apiKey, chatgptAccountId: stored.accountId };
          },
        }),
      });
      const timer = setTimeout(() => {
        active.cancelled = true;
        active.controller.abort();
        active.session?.abort();
      }, 300000);
      active.research = research;
      try {
        if (message.type === 'web_test') {
          await research.research({
            question:
              'Найди официальную документацию выбранного провайдера о веб-поиске. Верни публичную страницу документации.',
            claims: [],
          });
          if (active.cancelled) throw new Error('Запрос остановлен.');
          send({
            type: 'result',
            id,
            data: {
              available: research.searched && research.registry.sources.length > 0,
              checkedAt: new Date().toISOString(),
              limitation: research.limitation,
            },
          });
          return;
        }
        const data = await runTurn({
          runtime,
          model,
          kind: message.kind,
          prompt: message.prompt,
          system: message.system,
          cwd: profile,
          research: message.kind === 'test' ? undefined : research,
          isCancelled: () => active.cancelled,
          onDelta: (text) => send({ type: 'delta', id, text }),
          onSession: (s) => {
            active.session = s;
            if (active.cancelled) s.abort();
          },
        });
        if (active.cancelled) throw new Error('Запрос остановлен.');
        verifiedProviders.add(message.provider);
        reauthRequired.delete(message.provider);
        send({ type: 'result', id, data });
      } finally {
        clearTimeout(timer);
        await research.dispose();
        job = null;
      }
      return;
    }
    throw new Error('Неизвестная команда');
  } catch (e) {
    const provider = 'provider' in message ? message.provider : undefined;
    const rejectedCopilotModel = provider === 'github-copilot' && isCopilotModelRejectedError(e);
    const authFailure =
      provider !== undefined &&
      ['openai-codex', 'github-copilot'].includes(provider) &&
      isOAuthCredentialError(e);
    if (authFailure) reauthRequired.add(provider);
    if (rejectedCopilotModel) {
      const rejected = rejectedModels.get(provider) || new Set();
      if ('model' in message) rejected.add(message.model);
      rejectedModels.set(provider, rejected);
      verifiedProviders.delete(provider);
    }
    send({
      type: 'error',
      id,
      error: rejectedCopilotModel
        ? copilotModelRejectedMessage()
        : authFailure
          ? reauthMessage(names[provider] || provider)
          : cleanError(e),
      reauthProvider: authFailure ? provider : undefined,
      rejectedModelProvider: rejectedCopilotModel ? provider : undefined,
      rejectedModel: rejectedCopilotModel && 'model' in message ? message.model : undefined,
    });
  }
}
createInterface({ input: process.stdin, crlfDelay: Infinity })
  .on('line', (line) => {
    try {
      /** @type {import('./types/contracts.d.mts').Command} */
      const message = JSON.parse(line);
      handle(message).catch((e) =>
        send({ type: 'error', id: 'id' in message ? message.id : undefined, error: cleanError(e) }),
      );
    } catch {
      send({ type: 'error', error: 'Некорректная команда приложения.' });
    }
  })
  .on('close', () => {
    loginController?.abort();
    claudeLogin?.kill();
    job?.session?.dispose();
    job?.controller.abort();
    Promise.resolve(job?.research?.dispose()).finally(() => process.exit(0));
  });
send({ type: 'ready' });
