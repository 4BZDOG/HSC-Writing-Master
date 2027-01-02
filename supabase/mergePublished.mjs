import { z } from 'zod';

// Only the public curriculum fields projected by backupPublications.sql may
// enter Git. Reject an unexpected projection without logging its contents.
const text = z.string().nonempty();
const strings = z.array(z.string());
const band = z.number().int().min(1).max(6);
const published = { id: text, adminPublished: z.literal(true) };
const branch = (fields, key, child) =>
  z.discriminatedUnion('adminPublished', [
    z.strictObject({ ...published, ...fields, [key]: z.array(child) }),
    z.strictObject({
      id: text,
      adminPublished: z.literal(false),
      [key]: z.array(child).nonempty(),
    }),
  ]);

const answer = z.strictObject({
  ...published,
  answer: text,
  source: z.literal('AI'),
  mark: z.number().int().nonnegative(),
  band,
  feedback: z.string().optional(),
  quickTip: z.string().optional(),
  prescribedText: z.string().optional(),
});

const prompt = branch(
  {
    question: text,
    verb: text.optional(),
    totalMarks: z.number().int().positive(),
    scenario: z.string().optional(),
    markingCriteria: z.string().optional(),
    linkedOutcomes: strings,
    relatedTopics: strings,
    prerequisiteKnowledge: strings,
    markerNotes: strings,
    commonStudentErrors: strings,
    keywords: strings,
    // Storage paths, signed links and externally hosted images are not portable.
    scenarioImage: z
      .strictObject({
        id: text,
        src: z
          .string()
          .regex(/^courseData\/images\/(?:[\w-]+\/)*[\w.-]+\.(?:png|jpe?g|webp|gif)$/i),
        alt: z.string().optional(),
        updatedAt: z.number().int().nonnegative(),
      })
      .optional(),
  },
  'sampleAnswers',
  answer
);
const point = branch({ description: text, focusAreas: strings.optional() }, 'prompts', prompt);
const sub = branch({ name: text }, 'dotPoints', point);
const topic = branch(
  {
    name: text,
    year: z.enum(['year11', 'year12']),
    performanceBandDescriptors: z.array(
      z.strictObject({
        band,
        label: z.string(),
        shortLabel: z.string(),
        description: z.string(),
      })
    ),
  },
  'subTopics',
  sub
);
const patchSchema = z.strictObject({ id: text, topics: z.array(topic) });

const children = ['topics', 'subTopics', 'dotPoints', 'prompts', 'sampleAnswers'];

/** The app indexes all tree levels by ID in one shared map. */
export function assertUniqueCourseIds(courses) {
  const seen = new Set();
  function visit(row, depth) {
    if (typeof row.id !== 'string' || !row.id.trim() || seen.has(row.id)) {
      throw new Error('Missing or duplicate curriculum ID');
    }
    seen.add(row.id);
    if (depth < children.length) {
      for (const child of row[children[depth]] ?? []) visit(child, depth + 1);
    }
  }
  for (const course of courses) visit(course, 0);
}

/**
 * Merge by stable ID within the existing parent. Keep Git order and metadata,
 * append new children in snapshot order, and never infer a deletion from an
 * omitted row. A misplaced ID would create a duplicate, rejected below.
 */
export function mergePublished(course, patch) {
  const parsed = patchSchema.safeParse(patch);
  if (!parsed.success) {
    throw new Error('Invalid publication snapshot. Check private fields and unsupported images.');
  }
  if (course.id !== parsed.data.id || course.status === 'draft') {
    throw new Error('Wrong course or unpublished destination');
  }
  assertUniqueCourseIds([parsed.data]);
  const result = structuredClone(course);
  function merge(parent, incoming, depth) {
    const key = children[depth];
    const next = children[depth + 1];
    const rows = (parent[key] ??= []);
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const { adminPublished, ...fields } of incoming) {
      const nested = fields[next];
      if (next) delete fields[next];
      let row = byId.get(fields.id);
      if (!row) {
        if (!adminPublished) throw new Error('Missing unpublished ancestor in Git');
        row = { id: fields.id };
        rows.push(row);
      }
      if (key === 'prompts' && row.isPastHSC) throw new Error('Cannot change a past paper');
      if (key === 'sampleAnswers') {
        if (
          (row.source != null && row.source !== 'AI') ||
          row.derivedFromStudent ||
          row.withheld ||
          row.savedAt != null
        ) {
          throw new Error('Cannot change private or official sample answers');
        }
        if (fields.mark > parent.totalMarks) throw new Error('Sample mark exceeds question marks');
      }
      if (adminPublished) {
        if (key === 'topics' && fields.year === 'year12' && row.year == null) delete fields.year;
        if (key === 'prompts') {
          if (!fields.verb && !row.verb) throw new Error('New question needs a verb');
          if (fields.scenarioImage && fields.scenarioImage.id !== fields.id) {
            throw new Error('Image belongs to another question');
          }
        }
        Object.assign(row, fields);
      }
      if (next) merge(row, nested, depth + 1);
    }
  }
  merge(result, parsed.data.topics, 0);
  assertUniqueCourseIds([result]);
  return result;
}
