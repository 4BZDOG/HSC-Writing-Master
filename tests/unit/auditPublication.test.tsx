import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useImmer } from 'use-immer';
import ContentAuditModal from '../../components/admin/ContentAuditModal';
import type { Course, Prompt } from '../../types';
import * as publishing from '../../services/adminPublishService';
import { isCurriculumRemote } from '../../services/curriculumService';
import { moreItem, uploadStudioFile } from './support/auditStudio';

vi.mock('../../services/curriculumService', async (original) => ({
  ...(await original<object>()),
  isCurriculumRemote: vi.fn(() => true),
}));
vi.mock('../../services/adminPublishService', () => ({
  previewPublication: vi.fn(),
  publishCourse: vi.fn(),
  publicationHistory: vi.fn(),
  rollbackPublication: vi.fn(),
  prepareRollbackRefresh: vi.fn(),
}));

const old: Prompt = {
  id: 'p',
  question: 'Explain the role of demand.',
  verb: 'EXPLAIN',
  totalMarks: 4,
  userDraft: 'Private draft',
};
const existing: Course = {
  id: 'c',
  name: 'Economics',
  outcomes: [],
  topics: [
    {
      id: 't',
      name: 'Markets',
      subTopics: [
        {
          id: 's',
          name: 'Households',
          dotPoints: [
            {
              id: 'd',
              description: 'Demand',
              prompts: [old, { ...old, id: 'other', question: 'Explain supply.' }],
            },
          ],
        },
      ],
    },
  ],
};
const prompts = (course: Course) => course.topics[0].subTopics[0].dotPoints[0].prompts;
const edits = structuredClone(existing);
prompts(edits).splice(
  0,
  2,
  { ...old, question: 'Explain demand.' },
  { ...old, id: 'brand-new', question: 'Explain changes in price.' }
);
const changes: publishing.PublicationPreview['changes'] = [
  { id: 'p', kind: 'prompt', action: 'update', label: 'Explain demand.' },
  { id: 'brand-new', kind: 'prompt', action: 'insert', label: 'Explain changes in price.' },
];
const batch = { batchId: 'batch123', createdAt: '2026-01-01T00:00:00Z', count: 2, changes };
const outbox = 'hsc.contentAudit.syncOutbox.v1';

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});

function openStudio() {
  const toast = vi.fn();
  let live = existing;
  function Studio() {
    const [courses, updateCourses] = useImmer([existing]);
    live = courses[0];
    return (
      <ContentAuditModal
        isOpen
        onClose={vi.fn()}
        courses={courses}
        updateCourses={updateCourses}
        showToast={toast}
      />
    );
  }
  render(<Studio />);
  fireEvent.click(screen.getByLabelText('Select Economics'));
  return { current: () => live, toast };
}

async function chooseFile(
  studioRevision?: number,
  studioQuestionBaseline?: Record<string, string>
) {
  fireEvent.click(moreItem('Import JSON…'));
  const file = new File(
    [JSON.stringify([{ ...edits, studioRevision, studioQuestionBaseline }])],
    'edited.json',
    {
      type: 'application/json',
    }
  );
  await uploadStudioFile(file, 'Merge 1 topic');
}

it('publishes only on explicit confirmation, keeps IDs and removes just the published items from sync', async () => {
  localStorage.setItem(
    outbox,
    JSON.stringify(
      ['p', 'other'].map((promptAppId) => ({ promptAppId, dotPointAppId: 'd', label: promptAppId }))
    )
  );
  vi.mocked(publishing.previewPublication).mockResolvedValue({ changes, token: 'token' });
  vi.mocked(publishing.publishCourse).mockResolvedValue({ batchId: 'batch123', verified: true });
  const { current, toast } = openStudio();
  await chooseFile();
  fireEvent.click(screen.getByRole('button', { name: 'Preview shared changes' }));
  expect(await screen.findByText('1 new · 1 updated')).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Additions' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Edits to existing items' })).toBeTruthy();
  expect(current()).toEqual(existing);
  expect(publishing.publishCourse).not.toHaveBeenCalled();
  const [id, topics] = vi.mocked(publishing.previewPublication).mock.calls[0];
  expect(id).toBe('c');
  expect(JSON.stringify(topics)).not.toContain('Private draft');
  fireEvent.click(screen.getByRole('button', { name: 'Publish to everyone' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/published and verified/i), 'success')
  );
  expect(publishing.publishCourse).toHaveBeenCalledWith('c', topics, 'token');
  expect(prompts(current())).toMatchObject([
    { id: 'p', userDraft: 'Private draft', question: 'Explain demand.' },
    { id: 'other' },
    { id: 'brand-new' },
  ]);
  expect(JSON.parse(localStorage.getItem(outbox)!)).toMatchObject([{ promptAppId: 'other' }]);
});

it('leaves the local course and pending work alone after a stale preview', async () => {
  vi.mocked(publishing.previewPublication).mockResolvedValue({ changes, token: 'stale' });
  vi.mocked(publishing.publishCourse).mockRejectedValue(new Error('Preview out of date.'));
  const { current } = openStudio();
  await chooseFile();
  fireEvent.click(screen.getByRole('button', { name: 'Preview shared changes' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Publish to everyone' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/out of date/);
  expect(screen.queryByRole('button', { name: 'Publish to everyone' })).toBeNull();
  expect(current()).toEqual(existing);
});

it('offers local import only when the shared library is unavailable', async () => {
  vi.mocked(isCurriculumRemote).mockReturnValue(false);
  openStudio();
  await chooseFile();
  expect(screen.queryByRole('button', { name: 'Preview shared changes' })).toBeNull();
  expect(publishing.previewPublication).not.toHaveBeenCalled();
});

it.each([true, false])(
  'can roll back in a fresh Studio session with local refresh %s',
  async (success) => {
    vi.mocked(publishing.publicationHistory).mockResolvedValue([batch]);
    vi.mocked(publishing.rollbackPublication).mockResolvedValue(undefined);
    if (success)
      vi.mocked(publishing.prepareRollbackRefresh).mockResolvedValue((draft) => {
        prompts(draft[0])[0].question = 'Restored question';
      });
    else vi.mocked(publishing.prepareRollbackRefresh).mockRejectedValue(new Error('Offline'));
    const { current, toast } = openStudio();
    fireEvent.click(moreItem('Publishing history'));
    const review = await screen.findByRole('button', { name: 'Review rollback' });
    expect(
      screen.getByRole('link', { name: /back up publications/i }).getAttribute('href')
    ).toMatch(/backup-publications.yml$/);
    fireEvent.click(review);
    expect(publishing.publicationHistory).toHaveBeenCalledWith('c');
    expect(publishing.rollbackPublication).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rollback' }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.any(String), success ? 'success' : 'warning')
    );
    expect(publishing.rollbackPublication).toHaveBeenCalledWith('c', batch.batchId);
    expect(publishing.prepareRollbackRefresh).toHaveBeenCalledWith('c', changes);
    expect(prompts(current())[0].question).toBe(success ? 'Restored question' : old.question);
  }
);

it.each(['prompt', 'dotPoint'] as const)(
  'protects private drafts and unlisted descendants on a %s rollback',
  async (kind) => {
    vi.mocked(publishing.publicationHistory).mockResolvedValue([
      {
        ...batch,
        changes: [
          { id: kind === 'prompt' ? 'p' : 'd', kind, action: 'insert', label: 'Added row' },
        ],
      },
    ]);
    openStudio();
    fireEvent.click(moreItem('Publishing history'));
    fireEvent.click(await screen.findByRole('button', { name: 'Review rollback' }));
    expect(screen.getByRole('alert').textContent).toMatch(/local work/);
    const confirm = screen.getByRole('button', { name: 'Confirm rollback' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(publishing.rollbackPublication).not.toHaveBeenCalled();
  }
);

it('requires removing past papers from mixed files before previewing a shared publication', async () => {
  openStudio();
  fireEvent.click(moreItem('Import JSON…'));
  const mixed = structuredClone(edits);
  prompts(mixed)[0].isPastHSC = true;
  const file = new File([JSON.stringify([mixed])], 'mixed.json', { type: 'application/json' });
  const button = (await uploadStudioFile(file, 'Preview shared changes')) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toMatch(/past HSC questions/);
  expect(publishing.previewPublication).not.toHaveBeenCalled();
});

it('shows original and proposed fields and requires review if the library revision changed', async () => {
  vi.mocked(publishing.previewPublication).mockResolvedValue({
    revision: 12,
    token: 'token',
    changes: [
      {
        ...changes[0],
        fields: [{ field: 'question', before: 'Explain supply.', after: 'Explain demand.' }],
      },
    ],
  });
  openStudio();
  await chooseFile(11);
  fireEvent.click(screen.getByRole('button', { name: 'Preview shared changes' }));
  const publish = (await screen.findByRole('button', {
    name: 'Publish to everyone',
  })) as HTMLButtonElement;
  expect(publish.disabled).toBe(true);
  expect(screen.getByText(/shared library has changed/i)).toBeTruthy();
  fireEvent.click(screen.getByText('View changed fields'));
  expect(screen.getByText('supply.').tagName).toBe('MARK');
  expect(screen.getByText('demand.').tagName).toBe('MARK');
  fireEvent.click(screen.getByRole('checkbox', { name: /reviewed the current values/i }));
  expect(publish.disabled).toBe(false);
});

it.each([true, false])(
  'only requires baseline review if an included question changed (%s)',
  async (changed) => {
    const token = 'question-baseline';
    const version = '2026-01-02T12:00:00.123456Z';
    const baseline = { p: '2026-01-01T12:00:00.123456Z' };
    vi.mocked(publishing.previewPublication).mockResolvedValue({
      revision: 12,
      token,
      changes,
      baselineConflicts: changed
        ? [{ kind: 'prompt', id: 'p', label: 'Explain demand.', reason: 'changed' }]
        : [],
    });
    vi.mocked(publishing.publishCourse).mockResolvedValue({
      batchId: 'batch123',
      verified: true,
      rowVersions: { p: version, 'brand-new': version },
    });
    const { current } = openStudio();
    await chooseFile(11, baseline);
    fireEvent.click(screen.getByRole('button', { name: 'Preview shared changes' }));
    const publish = (await screen.findByRole('button', {
      name: 'Publish to everyone',
    })) as HTMLButtonElement;
    const [, topics] = vi.mocked(publishing.previewPublication).mock.calls[0];
    expect(publishing.previewPublication).toHaveBeenCalledWith('c', topics, baseline);
    expect(publish.disabled).toBe(changed);
    if (changed) {
      expect(screen.getByText(/original versions could not be verified/)).toBeTruthy();
      fireEvent.click(screen.getByRole('checkbox', { name: /reviewed the current values/i }));
    } else {
      expect(screen.queryByRole('checkbox', { name: /reviewed the current values/i })).toBeNull();
    }
    fireEvent.click(publish);
    await waitFor(() => expect(prompts(current())[0].sharedUpdatedAt).toBe(version));
    expect(prompts(current()).find((p) => p.id === 'brand-new')?.sharedUpdatedAt).toBe(version);
    expect(publishing.publishCourse).toHaveBeenCalledWith('c', topics, token, baseline);
  }
);
