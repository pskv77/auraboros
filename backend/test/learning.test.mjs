import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKnowledge, parseCourse } from '../learning.mjs';
import { parseResult } from '../turn.mjs';

const graph = () => ({
  processedEvents: ['learner', 'teacher'],
  concepts: [{ id: 'loss', label: 'Функция потерь', domain: 'Машинное обучение', aliases: [] }],
  observations: [
    {
      event: 'learner',
      concept: 'loss',
      outcome: 'gap',
      reason: 'Ответ содержит ошибку.',
      misconception: 'Ошибка и скорость — разные величины.',
    },
  ],
  relations: [],
});

test('graph validation rejects malformed, oversized, and unsupported observations', () => {
  assert.deepEqual(parseKnowledge(graph()), graph());
  for (const raw of [
    null,
    [],
    {},
    { ...graph(), processedEvents: ['learner', 'learner'] },
    { ...graph(), concepts: Array(51).fill(graph().concepts[0]) },
    { ...graph(), observations: [{ ...graph().observations[0], event: 'unknown' }] },
    { ...graph(), observations: [{ ...graph().observations[0], outcome: 'mastered' }] },
    {
      ...graph(),
      relations: [{ source: 'loss', target: 'loss', event: 'learner', kind: 'related' }],
    },
  ]) {
    assert.throws(() => parseKnowledge(raw));
  }
});

test('a valid teaching reply or plan survives a graph error with an explicit error', () => {
  const result = parseResult(
    JSON.stringify({
      title: 'Урок',
      text: 'Объяснение сохранено.',
      complete: true,
      knowledgeDelta: { invalid: true },
    }),
    'lesson',
  );
  assert.ok('complete' in result);
  assert.equal(result.text, 'Объяснение сохранено.');
  assert.equal(result.complete, true);
  assert.ok(result.knowledgeError);
  assert.equal(result.knowledgeDelta, undefined);
  const plan = parseResult(
    JSON.stringify({
      title: 'Курс',
      lessons: [{ title: 'Тема', goal: 'Цель' }],
      knowledgeDelta: graph(),
    }),
    'plan',
  );
  assert.ok('lessons' in plan);
  assert.deepEqual(plan.knowledgeDelta, graph());
  assert.throws(() => parseResult('null', 'lesson'));
  assert.throws(() => parseResult('[]', 'plan'));
  assert.deepEqual(parseResult('Проверка подключения', 'test'), { text: 'Проверка подключения' });
});

test('course changes are bounded and validated separately from graph and teaching', () => {
  const delta = {
    reason: 'Нужна практика',
    events: ['learner'],
    add: [{ id: 'new', title: 'Практика', goal: 'Разобрать пример' }],
    skip: [],
    order: ['future', 'new'],
  };
  assert.deepEqual(parseCourse(delta), delta);
  assert.throws(() => parseCourse({ ...delta, order: ['future', 'future'] }));
  assert.throws(() => parseCourse({ ...delta, events: [] }));
  const result = parseResult(
    JSON.stringify({
      title: 'Урок',
      text: 'Объяснение.',
      knowledgeDelta: graph(),
      courseDelta: { invalid: true },
    }),
    'lesson',
  );
  assert.ok('complete' in result);
  assert.deepEqual(result.knowledgeDelta, graph());
  assert.ok(result.courseError);
  assert.equal(result.courseDelta, undefined);
});
