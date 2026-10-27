import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { learningFields } from './learning.mjs';
import { FACTCHECK_PROMPT, SourceRegistry, validateFactCheck } from './factcheck.mjs';

/**
 * @param {string} raw
 * @param {import('./types/contracts.d.mts').Kind} kind
 * @param {import('./research.mjs').Research} [research]
 * @returns {import('./types/contracts.d.mts').TurnResult}
 */
export function parseResult(raw, kind, research) {
  if (kind === 'test') return { text: raw };
  let text = raw
    .trim()
    .replace(/^```(?:json)?\s*/, '')
    .replace(/\s*```$/, '');
  const start = text.indexOf('{'),
    end = text.lastIndexOf('}');
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    if (kind === 'lesson' && !raw.trim().startsWith('{'))
      return {
        title: 'Продолжим',
        text: raw,
        complete: false,
        ...learningFields({}),
        factCheck: validateFactCheck(null, research?.registry || new SourceRegistry(), research),
      };
    throw new Error('Модель вернула некорректный формат. Повтори запрос.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Модель вернула некорректный формат. Повтори запрос.');
  const factCheck = validateFactCheck(
    value.factCheck,
    research?.registry || new SourceRegistry(),
    research,
    kind === 'plan' ? 'plan' : kind === 'factcheck' ? undefined : 'explanation',
  );
  if (kind === 'factcheck') return { text: String(value.text || '').slice(0, 60000), factCheck };
  if (kind === 'plan') {
    if (
      typeof value.title !== 'string' ||
      !Array.isArray(value.lessons) ||
      !value.lessons.length ||
      value.lessons.length > 30
    )
      throw new Error('План курса не прошёл проверку. Попробуй ещё раз.');
    return {
      ...learningFields(value),
      factCheck,
      title: value.title.slice(0, 120),
      summary: String(value.summary || '').slice(0, 3000),
      lessons: value.lessons.map((/** @type {{title: string, goal: string}} */ l) => {
        if (typeof l.title !== 'string' || !l.title.trim() || typeof l.goal !== 'string')
          throw new Error('В плане есть урок без темы или цели.');
        return { title: l.title.slice(0, 160), goal: l.goal.slice(0, 3000) };
      }),
    };
  }
  if (typeof value.text !== 'string' || !value.text.trim())
    throw new Error('Модель вернула пустой ответ.');
  /** @type {import('./types/contracts.d.mts').LessonResult} */
  const result = {
    ...learningFields(value),
    factCheck,
    title: String(value.title || 'Продолжим').slice(0, 160),
    text: value.text.slice(0, 60000),
    complete: value.complete === true,
  };
  if (value.quiz) {
    const q = value.quiz;
    if (
      typeof q.question !== 'string' ||
      !Array.isArray(q.options) ||
      q.options.length < 2 ||
      q.options.length > 8 ||
      q.options.some((/** @type {unknown} */ o) => typeof o !== 'string') ||
      !Number.isInteger(q.correct) ||
      q.correct < 0 ||
      q.correct >= q.options.length ||
      typeof q.explanation !== 'string'
    )
      throw new Error('Тест содержит некорректные варианты ответа. Повтори запрос.');
    result.quiz = {
      question: q.question.slice(0, 4000),
      options: q.options.map((/** @type {string} */ o) => o.slice(0, 2000)),
      correct: q.correct,
      explanation: q.explanation.slice(0, 6000),
      factCheck: validateFactCheck(
        q.factCheck,
        research?.registry || new SourceRegistry(),
        research,
        'quiz',
      ),
    };
    result.complete = false;
  }

  if (value.diagram) {
    const d = value.diagram;
    if (typeof d.code !== 'string') throw new Error('Некорректный код схемы');
    result.diagram = {
      code: d.code.slice(0, 10000),
      caption: String(d.caption || '').slice(0, 500)
    };
  }

  if (value.image) {
    const i = value.image;
    result.image = {
      prompt: String(i.prompt || '').slice(0, 2000),
      caption: String(i.caption || '').slice(0, 500)
    };
  }

  if (value.questionnaire) {
    const q = value.questionnaire;
    if (!Array.isArray(q.questions)) throw new Error('Некорректный опросник');
    result.questionnaire = {
      title: String(q.title || 'Опрос').slice(0, 160),
      questions: q.questions.map((/** @type {any} */ question) => ({
        text: String(question.text || '').slice(0, 1000),
        type: question.type === 'choice' ? 'choice' : 'text',
        options: Array.isArray(question.options) ? question.options.map((/** @type {any} */ o) => String(o).slice(0, 200)) : []
      })).slice(0, 20) 
    };
  }
  return result;
}

/** @param {import('./types/contracts.d.mts').TurnOptions} options */
export async function runTurn({
  runtime,
  model,
  kind,
  prompt,
  system,
  cwd,
  onDelta,
  onSession,
  isCancelled,
  research,
}) {
  const settings = SettingsManager.inMemory({
    compaction: { enabled: false },
    retry: { enabled: false },
    cacheWarming: 'off',
    defaultTools: [],
  });
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir: cwd,
    settingsManager: settings,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPromptOverride: () =>
      system +
      (kind === 'test' ? '' : FACTCHECK_PROMPT + '\nДата запроса: ' + new Date().toISOString()),
  });
  await loader.reload();
  const { session } = await createAgentSession({
    cwd,
    agentDir: cwd,
    modelRuntime: runtime,
    model,
    thinkingLevel: 'off',
    tools: kind === 'test' ? [] : ['load_skill', 'research_web'],
    customTools: kind === 'test' ? [] : research?.tools() || [],
    noTools: 'builtin',
    settingsManager: settings,
    resourceLoader: loader,
    sessionManager: SessionManager.inMemory(cwd),
  });
  let accumulated = '',
    sent = '';
  onSession?.(session);
  session.subscribe((event) => {
    if (event.type === 'message_start' && event.message.role === 'assistant') {
      accumulated = '';
      sent = '';
      onDelta?.('');
    }
    if (event.type !== 'message_update' || event.assistantMessageEvent.type !== 'text_delta')
      return;
    accumulated += event.assistantMessageEvent.delta;
    if (kind === 'test') {
      onDelta?.(accumulated);
      return;
    }
    const match = accumulated.match(/"text"\s*:\s*"((?:\\.|[^"\\])*)/);
    if (match) {
      try {
        const value = JSON.parse('"' + match[1] + '"');
        if (value !== sent) {
          sent = value;
          onDelta?.(value);
        }
      } catch {}
    }
  });
  try {
    if (isCancelled?.()) throw new Error('Запрос остановлен.');
    await session.prompt(prompt, { expandPromptTemplates: false });
    if (kind === 'factcheck' && research && !research.attempted) {
      await session.prompt(
        'Для завершения проверки обязательно вызови research_web с утверждениями из переданного материала. Затем верни итоговый JSON.',
        { expandPromptTemplates: false },
      );
      if (!research.attempted)
        research.limitation = 'Модель не выполнила обязательную веб-проверку.';
    }
    const last = session.messages.findLast((m) => m.role === 'assistant');
    if (last?.stopReason === 'error')
      throw new Error(last.errorMessage || 'Провайдер вернул ошибку.');
    if (last?.stopReason === 'aborted') throw new Error('Запрос остановлен.');
    return parseResult(session.getLastAssistantText() || '', kind, research);
  } finally {
    session.dispose();
  }
}
