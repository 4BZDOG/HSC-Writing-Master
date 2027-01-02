import type { Topic } from '../types';

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function firstCourse(input: unknown) {
  const wrapped = isRow(input) ? (input.courses ?? input.data ?? [input]) : input;
  const row = Array.isArray(wrapped) ? wrapped[0] : undefined;
  return isRow(row) ? row : undefined;
}

export type QuestionBaseline = Record<string, string>;

export function readStudioQuestionBaseline(input: unknown): QuestionBaseline | undefined {
  const baseline = firstCourse(input)?.studioQuestionBaseline;
  if (!isRow(baseline)) return undefined;
  return Object.fromEntries(
    Object.entries(baseline).filter(
      ([, value]) =>
        typeof value === 'string' &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
        Number.isFinite(Date.parse(value))
    )
  ) as QuestionBaseline;
}

export function readStudioRevision(input: unknown): number | undefined {
  const revision = firstCourse(input)?.studioRevision;
  return typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0
    ? revision
    : undefined;
}

/**
 * Before the shared importer applies defaults, fill in omitted editable fields
 * from their matching IDs. Only walk rows in the file. Copying entire existing
 * prompts here would pull in drafts, sync state and unselected sample answers.
 * Bare topics keep the ordinary single-topic import behaviour.
 */
export function prepareAuditImport(
  input: unknown,
  courseId: string,
  courseName: string,
  existingTopics: Topic[]
): unknown {
  if (isRow(input) && 'subTopics' in input && !('topics' in input)) return input;
  const wrapped = isRow(input) ? (input.courses ?? input.data ?? [input]) : input;
  if (!Array.isArray(wrapped) || wrapped.length !== 1 || !isRow(wrapped[0])) {
    throw new Error('Choose one course export or a single topic file.');
  }
  const course = wrapped[0];
  if (course.id !== courseId) {
    throw new Error('The course ID does not match. Select the original course and try again.');
  }

  const ids = new Set<string>();
  function rows<T extends { id: string }>(
    incoming: unknown,
    existing: T[] = [],
    visit: (row: Row, match?: T) => Row
  ) {
    if (incoming === undefined) return [];
    if (!Array.isArray(incoming)) throw new Error('Expected a list of items in the course file.');
    const byId = new Map(existing.map((item) => [item.id, item]));
    return incoming.map((row: unknown) => {
      if (!isRow(row)) throw new Error('Invalid item in the course file.');
      const id = row.id;
      if (id === undefined) return visit(row);
      if (typeof id !== 'string' || !id.trim())
        throw new Error('Invalid item ID in the course file.');
      if (ids.has(id)) throw new Error(`Duplicate item ID “${id}”. Keep only one copy.`);
      ids.add(id);
      return visit(row, byId.get(id));
    });
  }

  function required(value: unknown, field: string) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`Missing or empty ${field} in the course file.`);
    }
    return value;
  }

  const topics = rows(course.topics, existingTopics, (topic, t) => ({
    ...topic,
    name: required(topic.name ?? t?.name, 'topic name'),
    subTopics: rows(topic.subTopics, t?.subTopics, (sub, st) => ({
      ...sub,
      name: required(sub.name ?? st?.name, 'sub-topic name'),
      dotPoints: rows(sub.dotPoints, st?.dotPoints, (point, dp) => ({
        ...point,
        description: required(point.description ?? dp?.description, 'dot point description'),
        prompts: rows(point.prompts, dp?.prompts, (prompt, p) => ({
          totalMarks: p?.totalMarks,
          verb: p?.verb,
          scenario: p?.scenario,
          linkedOutcomes: p?.linkedOutcomes,
          relatedTopics: p?.relatedTopics,
          prerequisiteKnowledge: p?.prerequisiteKnowledge,
          markerNotes: p?.markerNotes,
          commonStudentErrors: p?.commonStudentErrors,
          keywords: p?.keywords,
          markingCriteria: p?.markingCriteria,
          isPastHSC: p?.isPastHSC,
          ...prompt,
          question: required(prompt.question ?? p?.question, 'question'),
          sampleAnswers: rows(prompt.sampleAnswers, p?.sampleAnswers, (sample, sa) => ({
            // The importer recalculates the band from the mark.
            band: 1,
            mark: sa?.mark,
            source: sa?.source,
            ...sample,
            answer: required(sample.answer ?? sa?.answer, 'sample answer'),
          })),
        })),
      })),
    })),
  }));
  if (!topics.length) throw new Error('The course file contains no topics.');
  return [{ id: courseId, name: courseName, topics }];
}
