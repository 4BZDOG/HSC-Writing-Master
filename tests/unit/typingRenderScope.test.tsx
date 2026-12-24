import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, cleanup, act } from '@testing-library/react';
import type { Course, Prompt, PromptVerb, User } from '../../types';

/**
 * What a letter typed into the response is allowed to redraw.
 *
 * The draft lives in App, so App and Workspace render on every keystroke. The panels that do not
 * show the draft are memoised, which holds only while the callbacks they are given stay the same
 * from one letter to the next. One inline arrow undoes it without a visible fault: typing just
 * gets slower on a school laptop. These tests are the visible fault.
 */

type Seen = { renders: number; props: Record<string, any> };
const seen: Record<string, Seen> = {};
const record = (name: string, props: Record<string, any>) => {
  seen[name] = { renders: (seen[name]?.renders ?? 0) + 1, props };
  return null;
};

vi.mock('../../components/PromptDisplay', async () => {
  const { memo } = await import('react');
  return { default: memo((props: any) => record('question', props)) };
});
vi.mock('../../components/SampleAnswersAccordion', async () => {
  const { memo } = await import('react');
  return { default: memo((props: any) => record('samples', props)) };
});
vi.mock('../../components/MarkingCriteriaAccordion', () => ({
  default: (props: any) => record('guide', props),
}));
vi.mock('../../components/KeywordEditor', () => ({
  default: (props: any) => record('terms', props),
}));
vi.mock('../../components/WorkspaceRightPanel', () => ({
  default: (props: any) => {
    record('writing', props);
    return <>{props.referenceSlot}</>;
  },
}));

let plan: 'free' | 'plus' = 'free';
vi.mock('../../services/entitlements', () => ({
  isQuestionTierLocked: () => false,
  isFeatureLocked: () => plan === 'free',
  isSampleAnswerLocked: () => plan === 'free',
  describeAccess: () => ({ explanation: '', ctaLabel: '' }),
  planLabelForFeature: () => 'Band 6 Plus',
  requestUpgrade: vi.fn(),
}));
vi.mock('../../services/geminiService', () => ({}));

import Workspace from '../../components/Workspace';
import { MarkingGuidePanel } from '../../components/ReferenceMaterials';
import { ViewerContext } from '../../utils/viewerContext';

const question = (id: string): Prompt =>
  ({
    id,
    question: `Describe ${id}.`,
    verb: 'DESCRIBE' as PromptVerb,
    totalMarks: 4,
    keywords: ['helicase'],
    sampleAnswers: [],
    userDraft: '',
  }) as unknown as Prompt;

const library = (): Course[] =>
  [
    {
      id: 'c1',
      name: 'Biology',
      outcomes: [],
      topics: [
        {
          id: 't1',
          name: 'Heredity',
          subTopics: [
            {
              id: 's1',
              name: 'DNA',
              dotPoints: [
                { id: 'd1', description: 'replication', prompts: [question('q1'), question('q2')] },
              ],
            },
          ],
        },
      ],
    },
  ] as unknown as Course[];

type Props = React.ComponentProps<typeof Workspace>;
const pathTo = (promptId: string) => ({
  courseId: 'c1',
  topicId: 't1',
  subTopicId: 's1',
  dotPointId: 'd1',
  promptId,
});

let courses: Course[];
const steady = {
  setUserAnswer: vi.fn(),
  showToast: vi.fn(),
  onToggleFocusMode: vi.fn(),
  onWritingModeChange: vi.fn(),
  onRetrySampleAnswers: vi.fn(),
  crumbs: [{ label: 'Biology' }, { label: 'Heredity' }],
  geminiHandlers: {
    suggestOutcomesForPrompt: vi.fn(),
    recalibrateSamples: vi.fn(),
    setEnrichError: vi.fn(),
  },
  modalHandlers: { openModal: vi.fn(), showQualityCheck: vi.fn() },
  syllabusHandlers: {
    // Applies the recipe, so a test can see WHICH question was written to.
    updateCourses: (recipe: (draft: Course[]) => void) => recipe(courses),
    persistNow: vi.fn(),
    stashPendingDraft: vi.fn(),
    handleSampleAnswerGenerated: vi.fn(),
    handleDeleteSampleAnswer: vi.fn(),
    handleUpdateSampleAnswer: vi.fn(),
    handleContributeSampleAnswer: vi.fn(),
  },
};
const questionAt = (id: string) =>
  courses[0].topics[0].subTopics[0].dotPoints[0].prompts.find((p) => p.id === id)!;

const paths: Record<string, ReturnType<typeof pathTo>> = { q1: pathTo('q1'), q2: pathTo('q2') };
const props = (id: 'q1' | 'q2', userAnswer: string): Props => {
  const course = courses[0];
  const topic = course.topics[0];
  return {
    ...steady,
    courses,
    statePath: paths[id],
    currentSelection: {
      currentCourse: course,
      currentTopic: topic,
      currentSubTopic: topic.subTopics[0],
      currentDotPoint: topic.subTopics[0].dotPoints[0],
      currentPrompt: questionAt(id),
    },
    userAnswer,
    debouncedUserAnswer: '',
    evaluatedAnswer: userAnswer,
    // Built afresh on every render, as App's does: it closes over the draft.
    handleEvaluate: () => {},
    draftSaved: false,
    evaluationResult: null,
    isEvaluating: false,
    evaluationError: null,
    isEnriching: false,
    enrichError: null,
    isImproving: false,
    improveAnswerError: null,
    userRole: 'user',
    isFocusMode: false,
    writingMode: 'coach',
    showBreadcrumb: false,
  } as unknown as Props;
};

beforeEach(() => {
  for (const key of Object.keys(seen)) delete seen[key];
  courses = library();
  plan = 'free';
  window.innerWidth = 1440;
});
afterEach(cleanup);

describe('typing in the response', () => {
  it('does not redraw the question card, the marking guide or the sample answers', () => {
    const view = render(<Workspace {...props('q1', '')} />);
    // Settle the measurements and effects of the first draw before counting.
    view.rerender(<Workspace {...props('q1', 'D')} />);
    const before = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.renders]));
    expect(Object.keys(before).sort()).toEqual([
      'guide',
      'question',
      'samples',
      'terms',
      'writing',
    ]);

    for (const text of ['DN', 'DNA', 'DNA r']) view.rerender(<Workspace {...props('q1', text)} />);

    expect(seen.question.renders).toBe(before.question);
    expect(seen.guide.renders).toBe(before.guide);
    expect(seen.samples.renders).toBe(before.samples);
    // The writing card is where the letters are, so it does.
    expect(seen.writing.renders).toBe(before.writing + 3);
  });

  it('still hands the syllabus terms the words that were typed', () => {
    const view = render(<Workspace {...props('q1', '')} />);
    view.rerender(<Workspace {...props('q1', 'helicase')} />);
    expect(seen.terms.props.userAnswer).toBe('helicase');
  });
});

describe('a panel action that finishes after the student has moved on', () => {
  it('is filed under the question it was started on', () => {
    const view = render(<Workspace {...props('q1', '')} />);
    // What an AI tool holds while it waits for its answer.
    const started = {
      update: seen.question.props.onUpdatePrompt,
      guide: seen.guide.props.onSave,
      terms: seen.terms.props.onKeywordsChange,
    };
    view.rerender(<Workspace {...props('q2', '')} />);

    act(() => {
      started.update({ scenario: 'A lab at work.' });
      started.guide('4 marks: explains the steps');
      started.terms(['polymerase']);
    });

    expect(questionAt('q1')).toMatchObject({
      scenario: 'A lab at work.',
      markingCriteria: '4 marks: explains the steps',
      keywords: ['polymerase'],
    });
    expect(questionAt('q2').scenario).toBeUndefined();
    expect(questionAt('q2').markingCriteria).toBeUndefined();
    expect(questionAt('q2').keywords).toEqual(['helicase']);
  });
});

describe('a plan that changes while a memoised panel is on screen', () => {
  it('draws the panel again, although none of its props moved', () => {
    const guide = {
      prompt: question('q1'),
      userRole: 'user' as const,
      onMarkingCriteriaChange: vi.fn(),
    };
    const Page = ({ viewer }: { viewer: User }) => (
      <ViewerContext.Provider value={viewer}>
        <MarkingGuidePanel {...guide} />
      </ViewerContext.Provider>
    );
    const student = { username: 'sam', role: 'user' } as User;
    const view = render(<Page viewer={student} />);
    const before = seen.guide.renders;

    view.rerender(<Page viewer={student} />);
    expect(seen.guide.renders).toBe(before);

    view.rerender(<Page viewer={{ ...student, stripePlan: 'plus' } as User} />);
    expect(seen.guide.renders).toBe(before + 1);
  });

  it('is listened for by every memoised panel that reads a lock', () => {
    // The lock checks read storage, so a memoised panel that calls one has to subscribe.
    for (const file of ['PromptDisplay', 'SampleAnswersAccordion', 'ReferenceMaterials']) {
      const source = readFileSync(resolve(__dirname, `../../components/${file}.tsx`), 'utf8');
      expect(source, file).toContain('useViewer();');
    }
  });
});

describe('the panels App draws around the workspace', () => {
  const app = readFileSync(resolve(__dirname, '../../App.tsx'), 'utf8');
  const usage = (name: string) => {
    const start = app.indexOf(`<${name}\n`);
    expect(start, `${name} is drawn by App`).toBeGreaterThan(-1);
    return app.slice(start, app.indexOf('/>', start));
  };

  it.each(['AppHeader', 'SyllabusNavBar', 'PromptSelector'])(
    '%s is given no callback written inline',
    (name) => {
      expect(usage(name)).not.toMatch(/=>/);
    }
  );

  it('gives useGemini no callback written inline, which would rebuild every AI handler', () => {
    const start = app.indexOf('} = useGemini({');
    const call = app.slice(start, app.indexOf('\n  });', start));
    const inline = call.split('\n').filter((line) => /^ {4}\w+: \(.*=>/.test(line));
    expect(inline).toEqual([]);
  });
});
