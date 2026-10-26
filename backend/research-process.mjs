import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

const noop = () => {};

/** @param {NodeJS.ProcessEnv} original */
export function researchEnvironment(original) {
  /** @type {NodeJS.ProcessEnv} */
  const env = {};
  for (const [key, value] of Object.entries(original))
    if (
      /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|APPDATA|LOCALAPPDATA|USERPROFILE|HOME|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROCESSOR_ARCHITECTURE|OS|CLAUDE_CONFIG_DIR)$/i.test(
        key,
      )
    )
      env[key] = value;
  return env;
}

/**
 * Raw child diagnostics never cross the application protocol.
 * @param {string} command
 * @param {string[]} args
 * @param {{cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal}} options
 */
export function jsonProcess(command, args, options) {
  options.signal.throwIfAborted();
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  /** @type {(value: Record<string, any>) => void} */
  let onMessage = noop;
  /** @type {(error: Error) => void} */
  let onFailure = noop;
  let size = 0;
  const reader = createInterface({ input: child.stdout });
  reader.on('line', (line) => {
    size += Buffer.byteLength(line);
    if (size > 3_000_000) {
      onFailure(new Error('Ответ исследовательского процесса слишком большой.'));
      child.kill();
      return;
    }
    try {
      onMessage(JSON.parse(line));
    } catch {
      onFailure(new Error('Некорректный ответ исследовательского процесса.'));
    }
  });
  const closed = new Promise((resolve) => child.once('close', resolve));
  child.once('error', () =>
    onFailure(new Error('Не удалось запустить исследовательский runtime.')),
  );
  child.once('close', () => onFailure(new Error('Исследовательский процесс завершился.')));
  child.stdin.once('error', () =>
    onFailure(new Error('Исследовательский процесс закрыл канал запросов.')),
  );
  /** @type {Promise<unknown> | undefined} */
  let stopping;
  const stop = () => {
    if (stopping) return;
    if (child.pid && process.platform === 'win32') {
      // Terminate the process tree; the model never receives an execution tool.
      const killer = spawn(
        join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'],
        {
          windowsHide: true,
          stdio: 'ignore',
        },
      );
      killer.once('error', () => child.kill('SIGKILL'));
      killer.once('close', (code) => {
        if (code !== 0) child.kill('SIGKILL');
      });
      stopping = new Promise((resolve) => killer.once('close', resolve));
    } else child.kill('SIGKILL');
  };
  options.signal.addEventListener('abort', stop, { once: true });
  if (options.signal.aborted) stop();
  return {
    /** @param {(message: Record<string, any>) => void} handler */
    onMessage(handler) {
      onMessage = handler;
    },
    /** @param {(error: Error) => void} handler */
    onFailure(handler) {
      onFailure = handler;
    },
    /** @param {Record<string, unknown>} message */
    send(message) {
      if (!child.stdin.destroyed) child.stdin.write(JSON.stringify(message) + '\n');
    },
    end() {
      child.stdin.end();
    },
    async close() {
      options.signal.removeEventListener('abort', stop);
      if (child.exitCode === null && child.signalCode === null) stop();
      child.stdin.destroy();
      child.stdout.destroy();
      await closed;
      await stopping;
      reader.close();
    },
  };
}
