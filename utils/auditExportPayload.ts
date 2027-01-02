import type { Course, DotPoint, Prompt, SubTopic, Topic } from '../types';
import { isOwnSample } from './sampleAuthorship';

// A review file may go to an external model. Keep curriculum content separate
// from drafts, saved student responses, private flag reports and sync state.
export const reviewQuestion = (prompt: Prompt): Prompt => {
  const {
    userDraft,
    draftElapsedSeconds,
    sharedAt,
    sharedUpdatedAt,
    pendingSampleAnswersId,
    contentFlag,
    sampleAnswers,
    ...question
  } = prompt;
  if (!sampleAnswers) return question;
  return {
    ...question,
    sampleAnswers: sampleAnswers
      .filter(
        (sample) =>
          !isOwnSample(sample) &&
          sample.source !== 'USER' &&
          !sample.withheld &&
          !sample.derivedFromStudent
      )
      .map(({ contentFlag, sharedUpdatedAt, ...sample }) => sample),
  };
};

/**
 * Package one course in the importer's Course[] format. Studio checkboxes
 * cascade, so a checked parent never implies that all children are still
 * checked. Keep paths to included children and genuinely empty checked rows.
 * No questions matches the audit tree. No practice questions also covers
 * points where an admin can see only past papers. Never include the paper
 * text itself when exporting those gaps.
 */
export const buildAuditExportPayload = (
  course: Course,
  scope: 'noQuestions' | 'noPracticeQuestions' | ReadonlySet<string>
): Course[] => {
  const selected = typeof scope === 'string' ? null : scope;
  const topics: Topic[] = [];
  for (const topic of course.topics ?? []) {
    const subTopics: SubTopic[] = [];
    for (const subTopic of topic.subTopics ?? []) {
      const dotPoints: DotPoint[] = [];
      for (const dot of subTopic.dotPoints ?? []) {
        const questions = dot.prompts ?? [];
        if (
          questions.length === 0 ||
          (scope === 'noPracticeQuestions' && questions.every((p) => p.isPastHSC))
        ) {
          if (!selected || selected.has(dot.id)) dotPoints.push({ ...dot, prompts: [] });
        } else if (selected) {
          const prompts = questions.filter((p) => selected.has(p.id)).map(reviewQuestion);
          if (prompts.length) dotPoints.push({ ...dot, prompts });
        }
      }
      if (dotPoints.length || (!subTopic.dotPoints?.length && selected?.has(subTopic.id))) {
        subTopics.push({ ...subTopic, dotPoints });
      }
    }
    if (subTopics.length || (!topic.subTopics?.length && selected?.has(topic.id))) {
      topics.push({ ...topic, subTopics });
    }
  }
  if (!topics.length && (course.topics?.length || !selected?.has(course.id))) return [];

  // Preserve the outcome codes an author can link, without carrying along
  // unrelated course attachments, publication state or a full-course stamp.
  return [{ id: course.id, name: course.name, outcomes: course.outcomes ?? [], topics }];
};

// Capture versions only for the rows that actually made it into the file.
// Keep them separate from editable curriculum and sample data.
export function auditQuestionBaseline(source: Course, exported: Course): Record<string, string> {
  const questions = (course: Course) =>
    course.topics.flatMap((topic) =>
      topic.subTopics.flatMap((subTopic) => subTopic.dotPoints.flatMap((point) => point.prompts))
    );
  const included = new Set(
    questions(exported).flatMap((prompt) => [
      prompt.id,
      ...(prompt.sampleAnswers ?? []).map((sample) => sample.id),
    ])
  );
  return Object.fromEntries(
    questions(source).flatMap((prompt) =>
      [prompt, ...(prompt.sampleAnswers ?? [])].flatMap(({ id, sharedUpdatedAt }) =>
        sharedUpdatedAt && included.has(id) ? [[id, sharedUpdatedAt]] : []
      )
    )
  );
}
