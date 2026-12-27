import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React, { useState } from 'react';
import { act, render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import ContentAuditModal from '../../components/admin/ContentAuditModal';
import * as geminiService from '../../services/geminiService';
import type { Course, Prompt } from '../../types';
import { fixButton } from './support/auditStudio';

/**
 * Reading and mending one question without leaving the studio: open it, see what is wrong, ask
 * for a repair, and accept or turn down what comes back beside what it replaces.
 */
vi.mock('../../services/geminiService', async (importOriginal) => {
  const actual = await importOriginal<typeof geminiService>();
  return { ...actual, repairQuestion: vi.fn(), screenContentQuality: vi.fn() };
});

const GUIDE = [
  '4 marks: Explains two causes in detail, linking each to its effect.',
  '3 marks: Explains one cause in detail and describes another.',
  '2 marks: Describes one cause.',
  '1 mark: Identifies a cause.',
].join('\n');
const TERMS = ['aggregate demand', 'inflation', 'wages', 'interest rates', 'exports', 'investment'];

const TWO_TASKS = 'Define demand and explain how it falls.';

let seq = 0;
const question = (over: Partial<Prompt> = {}): Prompt =>
  ({
    // Kept wording is remembered for the page, so every test has questions of its own.
    id: `panel-${++seq}`,
    question: TWO_TASKS,
    verb: 'DEFINE',
    totalMarks: 4,
    markingCriteria: GUIDE,
    keywords: TERMS,
    linkedOutcomes: ['EC-1'],
    sampleAnswers: [
      {
        id: 's1',
        band: 2,
        mark: 4,
        answer: 'An answer that is long enough to count as a real sample.',
        source: 'AI',
      },
    ],
    ...over,
  }) as unknown as Prompt;

const library = (...prompts: Prompt[]): Course[] =>
  [
    {
      id: 'c1',
      name: 'Panel Course',
      outcomes: [{ code: 'EC-1', description: 'explains change' }],
      topics: [
        {
          id: 't1',
          name: 'Panel Topic',
          subTopics: [
            {
              id: 'st1',
              name: 'Panel SubTopic',
              dotPoints: [{ id: 'dp1', description: 'causes of a fall in demand', prompts }],
            },
          ],
        },
      ],
    },
  ] as unknown as Course[];

/** The studio over a library that really changes, as it does in the app. */
let live: Course[];
const showToast = vi.fn();
const Host: React.FC<{ start: Course[] }> = ({ start }) => {
  const [courses, setCourses] = useState(start);
  live = courses;
  return (
    <ContentAuditModal
      isOpen={true}
      onClose={vi.fn()}
      courses={courses}
      updateCourses={(change) =>
        setCourses((now) => {
          const draft = structuredClone(now);
          return (typeof change === 'function' ? change(draft) : change) || draft;
        })
      }
      showToast={showToast}
    />
  );
};
const first = (): Prompt => live[0].topics[0].subTopics[0].dotPoints[0].prompts![0];

const openStudio = (...prompts: Prompt[]) => {
  render(<Host start={library(...prompts)} />);
  fireEvent.click(screen.getByRole('button', { name: /expand all/i }));
};
const openQuestion = (text: string) => {
  fireEvent.click(within(screen.getByRole('tree')).getByText(text));
  return screen.getByRole('complementary', { name: 'Question' });
};
const press = (name: string | RegExp) =>
  fireEvent.click(
    within(screen.getByRole('complementary', { name: 'Question' })).getByRole('button', { name })
  );

beforeEach(() => {
  vi.mocked(geminiService.repairQuestion).mockResolvedValue({
    question: 'Explain why demand falls.',
    verb: 'EXPLAIN',
    reasons: ['It asked for two things.'],
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('Content Audit Studio — one question in the side panel', () => {
  it('says in words what is wrong with the question', () => {
    openStudio(question());
    const panel = openQuestion(TWO_TASKS);
    expect(within(panel).getByText('What Is Wrong')).toBeTruthy();
    expect(panel.textContent).toMatch(/goes on to ask the student to explain/);
  });

  it('returns focus to a visible ancestor when the question row is folded away', () => {
    openStudio(question());
    const panel = openQuestion(TWO_TASKS);
    fireEvent.click(screen.getByLabelText('Collapse Panel Course'));
    const close = within(panel).getByRole('button', { name: 'Close the question' });

    act(() => close.focus());
    fireEvent.click(close);
    expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: 'Panel Course' }));
  });

  it('shows a repair beside what it replaces, and changes nothing until it is accepted', async () => {
    openStudio(question());
    const panel = openQuestion(TWO_TASKS);
    press('Fix This Question');
    await within(panel).findByText('Suggested');

    expect(panel.textContent).toContain('DEFINE becomes EXPLAIN');
    expect(panel.textContent).toContain('It asked for two things.');
    expect(first().question).toBe(TWO_TASKS);

    press('Accept');
    await waitFor(() => expect(first().question).toBe('Explain why demand falls.'));
    expect(first().verb).toBe('EXPLAIN');
    // The verb sets how high a mark can reach, so its sample answer is banded again.
    expect(first().sampleAnswers![0].band).toBeGreaterThan(2);
    expect(within(panel).queryByText('Suggested')).toBeNull();
  });

  it('turns a repair down, and stops listing the wording that was kept', async () => {
    openStudio(question());
    const panel = openQuestion(TWO_TASKS);
    press('Fix This Question');
    await within(panel).findByText('Suggested');
    press('Keep Original');

    await waitFor(() => expect(within(panel).queryByText('Suggested')).toBeNull());
    expect(first().question).toBe(TWO_TASKS);
    expect(screen.queryByRole('button', { name: /^Question Wording/ })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Fix This Question' })).toBeNull();
  });

  it('lets the question be reworded by hand', async () => {
    openStudio(question({ qualityScore: 40, qualityNotes: 'Two tasks.' }));
    openQuestion(TWO_TASKS);
    press('Edit');
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: '  Define demand.  ' },
    });
    press('Save');
    await waitFor(() => expect(first().question).toBe('Define demand.'));
    // The score was for the old wording.
    expect(first().qualityScore).toBeUndefined();
  });

  it('shows why a check gave its score', async () => {
    vi.mocked(geminiService.screenContentQuality).mockResolvedValue({
      score: 55,
      notes: 'There is too little to say for 4 marks.',
    });
    openStudio(question({ question: 'Explain why demand falls.', verb: 'EXPLAIN' }));
    const panel = openQuestion('Explain why demand falls.');
    expect(within(panel).getByText('Nothing Wrong Found')).toBeTruthy();
    press('Check Quality');
    await within(panel).findByText('There is too little to say for 4 marks.');
    expect(within(panel).getByText('Standard 55 of 100')).toBeTruthy();
    // Now that a check has found something, there is something to fix.
    expect(within(panel).getByRole('button', { name: 'Fix This Question' })).toBeTruthy();
  });

  it('reports a failed repair in the panel and leaves the question alone', async () => {
    vi.mocked(geminiService.repairQuestion).mockRejectedValue(new Error('The AI is busy.'));
    openStudio(question());
    const panel = openQuestion(TWO_TASKS);
    press('Fix This Question');
    await within(panel).findByText('The AI is busy.');
    expect(first().question).toBe(TWO_TASKS);
  });

  it('offers no rewording, check or edit on a past HSC question', () => {
    openStudio(question({ isPastHSC: true }));
    const panel = openQuestion(TWO_TASKS);
    for (const name of ['Fix This Question', 'Check Quality', 'Edit'])
      expect(within(panel).queryByRole('button', { name })).toBeNull();
    expect(panel.textContent).toContain('NESA wrote this question');
  });

  it('opens from the keyboard with the focus in the panel, and gives it back on Escape', () => {
    openStudio(question());
    const row = screen.getByRole('treeitem', { name: new RegExp(TWO_TASKS) });
    act(() => row.focus());
    fireEvent.keyDown(row, { key: 'Enter' });
    const panel = screen.getByRole('complementary', { name: 'Question' });
    expect(document.activeElement).toBe(panel);

    // Enter on the same question again goes back to it, though it is open already.
    act(() => row.focus());
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(document.activeElement).toBe(panel);

    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Question' })).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('marks a reader’s report resolved', async () => {
    openStudio(
      question({
        question: 'Explain why demand falls.',
        verb: 'EXPLAIN',
        contentFlag: { status: 'open', reason: 'Unclear.' } as Prompt['contentFlag'],
      })
    );
    openQuestion('Explain why demand falls.');
    press('Mark Report Resolved');
    await waitFor(() => expect(first().contentFlag?.status).toBe('resolved'));
  });
});

describe('Content Audit Studio — a run over many questions', () => {
  it('gathers the suggestions for review, one after another, or all at once', async () => {
    openStudio(
      question(),
      question({ question: 'Outline demand, and assess its effect.', verb: 'OUTLINE' })
    );
    fireEvent.click(screen.getByLabelText('Select Panel Course'));
    fireEvent.click(fixButton());

    const review = await screen.findByRole(
      'button',
      { name: /review suggestions \(2\)/i },
      { timeout: 8000 }
    );
    // Nothing has been changed, and the closing notice says there is something to read.
    expect(first().question).toBe(TWO_TASKS);
    await waitFor(() =>
      expect(showToast.mock.calls.some(([m]) => /2 suggested changes to read/.test(m))).toBe(true)
    );

    fireEvent.click(review);
    const panel = screen.getByRole('complementary', { name: 'Question' });
    expect(panel.textContent).toContain('1 of 2');
    fireEvent.click(within(panel).getByRole('button', { name: 'Next suggestion' }));
    expect(panel.textContent).toContain('2 of 2');

    fireEvent.click(within(panel).getByRole('button', { name: 'Accept All (2)' }));
    // Many changes at once are confirmed first.
    const dialog = screen.getByRole('dialog', { name: 'Accept every suggestion?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept All' }));
    await waitFor(() => expect(first().question).toBe('Explain why demand falls.'));
    expect(screen.queryByRole('button', { name: /review suggestions/i })).toBeNull();
  }, 20000);

  it('leaves a way to close the log once the run is over', async () => {
    let finish = () => {};
    vi.mocked(geminiService.repairQuestion).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ question: 'Explain why demand falls.', reasons: [] });
        })
    );
    openStudio(question());
    fireEvent.click(screen.getByLabelText('Select Panel Course'));
    fireEvent.click(fixButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Show Log' }));
    expect(screen.getByRole('log')).toBeTruthy();

    await waitFor(() => expect(geminiService.repairQuestion).toHaveBeenCalled(), { timeout: 5000 });
    finish();
    await screen.findByRole('button', { name: /review suggestions/i }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Hide Log' }));
    expect(screen.queryByRole('log')).toBeNull();
  }, 15000);

  it('proposes a verb tag that disagrees with the question, with no AI', async () => {
    openStudio(question({ question: 'Explain why demand falls.', verb: 'CLARIFY' }));
    fireEvent.click(screen.getByLabelText('Select Panel Course'));
    expect(screen.getByText(/^Fix: 1 rewording: no AI needed$/)).toBeTruthy();
    fireEvent.click(fixButton());

    fireEvent.click(await screen.findByRole('button', { name: /review suggestions \(1\)/i }));
    expect(screen.getByRole('complementary', { name: 'Question' }).textContent).toContain(
      'CLARIFY becomes EXPLAIN'
    );
    expect(first().verb).toBe('CLARIFY');
    expect(geminiService.repairQuestion).not.toHaveBeenCalled();
  });

  it('asks before a run of more than 100 AI calls', async () => {
    render(<Host start={library(...Array.from({ length: 101 }, () => question()))} />);
    fireEvent.click(screen.getByLabelText('Select Panel Course'));
    fireEvent.click(fixButton());
    const dialog = screen.getByRole('dialog', { name: 'Start a long run?' });
    expect(dialog.textContent).toContain('This run writes 101 rewordings: about 101 AI calls.');
    expect(geminiService.repairQuestion).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(geminiService.repairQuestion).not.toHaveBeenCalled();
  });
});
