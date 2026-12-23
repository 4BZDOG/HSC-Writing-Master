import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import PromptDisplay from '../../components/PromptDisplay';
import { Prompt, PromptVerb } from '../../types';

/**
 * The question stem in the writing card. A one-line or plain stem is one heading.
 * A structured stem (a list, code or a table after its first line) keeps its first
 * line as the heading (the ask) and draws the rest beneath it as body text, so it
 * does not read as one block at heading weight.
 */

vi.mock('../../services/geminiService', () => ({
  explainOutcomeInContext: vi.fn(),
}));

const FONT_SIZE = 18;

const makePrompt = (question: string, overrides: Partial<Prompt> = {}): Prompt =>
  ({
    id: 'q-stem',
    question,
    verb: 'WRITE' as PromptVerb,
    totalMarks: 4,
    keywords: [],
    sampleAnswers: [],
    linkedOutcomes: [],
    scenario: 'A software house is deciding how to adopt a new framework.',
    ...overrides,
  }) as unknown as Prompt;

const propsFor = (prompt: Prompt, extra: Record<string, unknown> = {}) => ({
  prompt,
  isEnriching: false,
  enrichError: null,
  onVerbClick: vi.fn(),
  onGenerateScenario: vi.fn(),
  onUpdatePrompt: vi.fn(),
  isGeneratingScenario: false,
  generateScenarioError: null,
  courseOutcomes: [],
  onOutcomeClick: vi.fn(),
  userRole: 'teacher' as const,
  onDismissEnrichError: vi.fn(),
  onRunQualityCheck: vi.fn(),
  onSuggestOutcomes: vi.fn(),
  isSuggestingOutcomes: false,
  fontSize: FONT_SIZE,
  onFontSizeChange: vi.fn(),
  ...extra,
});

const SE_STEM = [
  'Write the Python program that does the following.',
  'Inputs',
  '– the ten (10) letter alphabet string',
  '– the correct sum of offsets.',
  'Displays "SUCCESS" if the sum is correct.',
  'For example:',
  '"FBCDEAGHIJ", "3"',
  'would print "FAILED".',
].join('\n');

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(cleanup);

/**
 * The question's own heading. The "Writing Prompt" card title is a level-two
 * heading too, so a bare `level: 2` query finds two: the card's title sits above
 * the stem in the outline, the stem is the heading under it.
 */
const stemHeading = () =>
  screen
    .getAllByRole('heading', { level: 2 })
    .find((h) => h.textContent !== 'Writing Prompt') as HTMLElement;
const stemHeadings = () =>
  screen.getAllByRole('heading', { level: 2 }).filter((h) => h.textContent !== 'Writing Prompt');

describe('the question stem', () => {
  it('draws a one-line stem as a single heading with all of its text', () => {
    const question = 'Assess the impact of emerging technologies on software development.';
    render(<PromptDisplay {...propsFor(makePrompt(question))} />);

    const heading = stemHeading();
    expect(heading.textContent).toBe(question);
    expect(heading.style.fontSize).toBe(`${FONT_SIZE * 1.2}px`);
    expect(heading.className).toContain('font-medium');
    // No body is drawn beneath a one-line stem.
    expect(heading.nextElementSibling?.textContent ?? '').not.toContain(question);
  });

  it('draws only the first line of a multi-line stem in the heading', () => {
    render(<PromptDisplay {...propsFor(makePrompt(SE_STEM))} />);

    const heading = stemHeading();
    expect(heading.textContent).toBe('Write the Python program that does the following.');
    expect(heading.textContent).not.toContain('SUCCESS');
  });

  it('draws the rest of a multi-line stem as body text in a sibling element after the heading', () => {
    render(<PromptDisplay {...propsFor(makePrompt(SE_STEM))} />);

    const heading = stemHeading();
    const body = heading.nextElementSibling as HTMLElement | null;
    expect(body).not.toBeNull();
    expect(body!.tagName).toBe('DIV');
    expect(body!.textContent).toContain('the ten (10) letter alphabet string');
    expect(body!.textContent).toContain('"FBCDEAGHIJ", "3"');
    expect(body!.textContent).toContain('would print "FAILED".');
    // The body is not part of the heading.
    expect(heading.textContent).not.toContain('ten (10) letter');
  });

  it('draws the body at body size and weight, not heading size', () => {
    render(<PromptDisplay {...propsFor(makePrompt(SE_STEM))} />);

    const heading = stemHeading();
    const body = heading.nextElementSibling as HTMLElement;
    expect(body.style.fontSize).toBe(`${FONT_SIZE}px`);
    expect(body.className).toContain('font-normal');
    expect(body.className).toContain('font-serif');
    expect(body.className).toContain('leading-relaxed');
    expect(body.className).not.toContain('font-medium');
    expect(body.className).toContain('mt-3');
  });

  it('keeps the heading as the only level-two heading in a multi-line stem', () => {
    render(<PromptDisplay {...propsFor(makePrompt(SE_STEM))} />);
    expect(stemHeadings()).toHaveLength(1);
  });

  it('keeps a stem that opens with a code fence whole, in the heading role', () => {
    const question = ['```python', 'import random', '```', 'Write the program that uses it.'].join(
      '\n'
    );
    render(<PromptDisplay {...propsFor(makePrompt(question))} />);

    const heading = stemHeading();
    expect(heading.textContent).toContain('import random');
    expect(heading.textContent).toContain('Write the program that uses it.');
  });

  it('keeps a plain stem of two lines whole in the heading, so its instruction is not demoted', () => {
    const question = 'A cell in WasteUnits is empty.\nDescribe an error that could occur.';
    render(<PromptDisplay {...propsFor(makePrompt(question))} />);

    const heading = stemHeading();
    expect(heading.textContent).toContain('A cell in WasteUnits is empty.');
    expect(heading.textContent).toContain('Describe an error that could occur.');
    expect(heading.style.fontSize).toBe(`${FONT_SIZE * 1.2}px`);
  });

  it('keeps the verb clickable in the body of a multi-line stem', () => {
    const onVerbClick = vi.fn();
    const question = 'Assess the question below.\n- Write the program. Then WRITE a summary.';
    render(
      <PromptDisplay
        {...propsFor(makePrompt(question, { verb: 'WRITE' as PromptVerb }), { onVerbClick })}
      />
    );

    const body = stemHeading().nextElementSibling as HTMLElement;
    const verbInBody = Array.from(body.querySelectorAll('button, [role="button"], span, a')).find(
      (el) => el.textContent === 'WRITE' || el.textContent === 'Write'
    ) as HTMLElement | undefined;
    expect(verbInBody).toBeTruthy();
    fireEvent.click(verbInBody!);
    expect(onVerbClick).toHaveBeenCalled();
  });
});
