import type { Course, Prompt, SampleAnswer } from '../types';
import { mergedInto } from './mergedPrompts';

/**
 * A course copied from the shipped files carries `shippedHash`: a fingerprint of
 * its content as it was saved. Courses keep no edit history, so this is how the
 * app tells a copy the user has changed from one they have not. A stamped copy
 * that still hashes to its stamp is unedited, and a newer shipped version may
 * replace it. A stamped copy that no longer matches has been edited, and is kept.
 */

const hashText = (text: string): string => {
  // FNV-1a, 32-bit. Only ever compared with another hash of the same kind, so
  // a collision would need a deliberate edit that happens to land on the stamp.
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

/**
 * What a student keeps on a question: the words they have written and the time they
 * have spent writing them. The fields live inside the course object, because that is
 * where a question lives, but they are the student's working state and not an edit to
 * the course. A fingerprint that counted them made every course a student had started
 * writing in look edited, and an edited copy is kept as it is: that student would
 * never receive a newer shipped version of the course.
 */
export const PERSONAL_PROMPT_FIELDS = ['userDraft', 'draftElapsedSeconds'] as const;

/**
 * A sample answer saved from the student's own marking or improving (it carries
 * `savedAt`, which no shipped course does). It is their work, like a draft: it is
 * left out of the fingerprint and carried onto a newer copy of the course.
 */
const isPersonalSample = (sample: unknown): sample is SampleAnswer =>
  !!sample && typeof (sample as SampleAnswer).savedAt === 'number';

const leavePersonalFields = (key: string, value: unknown): unknown => {
  if ((PERSONAL_PROMPT_FIELDS as readonly string[]).includes(key)) return undefined;
  if (key === 'sampleAnswers' && Array.isArray(value) && value.some(isPersonalSample))
    return value.filter((sample) => !isPersonalSample(sample));
  return value;
};

/**
 * Fingerprint of a course's content, leaving out the stamp itself, the student's
 * working state and `subject`. A course with no such state hashes exactly as it
 * always did, so the stamps already stored stay valid.
 *
 * `subject` is the faculty the manifest files a course under, not its content. No
 * course file carries one: the import adds it after the stamp is taken. Counted,
 * it made every course imported through the first-run picker look edited from its
 * first save, so none of them ever received a newer shipped version, and each bump
 * offered "Your copy has changes" to students who had changed nothing. A refresh
 * keeps the copy's subject (`keepSubject`).
 */
export const hashCourse = (course: Course): string => {
  const content: Partial<Course> = { ...course };
  delete content.shippedHash;
  delete content.subject;
  return hashText(JSON.stringify(content, leavePersonalFields));
};

/**
 * Puts `from`'s personal working state onto the questions of `to`, matched by question
 * id: the draft fields above and the sample answers saved from the student's own
 * marking. `orphaned` is true when some of it had no question to go to, because the newer
 * course no longer has that question: the caller keeps the old copy as a backup then,
 * so that no words are lost. Neither course is changed.
 */
type PersonalWork = Pick<Prompt, (typeof PERSONAL_PROMPT_FIELDS)[number]> & {
  samples?: SampleAnswer[];
};

export const carryPersonalFields = (
  from: Course,
  to: Course
): { course: Course; orphaned: boolean } => {
  const held = new Map<string, PersonalWork>();
  for (const topic of from.topics ?? [])
    for (const subTopic of topic.subTopics ?? [])
      for (const dotPoint of subTopic.dotPoints ?? [])
        for (const prompt of dotPoint.prompts ?? []) {
          const mine: PersonalWork = {};
          // Driven by the list, so a field added to it is carried without a second edit.
          for (const field of PERSONAL_PROMPT_FIELDS) {
            if (prompt[field] !== undefined)
              (mine as Record<string, unknown>)[field] = prompt[field];
          }
          const samples = (prompt.sampleAnswers ?? []).filter(isPersonalSample);
          if (samples.length > 0) mine.samples = samples;
          if (Object.keys(mine).length > 0) held.set(prompt.id, mine);
        }
  if (held.size === 0) return { course: to, orphaned: false };

  // A question merged into another brings its work along when the newer course no
  // longer holds it. Its draft lands only where the merged question has none of its
  // own; one that cannot land stays held, so the backup copy keeps it.
  const kept = new Set<string>();
  for (const topic of to.topics ?? [])
    for (const subTopic of topic.subTopics ?? [])
      for (const dotPoint of subTopic.dotPoints ?? [])
        for (const prompt of dotPoint.prompts ?? []) kept.add(prompt.id);
  const claim = (id: string): PersonalWork | undefined => {
    const sources = [id, ...mergedInto(id).filter((old) => !kept.has(old))].filter((key) =>
      held.has(key)
    );
    if (sources.length === 0) return undefined;
    const out: PersonalWork = {};
    for (const key of sources) {
      const { samples, ...fields } = held.get(key)!;
      const clash = Object.keys(fields).some((field) => field in out);
      if (clash) {
        // Keep the samples, leave the clashing fields for the backup copy.
        if (samples) {
          out.samples = [...(out.samples ?? []), ...samples];
          held.set(key, fields);
        }
        continue;
      }
      Object.assign(out, fields);
      if (samples) out.samples = [...(out.samples ?? []), ...samples];
      held.delete(key);
    }
    return out;
  };

  const carried: Course = {
    ...to,
    topics: (to.topics ?? []).map((topic) => ({
      ...topic,
      subTopics: (topic.subTopics ?? []).map((subTopic) => ({
        ...subTopic,
        dotPoints: (subTopic.dotPoints ?? []).map((dotPoint) => ({
          ...dotPoint,
          prompts: (dotPoint.prompts ?? []).map((prompt) => {
            const mine = claim(prompt.id);
            if (!mine) return prompt;
            const { samples, ...fields } = mine;
            if (!samples) return { ...prompt, ...fields };
            // The student's samples go back beside the newer course's own, once each.
            const have = new Set((prompt.sampleAnswers ?? []).map((sample) => sample.id));
            return {
              ...prompt,
              ...fields,
              sampleAnswers: [
                ...(prompt.sampleAnswers ?? []),
                ...samples.filter((sample) => !have.has(sample.id)),
              ],
            };
          }),
        })),
      })),
    })),
  };
  return { course: carried, orphaned: held.size > 0 };
};

/** `next`, filed under the subject `copy` was filed under (a refresh must not drop it). */
export const keepSubject = (copy: Course, next: Course): Course =>
  copy.subject !== undefined ? { ...next, subject: copy.subject } : next;

/** A copy of a shipped course, stamped with the fingerprint of its content. */
export const stampShipped = (course: Course): Course => ({
  ...course,
  shippedHash: hashCourse(course),
});

/** True only for a stamped copy whose content is still exactly what was shipped. */
export const isUnedited = (course: Course): boolean =>
  course.shippedHash !== undefined && hashCourse(course) === course.shippedHash;
