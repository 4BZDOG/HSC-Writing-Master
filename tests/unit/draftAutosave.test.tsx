import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { useState } from 'react';
import { flushSync } from 'react-dom';
import { render, cleanup, act } from '@testing-library/react';
import Workspace from '../../components/Workspace';
import { Course, Prompt, PromptVerb, StatePath } from '../../types';

/**
 * A draft must survive the ways a session actually ends.
 *
 * It used to be written only when the writing surface lost focus, or on
 * Evaluate. A student who typed for twenty minutes and closed the tab, whose
 * browser crashed, or who was signed out by the school's idle timeout, lost
 * the lot — and the writing surface is where this app asks for a page of prose.
 * It now saves when typing stops, and again on the way out.
 */

vi.mock('../../services/geminiService', () => ({
  explainOutcomeInContext: vi.fn(),
  generateRubricForPrompt: vi.fn(),
}));
// Partial: only the gates this test needs are forced open, and the rest of the
// module keeps working. An exhaustive mock has to be updated every time
// entitlements grows an export, which is a test that breaks for no reason.
vi.mock('../../services/entitlements', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/entitlements')>()),
  isFeatureLocked: () => false,
  isQuestionTierLocked: () => false,
  isSampleAnswerLocked: () => false,
  isFeedbackLocked: () => false,
  freeEvalsRemaining: () => Infinity,
  requestUpgrade: vi.fn(),
}));
vi.mock('../../services/curriculumService', () => ({ isCurriculumRemote: () => false }));

afterEach(cleanup);

// jsdom has no layout, so the breadcrumb's scroll-into-view and the cards'
// ResizeObservers need stand-ins.
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

const prompt = (over: Partial<Prompt> = {}): Prompt =>
  ({
    id: 'p1',
    question: 'Describe the key steps involved in DNA replication.',
    verb: 'DESCRIBE' as PromptVerb,
    totalMarks: 4,
    keywords: [],
    sampleAnswers: [],
    ...over,
  }) as unknown as Prompt;

// The syllabus path is built once in App now and handed down; the workspace
// no longer derives its own.
const crumbs = [
  { label: 'Biology' },
  { label: 'Genetics' },
  { label: 'DNA and polypeptide synthesis' },
  { label: 'Model the process of DNA replication' },
];

const statePath: StatePath = {
  courseId: 'c1',
  topicId: 't1',
  subTopicId: 's1',
  dotPointId: 'd1',
  promptId: 'p1',
} as unknown as StatePath;

/**
 * Renders the workspace the way the app does: the stored draft is loaded into
 * the writing surface first, and the student types from there. That order
 * matters — the autosave only claims an answer once what is on screen is
 * demonstrably the selected question's own text.
 */
const setup = (opts: {
  answer: string;
  current?: Prompt;
  debounced?: string;
  draftSaved?: boolean;
}) => {
  const saved: string[] = [];
  /** What each save wrote for the clock, alongside the words. */
  const savedElapsed: (number | undefined)[] = [];
  const updateCourses = vi.fn((recipe: (draft: unknown) => void) => {
    // The real handler runs an immer recipe over the course tree; the draft is
    // whatever `findAndUpdateItem` reaches, so a minimal tree is enough.
    const tree = [
      {
        id: 'c1',
        topics: [
          {
            id: 't1',
            subTopics: [
              { id: 's1', dotPoints: [{ id: 'd1', prompts: [opts.current ?? prompt()] }] },
            ],
          },
        ],
      },
    ] as unknown as Course[];
    recipe(tree);
    const p = (tree as never as typeof tree)[0].topics[0].subTopics[0].dotPoints[0].prompts[0];
    saved.push((p as Prompt).userDraft ?? '');
    savedElapsed.push((p as Prompt).draftElapsedSeconds);
  });

  // The way out goes through persistNow (starts the write now). It applies the same recipe, so the
  // tree read below is the one a real save would write.
  const persistNow = vi.fn((recipe?: (draft: unknown) => void) => {
    if (recipe) updateCourses(recipe);
  });
  // The way out also stashes the words synchronously (utils/pendingDraft.ts).
  const stashPendingDraft = vi.fn();

  const current = opts.current ?? prompt();
  // Stable across rerenders, exactly like the useState setter App passes down:
  // a fresh function each render would re-run the draft-loading effect and
  // wipe what the student had typed.
  const setUserAnswer = vi.fn();
  const props = (answer: string) => ({
    courses: [] as Course[],
    statePath,
    currentSelection: { currentPrompt: current },
    userAnswer: answer,
    debouncedUserAnswer: answer,
    draftSaved: opts.draftSaved,
  });

  const view = render(
    <Workspace
      {...props(current.userDraft ?? '')}
      courses={[]}
      statePath={statePath}
      currentSelection={{ currentPrompt: current }}
      userAnswer={current.userDraft ?? ''}
      debouncedUserAnswer={current.userDraft ?? ''}
      setUserAnswer={setUserAnswer}
      evaluationResult={null}
      isEvaluating={false}
      evaluationError={null}
      isEnriching={false}
      enrichError={null}
      isImproving={false}
      improveAnswerError={null}
      evaluatedAnswer=""
      handleEvaluate={vi.fn()}
      geminiHandlers={{} as never}
      modalHandlers={{} as never}
      syllabusHandlers={{ updateCourses, persistNow, stashPendingDraft } as never}
      userRole="user"
      isFocusMode={false}
      onToggleFocusMode={vi.fn()}
      writingMode="coach"
      onWritingModeChange={vi.fn()}
      showBreadcrumb={false}
      crumbs={crumbs}
    />
  );

  // …and now the student types.
  const type = (answer: string) =>
    view.rerender(
      <Workspace
        {...props(answer)}
        evaluationResult={null}
        isEvaluating={false}
        evaluationError={null}
        isEnriching={false}
        enrichError={null}
        isImproving={false}
        improveAnswerError={null}
        evaluatedAnswer=""
        setUserAnswer={setUserAnswer}
        handleEvaluate={vi.fn()}
        geminiHandlers={{} as never}
        modalHandlers={{} as never}
        syllabusHandlers={{ updateCourses, persistNow, stashPendingDraft } as never}
        userRole="user"
        isFocusMode={false}
        onToggleFocusMode={vi.fn()}
        writingMode="coach"
        onWritingModeChange={vi.fn()}
        showBreadcrumb={false}
        crumbs={crumbs}
      />
    );

  if (opts.answer !== (current.userDraft ?? '')) type(opts.answer);

  return { saved, savedElapsed, updateCourses, persistNow, stashPendingDraft, view, type };
};

describe('the draft saves itself', () => {
  it('writes what has been typed once typing settles', () => {
    const { saved } = setup({ answer: 'Helicase unwinds the double helix.' });

    expect(saved).toContain('Helicase unwinds the double helix.');
  });

  it('does not write when nothing has changed', () => {
    const { updateCourses } = setup({
      answer: 'Already saved.',
      current: prompt({ userDraft: 'Already saved.' }),
    });

    expect(updateCourses).not.toHaveBeenCalled();
  });

  // The tab closing is the case the old blur-only save could not cover.
  it('writes again on the way out, with whatever was typed since', () => {
    const { saved, updateCourses, persistNow, stashPendingDraft } = setup({
      answer: 'A sentence in progress',
    });
    updateCourses.mockClear();
    persistNow.mockClear();

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(stashPendingDraft).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'A sentence in progress' })
    );
    expect(persistNow).toHaveBeenCalled();
    expect(updateCourses).toHaveBeenCalled();
    expect(saved[saved.length - 1]).toBe('A sentence in progress');
  });

  it('writes when the app is backgrounded — how a phone session ends', () => {
    const { updateCourses, stashPendingDraft } = setup({ answer: 'Half an answer' });
    updateCourses.mockClear();

    act(() => {
      Object.defineProperty(document, 'visibilityState', {
        value: 'hidden',
        configurable: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(updateCourses).toHaveBeenCalled();
    expect(stashPendingDraft).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Half an answer' })
    );

    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });
  });

  it('flushes the device write even when the course state already has the text', () => {
    const answer = 'In memory, but the device save may still be queued.';
    const { persistNow, stashPendingDraft } = setup({
      answer,
      current: prompt({ userDraft: answer }),
      draftSaved: false,
    });
    persistNow.mockClear();

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(stashPendingDraft).toHaveBeenCalledWith(expect.objectContaining({ text: answer }));
    expect(persistNow).toHaveBeenCalledWith();
  });

  it('writes on unmount, so navigating away costs nothing', () => {
    const { updateCourses, view } = setup({ answer: 'Mid-sentence' });
    updateCourses.mockClear();

    view.unmount();

    expect(updateCourses).toHaveBeenCalled();
  });

  /**
   * Switching questions replaces the answer in an effect, so for a moment the
   * new question is selected while the previous question's words are still in
   * state. Whatever happens in that window, those words must never be written
   * onto the new question.
   */
  it('never writes one question’s answer onto another', () => {
    const writes: { promptId: string; draft: string }[] = [];
    const updateCourses = vi.fn((recipe: (draft: unknown) => void) => {
      const tree = [
        {
          id: 'c1',
          topics: [
            {
              id: 't1',
              subTopics: [
                {
                  id: 's1',
                  dotPoints: [{ id: 'd1', prompts: [prompt({ id: 'p1' }), prompt({ id: 'p2' })] }],
                },
              ],
            },
          ],
        },
      ] as unknown as Course[];
      recipe(tree);
      for (const p of (tree as never as typeof tree)[0].topics[0].subTopics[0].dotPoints[0]
        .prompts as unknown as Prompt[]) {
        if (p.userDraft) writes.push({ promptId: p.id, draft: p.userDraft });
      }
    });

    const setUserAnswer = vi.fn();
    const render1 = (promptId: string, answer: string) => (
      <Workspace
        courses={[]}
        statePath={{ ...statePath, promptId } as StatePath}
        currentSelection={{ currentPrompt: prompt({ id: promptId }) }}
        userAnswer={answer}
        debouncedUserAnswer={answer}
        setUserAnswer={setUserAnswer}
        evaluationResult={null}
        isEvaluating={false}
        evaluationError={null}
        isEnriching={false}
        enrichError={null}
        isImproving={false}
        improveAnswerError={null}
        evaluatedAnswer=""
        handleEvaluate={vi.fn()}
        geminiHandlers={{} as never}
        modalHandlers={{} as never}
        syllabusHandlers={
          {
            updateCourses,
            persistNow: (recipe: (draft: unknown) => void) => updateCourses(recipe),
            stashPendingDraft: vi.fn(),
          } as never
        }
        userRole="user"
        isFocusMode={false}
        onToggleFocusMode={vi.fn()}
        writingMode="coach"
        onWritingModeChange={vi.fn()}
        showBreadcrumb={false}
        crumbs={crumbs}
      />
    );

    // Load p1, type into it, then switch to p2 before the answer catches up.
    const view = render(render1('p1', ''));
    view.rerender(render1('p1', 'An answer about DNA'));
    view.rerender(render1('p2', 'An answer about DNA'));

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    view.unmount();

    // p1 may be written as often as it likes — that is its own answer.
    expect(writes.some((w) => w.promptId === 'p1')).toBe(true);
    // p2 must never receive it.
    expect(writes.filter((w) => w.promptId === 'p2')).toHaveLength(0);
  });

  /**
   * The new question's own text has to be in the box before a keystroke can be. It used to
   * arrive one task after the switch. A key pressed in between replaced it, the box never
   * matched the stored draft, and nothing written in that question was ever saved.
   */
  it('saves words typed the instant a question opens', () => {
    const prompts: Record<string, Prompt> = {
      p1: prompt({ id: 'p1', userDraft: 'An answer about DNA' }),
      p2: prompt({ id: 'p2' }),
    };
    const writes: string[] = [];
    const syllabusHandlers = {
      updateCourses: (recipe: (draft: unknown) => void) => {
        const tree = [
          {
            id: 'c1',
            topics: [
              {
                id: 't1',
                subTopics: [
                  { id: 's1', dotPoints: [{ id: 'd1', prompts: [{ ...prompts.p1 }, prompt()] }] },
                ],
              },
            ],
          },
        ];
        tree[0].topics[0].subTopics[0].dotPoints[0].prompts[1].id = 'p2';
        recipe(tree);
        writes.push(tree[0].topics[0].subTopics[0].dotPoints[0].prompts[1].userDraft ?? '');
      },
      persistNow: vi.fn(),
      stashPendingDraft: vi.fn(),
    } as never;

    let open: (promptId: string) => void = () => {};
    let type: (answer: string) => void = () => {};
    let onScreen = '';
    const App = () => {
      const [promptId, setPromptId] = useState('p1');
      const [answer, setAnswer] = useState('');
      open = setPromptId;
      type = setAnswer;
      onScreen = answer;
      return (
        <Workspace
          courses={[]}
          statePath={{ ...statePath, promptId } as StatePath}
          currentSelection={{ currentPrompt: prompts[promptId] }}
          userAnswer={answer}
          debouncedUserAnswer={answer}
          setUserAnswer={setAnswer}
          evaluationResult={null}
          isEvaluating={false}
          evaluationError={null}
          isEnriching={false}
          enrichError={null}
          isImproving={false}
          improveAnswerError={null}
          evaluatedAnswer=""
          handleEvaluate={vi.fn()}
          geminiHandlers={{} as never}
          modalHandlers={{} as never}
          syllabusHandlers={syllabusHandlers}
          userRole="user"
          isFocusMode={false}
          onToggleFocusMode={vi.fn()}
          writingMode="coach"
          onWritingModeChange={vi.fn()}
          showBreadcrumb={false}
          crumbs={crumbs}
        />
      );
    };
    render(<App />);
    expect(onScreen).toBe('An answer about DNA');

    // Outside `act`, which would run every queued render before the "keystroke" and close the
    // gap that this is about. `flushSync` is what React does for a click.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      flushSync(() => open('p2'));
      expect(onScreen, 'the new question opens with its own text').toBe('');
      flushSync(() => type('A new answer'));
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = true;
    }
    act(() => {});

    expect(writes).toContain('A new answer');
  });

  /**
   * Blur is the other route onto the same write. The autosave checks which question
   * the words belong to; the blur save did not, so a blur in the render gap after a
   * question switch filed the previous question's answer under the new question.
   */
  it('never writes one question’s answer onto another on blur', () => {
    const writes: { promptId: string; draft: string }[] = [];
    const updateCourses = vi.fn((recipe: (draft: unknown) => void) => {
      const tree = [
        {
          id: 'c1',
          topics: [
            {
              id: 't1',
              subTopics: [
                {
                  id: 's1',
                  dotPoints: [{ id: 'd1', prompts: [prompt({ id: 'p1' }), prompt({ id: 'p2' })] }],
                },
              ],
            },
          ],
        },
      ] as unknown as Course[];
      recipe(tree);
      for (const p of (tree as never as typeof tree)[0].topics[0].subTopics[0].dotPoints[0]
        .prompts as unknown as Prompt[]) {
        if (p.userDraft) writes.push({ promptId: p.id, draft: p.userDraft });
      }
    });

    const render1 = (promptId: string, answer: string) => (
      <Workspace
        courses={[]}
        statePath={{ ...statePath, promptId } as StatePath}
        currentSelection={{ currentPrompt: prompt({ id: promptId }) }}
        userAnswer={answer}
        debouncedUserAnswer={answer}
        setUserAnswer={vi.fn()}
        evaluationResult={null}
        isEvaluating={false}
        evaluationError={null}
        isEnriching={false}
        enrichError={null}
        isImproving={false}
        improveAnswerError={null}
        evaluatedAnswer=""
        handleEvaluate={vi.fn()}
        geminiHandlers={{} as never}
        modalHandlers={{} as never}
        syllabusHandlers={
          {
            updateCourses,
            persistNow: (recipe: (draft: unknown) => void) => updateCourses(recipe),
            stashPendingDraft: vi.fn(),
          } as never
        }
        userRole="user"
        isFocusMode={false}
        onToggleFocusMode={vi.fn()}
        writingMode="coach"
        onWritingModeChange={vi.fn()}
        showBreadcrumb={false}
        crumbs={crumbs}
      />
    );

    // Load p1, type into it, then switch to p2 without the answer catching up.
    const view = render(render1('p1', ''));
    view.rerender(render1('p1', 'An answer about DNA'));
    view.rerender(render1('p2', 'An answer about DNA'));

    // The student leaves the writing surface now, after the switch.
    act(() => {
      document
        .querySelector('textarea')
        ?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    view.unmount();

    expect(writes.filter((w) => w.promptId === 'p2')).toHaveLength(0);
  });
});

/**
 * The clock rides with the words.
 *
 * Time spent on a question is saved on the Prompt beside `userDraft`, by this
 * same machinery and under the same ownership guard — because writing six
 * minutes onto the wrong question is exactly the mistake `answerBelongsTo`
 * exists to prevent, in a second currency.
 */
describe('the clock saves itself with the draft', () => {
  it('does not lose the stored time when the student types', () => {
    const { savedElapsed } = setup({
      current: prompt({ userDraft: 'A first go.', draftElapsedSeconds: 300 }),
      answer: 'A first go, continued.',
    });

    expect(savedElapsed.length).toBeGreaterThan(0);
    // The flush that saves the new words must carry the old clock with them.
    // Writing the fresh component's own starting value here would hand a
    // student back five minutes they had already spent.
    expect(savedElapsed.at(-1)).toBeGreaterThanOrEqual(300);
  });

  // A flush can fire from `pagehide` after the clock has been reset for a
  // different question. A saved total that went DOWN reads as time a student
  // never got back.
  it('never writes a smaller total than the one already stored', () => {
    const { savedElapsed } = setup({
      current: prompt({ userDraft: '', draftElapsedSeconds: 600 }),
      answer: 'Starting fresh on a question I have already spent ten minutes on.',
    });

    for (const written of savedElapsed) {
      expect(written ?? 0).toBeGreaterThanOrEqual(600);
    }
  });

  // The guard that matters. Until what is on screen is demonstrably this
  // question's own text, nothing is written — the clock included.
  it('writes nothing at all before the answer belongs to the question', () => {
    const { savedElapsed } = setup({
      current: prompt({ userDraft: 'Stored words.', draftElapsedSeconds: 120 }),
      answer: 'Stored words.',
    });

    expect(savedElapsed).toEqual([]);
  });
});
