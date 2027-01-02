import { z } from 'zod';
import type { Course, Topic } from '../types';
import type { QuestionBaseline } from '../utils/auditImportPayload';
import { reviewQuestion } from '../utils/auditExportPayload';
import { fetchRemoteCourses } from './curriculumService';
import { getSupabase } from './supabaseClient';

const changes = z.array(
  z.object({
    kind: z.enum(['topic', 'subTopic', 'dotPoint', 'prompt', 'sampleAnswer']),
    id: z.string().min(1),
    action: z.enum(['insert', 'update']),
    label: z.string(),
    fields: z.array(z.object({ field: z.string(), before: z.json(), after: z.json() })).optional(),
  })
);
const preview = z.object({
  token: z.string().min(1),
  changes,
  revision: z.number().int().optional(),
  baselineConflicts: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        kind: z.enum(['prompt', 'sampleAnswer']),
        reason: z.enum(['changed', 'unverified']),
      })
    )
    .optional(),
});
const receipt = z.object({
  batchId: z.string().min(1),
  verified: z.literal(true),
  rowVersions: z.record(z.string(), z.string()).optional(),
});
const history = z.object({
  batches: z.array(
    z.object({
      batchId: z.string().min(1),
      createdAt: z.string(),
      count: z.number().int(),
      changes,
    })
  ),
});
export type PublicationPreview = z.infer<typeof preview>;
export type PublicationBatch = z.infer<typeof history>['batches'][number];

// Never use a service-role key here. The RPC authenticates the current account
// and computes the plan inside the same transaction that applies it.
async function request<T>(
  action: 'preview' | 'publish' | 'history' | 'rollback',
  courseId: string,
  response: z.ZodType<T>,
  args: Record<string, unknown> = {}
): Promise<T> {
  const client = await getSupabase();
  if (!client) throw new Error('Publishing requires a connected Supabase library.');
  const { data, error } = await client.rpc('admin_publish_course', {
    p_action: action,
    p_course_id: courseId,
    ...args,
  });
  if (error) {
    if (error.code === 'PGRST202')
      throw new Error('Apply the latest Supabase schema to enable publishing.');
    throw new Error(error.message || 'The library could not complete this request.');
  }
  const result = response.safeParse(data);
  if (!result.success)
    throw new Error(
      'Could not verify the database response. Check publishing history before retrying.'
    );
  return result.data;
}

// Even when called outside the file preview, omit private responses, drafts,
// flags and sync state. The server separately checks every target and field.
const publicationTopics = (topics: Topic[], baseline?: QuestionBaseline) => {
  const version = (id: string) => (baseline && Object.hasOwn(baseline, id) ? baseline[id] : null);
  return topics.map((topic) => ({
    ...topic,
    subTopics: topic.subTopics.map((sub) => ({
      ...sub,
      dotPoints: sub.dotPoints.map((dot) => ({
        ...dot,
        prompts: dot.prompts.map((item) => {
          const prompt = reviewQuestion(item);
          if (!baseline) return prompt;
          return {
            ...prompt,
            studioBaseline: version(prompt.id),
            sampleAnswers: prompt.sampleAnswers?.map((sample) => ({
              ...sample,
              studioBaseline: version(sample.id),
            })),
          };
        }),
      })),
    })),
  }));
};

export const previewPublication = (
  courseId: string,
  topics: Topic[],
  baseline?: QuestionBaseline
) => request('preview', courseId, preview, { p_topics: publicationTopics(topics, baseline) });

export const publishCourse = (
  courseId: string,
  topics: Topic[],
  token: string,
  baseline?: QuestionBaseline
) =>
  request('publish', courseId, receipt, {
    p_topics: publicationTopics(topics, baseline),
    p_token: token,
  });

export const publicationHistory = async (courseId: string) =>
  (await request('history', courseId, history)).batches;

export async function rollbackPublication(courseId: string, batchId: string): Promise<void> {
  const result = await request('rollback', courseId, receipt, { p_batch_id: batchId });
  if (result.batchId !== batchId)
    throw new Error('Could not verify this rollback. Check publishing history.');
}

// Refresh only the affected IDs. Replacing the local course wholesale would
// discard unrelated work in progress, saved responses and private drafts.
export async function prepareRollbackRefresh(
  courseId: string,
  affected: PublicationPreview['changes']
): Promise<(draft: Course[]) => void> {
  const remote = (await fetchRemoteCourses()).find((course) => course.id === courseId);
  if (!remote) throw new Error('Could not reload the shared course.');
  const targets = new Map(affected.map((row) => [row.id, row]));
  // Require the read to agree with the committed rollback before mutating
  // the local cache. A missing page must never look like a deletion.
  const seen = new Set<string>();
  for (const topic of remote.topics) {
    seen.add(topic.id);
    for (const sub of topic.subTopics) {
      seen.add(sub.id);
      for (const point of sub.dotPoints) {
        seen.add(point.id);
        for (const prompt of point.prompts) {
          seen.add(prompt.id);
          for (const sample of prompt.sampleAnswers ?? []) seen.add(sample.id);
        }
      }
    }
  }
  if (affected.some((row) => seen.has(row.id) !== (row.action === 'update'))) {
    throw new Error('The refreshed course does not match the rollback.');
  }
  function restore<T extends { id: string }>(
    kind: PublicationPreview['changes'][number]['kind'],
    local: T[],
    fresh: T[],
    merge: (local: T, fresh: T, changed: boolean) => T
  ) {
    const byId = new Map(fresh.map((item) => [item.id, item]));
    for (let index = local.length - 1; index >= 0; index--) {
      const item = local[index];
      const next = byId.get(item.id);
      const change = targets.get(item.id);
      if (next) local[index] = merge(item, next, change?.kind === kind);
      else if (change?.kind === kind && change.action === 'insert') local.splice(index, 1);
    }
  }
  return (draft) => {
    const course = draft.find((item) => item.id === courseId);
    if (!course) return;
    restore('topic', course.topics, remote.topics, (topic, t, changed) => {
      restore('subTopic', topic.subTopics, t.subTopics, (sub, s, changed) => {
        restore('dotPoint', sub.dotPoints, s.dotPoints, (dot, d, changed) => {
          restore('prompt', dot.prompts, d.prompts, (prompt, p, changed) => {
            restore(
              'sampleAnswer',
              prompt.sampleAnswers ?? [],
              p.sampleAnswers ?? [],
              (sample, a, changed) =>
                changed ? { ...sample, ...a, prescribedText: a.prescribedText } : sample
            );
            return changed ? { ...prompt, ...p, sampleAnswers: prompt.sampleAnswers } : prompt;
          });
          return changed ? { ...d, focusAreas: d.focusAreas, prompts: dot.prompts } : dot;
        });
        return changed ? { ...s, dotPoints: sub.dotPoints } : sub;
      });
      return changed ? { ...t, subTopics: topic.subTopics } : topic;
    });
  };
}
