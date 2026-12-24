/**
 * The curriculum's revision, and what a saved copy of it may skip (schema.sql §38).
 *
 * The server moves one revision number whenever a curriculum table changes. A
 * browser that saved the curriculum at that revision, under the same data
 * version, can use its copy without downloading the curriculum again. Only the
 * deferred-sample load does this: that copy holds no sample answers the revision
 * does not track, and the answers a reader opens are cleared before it is used.
 */
import type { Course } from '../types';
import { getSupabase } from './supabaseClient';

/**
 * The revision the server reports now, or null when it cannot say: no database,
 * a database without §38, or a failed call. A null means the curriculum loads in
 * full, as it did before the revision existed.
 */
export const fetchCurriculumRevision = async (): Promise<number | null> => {
  try {
    const client = await getSupabase();
    if (!client) return null;
    const { data, error } = await client.rpc('curriculum_revision');
    if (error) return null;
    const rev = Number(data);
    return Number.isSafeInteger(rev) && rev > 0 ? rev : null;
  } catch {
    return null;
  }
};

/**
 * What a saved copy is compared against: the revision it was built at, and the
 * data version the app assembled it under. A new data version (utils/storageUtils
 * DATA_VERSION) forces a full load, so a new field is never read from an old copy.
 */
export const savedCopyKey = (revision: number, dataVersion: string): string =>
  `${revision}|${dataVersion}`;

const holdsOpenedSamples = (course: Course): boolean =>
  course.topics.some((topic) =>
    topic.subTopics.some((sub) =>
      sub.dotPoints.some((dot) =>
        dot.prompts.some(
          (prompt) =>
            prompt.sampleAnswers?.length !== 0 || prompt.pendingSampleAnswersId !== prompt.id
        )
      )
    )
  );

const clearSamples = (course: Course): Course => ({
  ...course,
  topics: course.topics.map((topic) => ({
    ...topic,
    subTopics: topic.subTopics.map((sub) => ({
      ...sub,
      dotPoints: sub.dotPoints.map((dot) => ({
        ...dot,
        prompts: dot.prompts.map((prompt) => ({
          ...prompt,
          sampleAnswers: [],
          pendingSampleAnswersId: prompt.id,
        })),
      })),
    })),
  })),
});

/**
 * The curriculum as a deferred-sample load builds it: no sample answers, each
 * question waiting to fetch them when it is opened. Drafts and everything else
 * are kept as they are.
 *
 * A course already in that state, which is every course the student did not open,
 * is the same object it was, so the next save can tell that it has not changed
 * (utils/courseChanges.ts).
 */
export const withDeferredSamples = (courses: Course[]): Course[] =>
  courses.map((course) => (holdsOpenedSamples(course) ? clearSamples(course) : course));
