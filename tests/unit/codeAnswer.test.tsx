import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import Editor from '../../components/Editor';
import { PromptVerb, type SampleAnswer } from '../../types';
import { codeNewline, expectsCodeAnswer, promptInvolvesCode } from '../../utils/codeAnswer';

/**
 * Code mode on the writing card. Software Engineering asks students to write
 * Python, pseudocode and SQL, and the prose surface (a serif that swallows
 * indentation, Tab writing two spaces, a tablet capitalising `print`) is the
 * wrong one for it. A question whose full-mark answer is code starts in code
 * mode; any question that shows code offers the switch.
 */

vi.mock('../../services/entitlements', () => ({
  isFeatureLocked: () => false,
  requestUpgrade: vi.fn(),
}));

afterEach(cleanup);

const sample = (mark: number, answer: string): SampleAnswer => ({
  id: `s${mark}`,
  band: 6,
  mark,
  answer,
  source: 'AI',
});

describe('which questions are answered in code', () => {
  const codeAnswer = sample(4, 'def total(xs):\n```python\nreturn sum(xs)\n```');

  it('starts in code mode when the full-mark answer is code', () => {
    const prompt = {
      question: 'Construct a function.',
      sampleAnswers: [sample(1, 'x'), codeAnswer],
    };
    expect(expectsCodeAnswer(prompt)).toBe(true);
    expect(promptInvolvesCode(prompt)).toBe(true);
  });

  it('offers the switch, but starts in prose, when only the scenario shows code', () => {
    const prompt = {
      question: 'Explain why the program prints 30.',
      scenario: 'Hypothetical: a program.\n```python\nprint(30)\n```',
      sampleAnswers: [sample(3, 'The loop adds the last mark only.')],
    };
    expect(promptInvolvesCode(prompt)).toBe(true);
    expect(expectsCodeAnswer(prompt)).toBe(false);
  });

  it('leaves a prose question alone', () => {
    const prompt = {
      question: 'Explain encapsulation.',
      sampleAnswers: [sample(3, 'It hides data.')],
    };
    expect(promptInvolvesCode(prompt)).toBe(false);
    expect(expectsCodeAnswer(prompt)).toBe(false);
  });

  it('reads the highest-mark sample, not the first, as the full-mark answer', () => {
    const prompt = { question: 'Q', sampleAnswers: [codeAnswer, sample(5, 'All prose.')] };
    expect(expectsCodeAnswer(prompt)).toBe(false);
  });
});

describe('Enter in code mode', () => {
  it.each([
    ['keeps the indent', 'def f():\n    x = 1', '\n    '],
    ['steps in after a Python block opener', 'for item in items:', '\n    '],
    ['steps in after a nested opener', '    if x > 0:', '\n        '],
    ['steps in after a pseudocode opener', 'BEGIN', '\n    '],
    ['steps in after IF … THEN', '    IF mark > 50 THEN', '\n        '],
    ['starts flush after a flush line', 'print(total)', '\n'],
  ])('%s', (_, before, expected) => {
    expect(codeNewline(before)).toBe(expected);
  });
});

describe('the writing card in code mode', () => {
  const surface = () => document.querySelector('textarea') as HTMLTextAreaElement;

  it('indents four spaces on Tab and still lets Shift+Tab leave', () => {
    const onChange = vi.fn();
    render(<Editor value="" onChange={onChange} verb={'CONSTRUCT' as PromptVerb} codeMode />);

    expect(fireEvent.keyDown(surface(), { key: 'Tab' })).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith('    ');
    onChange.mockClear();
    expect(fireEvent.keyDown(surface(), { key: 'Tab', shiftKey: true })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('carries the indent onto the next line on Enter', () => {
    const onChange = vi.fn();
    const text = 'for item in items:';
    render(<Editor value={text} onChange={onChange} verb={'CONSTRUCT' as PromptVerb} codeMode />);
    surface().setSelectionRange(text.length, text.length);

    expect(fireEvent.keyDown(surface(), { key: 'Enter' })).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith('for item in items:\n    ');
  });

  it('sets the answer in monospace with autocorrect off, and says so', () => {
    render(<Editor value="" onChange={vi.fn()} codeMode />);

    expect(surface().className).toContain('font-mono');
    expect(surface().className).not.toContain('font-serif');
    expect(surface().getAttribute('autocorrect')).toBe('off');
    expect(surface().getAttribute('autocapitalize')).toBe('off');
    expect(screen.getByRole('textbox', { name: 'Your response (code)' })).toBe(surface());
  });

  it('leaves prose answers as they were', () => {
    const onChange = vi.fn();
    render(<Editor value="" onChange={onChange} />);

    expect(surface().className).toContain('font-serif');
    fireEvent.keyDown(surface(), { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled(); // the browser writes the newline
    expect(screen.queryByRole('button', { name: /code mode/i })).toBeNull();
  });

  it('shows a pressed switch only when the question involves code', () => {
    const onCodeModeChange = vi.fn();
    render(<Editor value="" onChange={vi.fn()} codeMode onCodeModeChange={onCodeModeChange} />);

    const toggle = screen.getByRole('button', { name: 'Code mode on' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(toggle);
    expect(onCodeModeChange).toHaveBeenCalledWith(false);
  });
});
