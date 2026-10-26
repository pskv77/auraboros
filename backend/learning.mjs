/** @param {unknown} value @returns {Record<string, unknown>} */
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid object');
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {unknown} value @param {number} limit @returns {unknown[]} */
function list(value, limit) {
  if (!Array.isArray(value) || value.length > limit) throw new Error('Invalid list');
  return value;
}

/** @param {unknown} value @param {number} limit @returns {string} */
function text(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit)
    throw new Error('Invalid text');
  return value.trim();
}

/** @param {unknown} value @param {number} limit */
function ids(value, limit) {
  const result = list(value, limit).map((v) => text(v, 120));
  if (new Set(result).size !== result.length) throw new Error('Duplicate IDs');
  return result;
}

/** @param {unknown} raw @returns {import('./types/contracts.d.mts').KnowledgeDelta} */
export function parseKnowledge(raw) {
  const value = object(raw);
  const processedEvents = ids(value.processedEvents, 41);
  if (!processedEvents.length) throw new Error('Missing events');
  const concepts = list(value.concepts, 50).map((rawConcept) => {
    const c = object(rawConcept);
    return {
      id: text(c.id, 120),
      label: text(c.label, 160),
      domain: text(c.domain, 160),
      aliases: list(c.aliases, 12).map((a) => text(a, 160)),
    };
  });
  if (new Set(concepts.map((c) => c.id)).size !== concepts.length)
    throw new Error('Duplicate concepts');
  const observations = list(value.observations, 200).map((rawObservation) => {
    const o = object(rawObservation);
    const event = text(o.event, 120);
    if (
      !processedEvents.includes(event) ||
      !['unverified', 'introduced', 'demonstrated', 'gap'].includes(String(o.outcome))
    )
      throw new Error('Invalid observation');
    const misconception = o.misconception ?? '';
    if (
      typeof misconception !== 'string' ||
      misconception.length > 1000 ||
      (misconception && o.outcome !== 'gap')
    )
      throw new Error('Invalid misconception');
    return {
      event,
      concept: text(o.concept, 120),
      outcome:
        /** @type {import('./types/contracts.d.mts').KnowledgeDelta['observations'][number]['outcome']} */ (
          o.outcome
        ),
      reason: text(o.reason, 1000),
      misconception,
    };
  });
  const relations = list(value.relations, 100).map((rawRelation) => {
    const r = object(rawRelation);
    const source = text(r.source, 120),
      target = text(r.target, 120),
      event = text(r.event, 120);
    if (
      source === target ||
      !processedEvents.includes(event) ||
      !['prerequisite', 'part_of', 'related'].includes(String(r.kind))
    )
      throw new Error('Invalid relation');
    return {
      source,
      target,
      event,
      kind: /** @type {import('./types/contracts.d.mts').KnowledgeDelta['relations'][number]['kind']} */ (
        r.kind
      ),
    };
  });
  return { processedEvents, concepts, observations, relations };
}

/** @param {unknown} raw @returns {import('./types/contracts.d.mts').CourseDelta} */
export function parseCourse(raw) {
  const value = object(raw);
  const events = ids(value.events, 41);
  if (!events.length) throw new Error('Missing evidence');
  return {
    reason: text(value.reason, 1000),
    events,
    add: list(value.add, 10).map((rawLesson) => {
      const l = object(rawLesson);
      return { id: text(l.id, 120), title: text(l.title, 160), goal: text(l.goal, 3000) };
    }),
    skip: ids(value.skip, 30),
    order: ids(value.order, 30),
  };
}

/** @param {Record<string, unknown>} value @returns {import('./types/contracts.d.mts').LearningFields} */
export function learningFields(value) {
  /** @type {import('./types/contracts.d.mts').LearningFields} */
  const result = {};
  try {
    result.knowledgeDelta = parseKnowledge(value.knowledgeDelta);
  } catch {
    result.knowledgeError = 'Граф знаний не обновлён: ответ модели не прошёл проверку.';
  }
  if (value.courseDelta != null) {
    try {
      result.courseDelta = parseCourse(value.courseDelta);
    } catch {
      result.courseError = 'Изменения программы не прошли проверку.';
    }
  }
  return result;
}
