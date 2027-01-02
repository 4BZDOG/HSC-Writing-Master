import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useImmer } from 'use-immer';
import ContentAuditModal from '../../components/admin/ContentAuditModal';
import type { Course, Prompt } from '../../types';
import { moreItem, uploadStudioFile } from './support/auditStudio';

const question = (id: string, text: string): Prompt => ({
  id,
  question: text,
  totalMarks: 4,
  verb: 'EXPLAIN',
});

const selected: Prompt = {
  ...question('edit', 'Explain why rising interest rates may affect household spending.'),
  keywords: ['interest rates', 'spending'],
  userDraft: 'Private draft',
  sampleAnswers: [
    { id: 'model', band: 3, mark: 4, source: 'AI', answer: 'An unnecessarily long answer.' },
    { id: 'private', band: 2, mark: 2, source: 'USER', answer: 'Private response', savedAt: 100 },
  ],
};
const sibling = question('keep', 'Explain how inflation affects purchasing power.');
const untouched = { id: 'untouched', description: 'Economic growth', prompts: [] };
const course: Course = {
  id: 'economics',
  name: 'HSC Economics',
  outcomes: [],
  topics: [
    {
      id: 'first',
      name: 'Spending',
      subTopics: [
        {
          id: 'households',
          name: 'Households',
          dotPoints: [{ id: 'rates', description: 'Interest rates', prompts: [selected, sibling] }],
        },
      ],
    },
    {
      id: 'second',
      name: 'Employment',
      subTopics: [
        {
          id: 'markets',
          name: 'Markets',
          dotPoints: [{ id: 'gap', description: 'Labour demand', prompts: [] }, untouched],
        },
      ],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderStudio(original: Course) {
  let live = [original];
  function Studio() {
    const [courses, updateCourses] = useImmer([original]);
    live = courses;
    return (
      <ContentAuditModal
        isOpen
        onClose={vi.fn()}
        courses={courses}
        updateCourses={updateCourses}
        showToast={vi.fn()}
      />
    );
  }
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:audit');
  vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<Studio />);
  const read = (i: number) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(createObjectURL.mock.calls[i][0]);
    });
  return { read, current: () => live };
}

it('round-trips selected rows across topics, editing in place and filling a gap without losing siblings', async () => {
  const { read, current } = renderStudio(course);
  fireEvent.click(screen.getByRole('button', { name: /expand all/i }));
  fireEvent.click(screen.getByLabelText(`Select ${selected.question}`));
  fireEvent.click(screen.getByLabelText('Select Labour demand'));
  fireEvent.click(screen.getByRole('button', { name: 'Export Selected JSON' }));

  const json = await read(0);
  expect(json).not.toContain('Private');
  expect(JSON.parse(json)[0].studioExport).toMatchObject({
    scope: 'Checked rows and questions',
    dotPointsInFile: 2,
    questionsInFile: 1,
  });
  const payload: Course[] = JSON.parse(json);
  const [first, second] = payload[0].topics;
  const exported = first.subTopics[0].dotPoints[0].prompts;
  expect(exported.map((p) => p.id)).toEqual(['edit']);
  expect(second.subTopics[0].dotPoints.map((dp) => dp.id)).toEqual(['gap']);

  exported[0].question = 'Explain why spending falls.';
  exported[0].keywords = ['income'];
  exported[0].sampleAnswers![0].answer = 'Lower incomes cut spending.';
  const added = question('new', 'Explain why labour demand changes.');
  second.subTopics[0].dotPoints[0].prompts.push(added);

  fireEvent.click(moreItem('Import JSON…'));
  const file = new File([JSON.stringify(payload)], 'review.json', { type: 'application/json' });
  const confirm = await uploadStudioFile(file, /merge 2 topics/i);
  expect(current()).toEqual([course]);
  fireEvent.click(confirm);

  expect(current()[0].topics).toHaveLength(2);
  const prompts = current()[0].topics[0].subTopics[0].dotPoints[0].prompts;
  expect(prompts).toHaveLength(2);
  expect(prompts[0]).toMatchObject({
    id: 'edit',
    question: exported[0].question,
    keywords: ['income'],
    userDraft: selected.userDraft,
    sampleAnswers: [
      { id: 'model', answer: exported[0].sampleAnswers![0].answer },
      selected.sampleAnswers![1],
    ],
  });
  expect(prompts[1]).toEqual(sibling);
  const dots = current()[0].topics[1].subTopics[0].dotPoints;
  expect(dots).toHaveLength(2);
  expect(dots[0].prompts).toMatchObject([{ question: added.question }]);
  expect(dots[1]).toEqual(untouched);
});

it('exports distinct gap sets and imports practice without replacing hidden papers', async () => {
  const original = structuredClone(course);
  const paper = { ...question('paper', 'Hidden paper text'), isPastHSC: true };
  original.topics[1].subTopics[0].dotPoints[0].prompts.push(paper);
  const { read, current } = renderStudio(original);
  fireEvent.click(screen.getByLabelText('Select HSC Economics'));
  fireEvent.click(moreItem('Export No Questions JSON', 1));
  fireEvent.click(moreItem('Export No Practice JSON', 2));
  expect(await read(0)).not.toContain('Labour demand');
  const json = await read(1);
  expect(json).not.toContain('Hidden paper text');
  expect(JSON.parse(json)[0].studioExport).toMatchObject({
    scope: 'Course-wide gap list of empty and past-paper-only dot points',
    dotPointsInFile: 2,
    questionsInFile: 0,
  });
  const partial: Course[] = JSON.parse(json);
  const added = question('draft', 'Explain one influence on labour demand.');
  partial[0].topics[0].subTopics[0].dotPoints[0].prompts.push(added);
  fireEvent.click(moreItem('Import JSON…'));
  const file = new File([JSON.stringify(partial)], 'gaps.json', { type: 'application/json' });
  fireEvent.click(await uploadStudioFile(file, /merge 1 topic/i));
  expect(current()[0].topics[1].subTopics[0].dotPoints[0].prompts).toMatchObject([
    paper,
    { question: added.question },
  ]);
});

it('exports a checked partially completed dot point with its existing questions and a checked gap', async () => {
  const { read } = renderStudio(course);
  fireEvent.click(screen.getByRole('button', { name: /expand all/i }));
  fireEvent.click(screen.getByLabelText('Select Interest rates'));
  fireEvent.click(screen.getByLabelText('Select Labour demand'));
  const button = screen.getByRole('button', { name: 'Export Selected JSON' });
  expect(button.title).toMatch(/2 checked questions/);
  fireEvent.click(button);
  const [file] = JSON.parse(await read(0));
  const points = file.topics.flatMap((topic: Course['topics'][number]) =>
    topic.subTopics.flatMap((sub) => sub.dotPoints)
  );
  expect(
    points.map((point: { id: string; prompts: Prompt[] }) => [
      point.id,
      point.prompts.map((p) => p.id),
    ])
  ).toEqual([
    ['rates', ['edit', 'keep']],
    ['gap', []],
  ]);
});
