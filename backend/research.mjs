import { readFile } from 'node:fs/promises';
import { Type } from 'typebox';
import { SourceRegistry, RESEARCH_LIMIT } from './factcheck.mjs';
import { readPublicPage } from './web-reader.mjs';

const skills = new Map(
  ['primary_sources', 'verify_claims', 'sourced_explanation'].map((name) => [
    name,
    new URL(`./skills/${name}.txt`, import.meta.url),
  ]),
);
const noop = () => {};

/** @param {string} name */
export async function loadSkill(name) {
  const path = skills.get(name);
  if (!path) throw new Error('Неизвестный встроенный скилл.');
  return readFile(path, 'utf8');
}

/** @template T @param {Promise<T>} work @param {AbortSignal} signal @returns {Promise<T>} */
export async function abortable(work, signal) {
  signal.throwIfAborted();
  /** @type {() => void} */
  let stop = noop;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        stop = () => reject(new Error('Проверка остановлена или исчерпан лимит 90 секунд.'));
        signal.addEventListener('abort', stop, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

export class Research {
  registry = new SourceRegistry();
  attempted = false;
  limitation = '';
  searched = false;
  /** @type {AbortController | null} */
  deadline = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  timer;
  /** @type {Set<Promise<unknown>>} */
  inflight = new Set();

  /** @param {import('./types/contracts.d.mts').ResearchOptions} options */
  constructor(options) {
    this.options = options;
  }

  /** @param {import('./types/contracts.d.mts').ResearchInput} input @param {AbortSignal} [toolSignal] */
  async research(input, toolSignal) {
    this.attempted = true;
    if (!this.deadline) {
      this.deadline = new AbortController();
      this.timer = setTimeout(() => this.deadline?.abort(), this.options.budgetMs ?? 90000);
    }
    const signal = AbortSignal.any([
      this.deadline.signal,
      ...[this.options.signal, toolSignal].filter((s) => s != null),
    ]);
    try {
      signal.throwIfAborted();
      this.options.onStage?.('searching');
      const work = this.options.search(input, signal);
      this.inflight.add(work);
      work.finally(() => this.inflight.delete(work)).catch(noop);
      const result = await abortable(work, signal);
      if (!result.searched) throw new Error('Провайдер не выполнил веб-поиск.');
      this.searched = true;
      let failed = false;
      for (const url of [...new Set(result.urls)].slice(0, 8)) {
        if (this.registry.sources.length >= 8) break;
        signal.throwIfAborted();
        this.options.onStage?.('reading');
        try {
          this.registry.register(
            await abortable((this.options.readPage || readPublicPage)(url, signal), signal),
          );
        } catch {
          failed = true;
        }
      }
      signal.throwIfAborted();
      if (!this.registry.sources.length) throw new Error('Нет прочитанных источников.');
      if (failed)
        this.limitation = 'Часть найденных страниц не удалось прочитать; проверка неполная.';
      this.options.onStage?.('verifying');
    } catch {
      this.limitation =
        signal.aborted && !this.options.signal?.aborted
          ? 'Истёк общий лимит веб-проверки (90 секунд). Часть утверждений не проверена.'
          : RESEARCH_LIMIT;
      this.options.onStage?.('limited');
    }
    return { sources: this.registry.sources, limitation: this.limitation };
  }

  /** @returns {import('@earendil-works/pi-coding-agent').ToolDefinition[]} */
  tools() {
    return [
      {
        name: 'load_skill',
        label: 'Встроенные скиллы',
        description:
          'Load built-in instructions: primary_sources, verify_claims, sourced_explanation.',
        parameters: Type.Object(
          { name: Type.Union([...skills.keys()].map((name) => Type.Literal(name))) },
          { additionalProperties: false },
        ),
        execute: async (_id, args) => ({
          content: [
            { type: 'text', text: await loadSkill(/** @type {{name: string}} */ (args).name) },
          ],
          details: {},
        }),
      },
      {
        name: 'research_web',
        label: 'Проверка источников',
        description:
          'Search using the selected provider and read public sources. Pass only the question and claims, never learning history. Shared 90-second deadline.',
        parameters: Type.Object(
          {
            question: Type.String({ minLength: 1, maxLength: 4000 }),
            claims: Type.Array(Type.String({ minLength: 1, maxLength: 2000 }), { maxItems: 20 }),
          },
          { additionalProperties: false },
        ),
        execute: async (_id, args, signal) => ({
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                await this.research(
                  /** @type {import('./types/contracts.d.mts').ResearchInput} */ (args),
                  signal,
                ),
              ),
            },
          ],
          details: {},
        }),
      },
    ];
  }

  async dispose() {
    clearTimeout(this.timer);
    this.deadline?.abort();
    await Promise.allSettled(this.inflight);
  }
}
