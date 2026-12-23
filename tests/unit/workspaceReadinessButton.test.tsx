import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import WorkspaceRightPanel from '../../components/WorkspaceRightPanel';
import { Prompt, PromptVerb, StatePath, WritingMode } from '../../types';

/**
 * Step 4 of the live-readiness-hint plan: the Evaluate button's accent and the
 * ReadinessMeter that must always ride with it.
 *
 * The point of these tests is the honesty constraint, not the pixels: the
 * button may take palette colour only once there is real substance to mark, it
 * must never do so in Exam Mode (where nothing hints at scoring), and whenever
 * it is coloured the readiness label + percentage travel with it — here, via
 * the meter (role="progressbar") and the button's own accessible name.
 */

vi.mock('../../services/geminiService', () => ({
  explainOutcomeInContext: vi.fn(),
  generateRubricForPrompt: vi.fn(),
}));

vi.mock('../../services/entitlements', () => ({
  isFeatureLocked: () => false,
  requestUpgrade: vi.fn(),
  freeEvalsRemaining: () => Infinity,
  // useSyncExternalStore needs a real subscribe/unsubscribe pair.
  subscribeEvalCount: () => () => {},
}));

afterEach(cleanup);

const prompt = (over: Partial<Prompt> = {}): Prompt =>
  ({
    id: 'p1',
    question: 'Describe the key steps involved in DNA replication.',
    verb: 'DESCRIBE' as PromptVerb,
    totalMarks: 4,
    keywords: ['helicase'],
    sampleAnswers: [],
    ...over,
  }) as unknown as Prompt;

// A real, multi-sentence draft that clears the neutral (barely-started) floor:
// several sentences, a used keyword, enough length to score well above 12.
const SUBSTANTIAL_DRAFT =
  'DNA replication begins when helicase unwinds the double helix at the origin. ' +
  'Polymerase then reads each template strand and adds complementary nucleotides. ' +
  'The outcome is two identical daughter molecules, each carrying one original strand.';

// A draft that is ready to submit: full length for a 4-mark question (80+ words),
// the question's term used, several sentences and none of them a run-on.
const READY_DRAFT =
  'DNA replication begins when the enzyme helicase unwinds the double helix at an origin of replication, ' +
  'breaking the hydrogen bonds between complementary base pairs. ' +
  'Each separated strand then acts as a template for a new strand. ' +
  'DNA polymerase reads the template and adds free nucleotides that pair with the exposed bases, ' +
  'adenine with thymine and cytosine with guanine. ' +
  'On the lagging strand the new DNA is made in short fragments that ligase later joins. ' +
  'The result is two identical molecules, each holding one original strand and one new strand, ' +
  'which is why replication is called semi-conservative.';

const geminiHandlers = {
  improvement: null,
  showImprovementReview: false,
  improvementReviewLeadsToFeedback: false,
  resetEvaluation: vi.fn(),
  improveAnswer: vi.fn(),
  setShowImprovementReview: vi.fn(),
  handleFeedbackSubmit: vi.fn(),
} as unknown as React.ComponentProps<typeof WorkspaceRightPanel>['geminiHandlers'];

const syllabusHandlers = {
  handleSampleAnswerGenerated: vi.fn(),
} as unknown as React.ComponentProps<typeof WorkspaceRightPanel>['syllabusHandlers'];

const renderPanel = (over: Partial<React.ComponentProps<typeof WorkspaceRightPanel>> = {}) => {
  const answer = over.userAnswer ?? '';
  return render(
    <WorkspaceRightPanel
      isFocusMode={false}
      userAnswer={answer}
      setUserAnswer={vi.fn()}
      debouncedUserAnswer={over.debouncedUserAnswer ?? answer}
      currentPrompt={prompt()}
      isEvaluating={false}
      evaluationResult={null}
      evaluationError={null}
      onEvaluate={vi.fn()}
      onSaveDraft={vi.fn()}
      isImproving={false}
      improveAnswerError={null}
      evaluatedAnswer=""
      geminiHandlers={geminiHandlers}
      syllabusHandlers={syllabusHandlers}
      statePath={{} as StatePath}
      breadcrumbItems={[{ label: 'Biology' }]}
      handleRunQualityCheck={vi.fn()}
      onToggleFocusMode={vi.fn()}
      promptFontSize={18}
      writingMode={'coach' as WritingMode}
      onWritingModeChange={vi.fn()}
      {...over}
    />
  );
};

describe('the Evaluate button + readiness meter (step 4)', () => {
  it('takes a guest to sign in, while leaving the guest draft editable', () => {
    const onSignInForMarking = vi.fn();
    const onEvaluate = vi.fn();
    renderPanel({ userAnswer: SUBSTANTIAL_DRAFT, onSignInForMarking, onEvaluate });

    fireEvent.click(screen.getByRole('button', { name: 'Sign in for AI marking' }));
    expect(onSignInForMarking).toHaveBeenCalledTimes(1);
    expect(onEvaluate).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^evaluate/i })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Your response' })).toHaveProperty(
      'disabled',
      false
    );
  });
  it('mounts ONE readiness meter, in the footer, for a non-exam draft', () => {
    renderPanel({ userAnswer: SUBSTANTIAL_DRAFT });

    // There used to be two. The editor header carried its own "Draft readiness"
    // bar and percentage, fed by `progress={readiness.percent / 100}` — the same
    // number this meter shows, rendered a second time in the card's title
    // block, without the completeness word or the band hue that make it mean
    // anything. This assertion is the one that would have caught that, and the
    // reason the query below no longer needs a colon to disambiguate.
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);

    const meter = screen.getByRole('progressbar', { name: /draft readiness/i });
    // Colour never travels alone: the accessible name speaks the label and the
    // percentage the hue is standing for.
    expect(meter.getAttribute('aria-label')).toMatch(/draft readiness: .+, \d+%/i);
  });

  it('gives the button the honest readiness aria-label once there is substance', () => {
    renderPanel({ userAnswer: SUBSTANTIAL_DRAFT });
    // The button's accessible name speaks the same readiness the colour shows.
    const button = screen.getByRole('button', { name: /evaluate — draft readiness/i });
    expect(button.getAttribute('aria-label')).toMatch(/\d+%/);
  });

  it('keeps the button plainly labelled and neutral for an empty draft', () => {
    renderPanel({ userAnswer: '' });
    // No readiness in the accessible name — the empty box earns no palette hue.
    expect(screen.queryByRole('button', { name: /draft readiness/i })).toBeNull();
    // The plainly-labelled Evaluate button is still there (name is "Evaluate"
    // plus its ⌘↵ shortcut hint — never a readiness phrase).
    expect(screen.getByRole('button', { name: /evaluate/i })).toBeTruthy();
  });

  it('hides the meter and de-bands the button in Exam Mode', () => {
    renderPanel({ userAnswer: SUBSTANTIAL_DRAFT, writingMode: 'exam' as WritingMode });
    // Exam Mode must never hint at scoring: no meter, no readiness label.
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: /draft readiness/i })).toBeNull();
    expect(screen.getByRole('button', { name: /evaluate/i })).toBeTruthy();
  });

  it('colours a substantial but unfinished draft by the level it has reached, short of "Ready to submit"', () => {
    renderPanel({ userAnswer: SUBSTANTIAL_DRAFT });
    const button = screen.getByRole('button', { name: /evaluate — draft readiness/i });
    // Colour climbs with the draft: a draft that has reached a level shows that
    // level's calibrated colour, so the button is no longer the neutral indigo.
    expect(button.className).toContain('band-solid');
    expect(button.getAttribute('aria-label')).not.toMatch(/Ready to submit/);
  });

  it('paints a ready draft in the band fill, labelled in its own ink', () => {
    renderPanel({ userAnswer: READY_DRAFT });
    const button = screen.getByRole('button', { name: /evaluate — draft readiness/i });
    // `band-solid` carries the ink that clears AA on every band; white on the
    // band fill measured 3.1:1 in the dark theme, so the label must not set it.
    expect(button.className).toContain('band-solid');
    expect(button.className).not.toContain('text-white');
    expect(button.style.getPropertyValue('--band-rgb')).not.toBe('');
    // A 44px touch target on a phone, the height of the footer it sits in.
    expect(button.className).toContain('min-h-11');
  });

  it('gives an empty draft neither the band fill nor the indigo default', () => {
    // Disabled: it keeps its own muted surface, and carries no band colour.
    renderPanel({ userAnswer: '' });
    const button = screen.getByRole('button', { name: /evaluate/i });
    expect(button.className).not.toContain('band-solid');
    expect(button.className).not.toContain('from-indigo-700');
  });
});
