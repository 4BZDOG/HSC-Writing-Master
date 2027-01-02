import { afterEach, describe, expect, it, vi } from 'vitest';
import { produce } from 'immer';
import type { Course, Topic } from '../../types';
import {
  prepareRollbackRefresh,
  previewPublication,
  publicationHistory,
  publishCourse,
  rollbackPublication,
} from '../../services/adminPublishService';

const { rpc, load } = vi.hoisted(() => ({ rpc: vi.fn(), load: vi.fn() }));
vi.mock('../../services/supabaseClient', () => ({ getSupabase: async () => ({ rpc }) }));
vi.mock('../../services/curriculumService', () => ({ fetchRemoteCourses: load }));

const topics: Topic[] = [
  {
    id: 'topic',
    name: 'Topic',
    subTopics: [
      {
        id: 'sub',
        name: 'Sub-topic',
        dotPoints: [
          {
            id: 'dot',
            description: 'Dot',
            prompts: [
              {
                id: 'p',
                question: 'Explain the change.',
                verb: 'EXPLAIN',
                totalMarks: 3,
                userDraft: 'Private draft',
                sampleAnswers: [
                  { id: 'a', answer: 'Model', mark: 3, band: 4, source: 'AI' },
                  {
                    id: 'b',
                    answer: 'Private answer',
                    mark: 2,
                    band: 3,
                    source: 'USER',
                    savedAt: 12,
                  },
                ],
              },
              { id: 'new', question: 'New question', verb: 'EXPLAIN', totalMarks: 2 },
            ],
          },
        ],
      },
    ],
  },
];
const changes = [
  { kind: 'prompt', action: 'update', id: 'p', label: 'Edited' },
  { kind: 'sampleAnswer', action: 'update', id: 'a', label: 'Model' },
  { kind: 'prompt', action: 'insert', id: 'new', label: 'New question' },
] as const;
const batch = { batchId: 'b1', createdAt: '2026-01-01', count: 3, changes };
afterEach(() => vi.resetAllMocks());

describe('shared curriculum publication', () => {
  it('binds confirmation to the preview, preserving IDs and excluding private data', async () => {
    rpc
      .mockResolvedValueOnce({ data: { token: 'plan', changes } })
      .mockResolvedValueOnce({ data: { batchId: 'b1', verified: true } });
    const plan = await previewPublication('c', topics);
    expect(plan.changes).toEqual(changes);
    expect(await publishCourse('c', topics, plan.token)).toEqual({ batchId: 'b1', verified: true });
    const [[name, preview], [, confirm]] = rpc.mock.calls;
    expect(name).toBe('admin_publish_course');
    expect(preview).toMatchObject({ p_course_id: 'c', p_action: 'preview' });
    expect(confirm).toEqual({ ...preview, p_action: 'publish', p_token: 'plan' });
    expect(JSON.stringify(confirm)).not.toContain('Private');
    expect(confirm.p_topics[0].subTopics[0].dotPoints[0].prompts[0]).toMatchObject({
      id: 'p',
      sampleAnswers: [{ id: 'a' }],
    });
  });

  it('does not treat missing verification, stale tokens or mismatched rollback receipts as success', async () => {
    rpc
      .mockResolvedValueOnce({ data: { batchId: 'b1', verified: false } })
      .mockResolvedValueOnce({ error: { message: 'Stale preview' } })
      .mockResolvedValueOnce({ data: { batchId: 'b2', verified: true } });
    await expect(publishCourse('c', topics, 'plan')).rejects.toThrow(/verify/i);
    await expect(publishCourse('c', topics, 'plan')).rejects.toThrow(/stale/i);
    await expect(rollbackPublication('c', 'b1')).rejects.toThrow(/verify/i);
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it('uses server history after reload and only refreshes affected curriculum fields', async () => {
    rpc
      .mockResolvedValueOnce({ data: { batches: [batch] } })
      .mockResolvedValueOnce({ data: { batchId: 'b1', verified: true } });
    const [prior] = await publicationHistory('c');
    await rollbackPublication('c', prior.batchId);
    expect(rpc).toHaveBeenLastCalledWith('admin_publish_course', {
      p_action: 'rollback',
      p_course_id: 'c',
      p_batch_id: 'b1',
    });
    const local: Course[] = [{ id: 'c', name: 'Course', outcomes: [], topics }];
    const remote = structuredClone(local);
    const point = remote[0].topics[0].subTopics[0].dotPoints[0];
    point.description = 'Unrelated remote edit';
    point.prompts.pop();
    point.prompts[0].question = 'Original';
    delete point.prompts[0].userDraft;
    point.prompts[0].sampleAnswers!.pop();
    point.prompts[0].sampleAnswers![0].answer = 'Before';
    load.mockResolvedValueOnce(remote);
    const updated = produce(local, await prepareRollbackRefresh('c', prior.changes));
    const current = updated[0].topics[0].subTopics[0].dotPoints[0];
    expect(current.description).toBe('Dot');
    expect(current.prompts).toMatchObject([
      {
        id: 'p',
        question: 'Original',
        userDraft: 'Private draft',
        sampleAnswers: [{ answer: 'Before' }, { answer: 'Private answer' }],
      },
    ]);
    load.mockResolvedValueOnce(local);
    await expect(prepareRollbackRefresh('c', prior.changes)).rejects.toThrow(/does not match/);
  });
});
