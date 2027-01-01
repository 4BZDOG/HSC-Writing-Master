import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SampleAnswersAccordion from '../../components/SampleAnswersAccordion';
import SampleAnswerEditorModal from '../../components/SampleAnswerEditorModal';
import SampleAnswerGeneratorModal from '../../components/SampleAnswerGeneratorModal';
import RecalibrateSamplesModal from '../../components/RecalibrateSamplesModal';
import { generateSampleAnswer } from '../../services/geminiService';
import { requestOpenExemplar } from '../../utils/ladderLink';
import { splitReadableSamples } from '../../utils/readableSamples';
import type { Prompt, SampleAnswer, UserRole } from '../../types';

/** The Sample answers panel and its dialogs, when the data or the timing is awkward. */

vi.mock('../../services/geminiService', () => ({
  generateSampleAnswer: vi.fn(),
  reviseSampleAnswer: vi.fn(),
}));

const sample = (over: Partial<SampleAnswer> = {}): SampleAnswer => ({
  id: 'a4',
  answer: 'The membrane controls transport.',
  mark: 4,
  band: 2,
  source: 'AI',
  ...over,
});

const promptWith = (sampleAnswers: SampleAnswer[], over: Partial<Prompt> = {}): Prompt =>
  ({
    id: 'p-robust',
    question: 'Explain how the cell membrane regulates transport.',
    verb: 'EXPLAIN',
    totalMarks: 6,
    keywords: [],
    markingCriteria: '',
    sampleAnswers,
    ...over,
  }) as unknown as Prompt;

const panel = (prompt: Prompt, userRole: UserRole = 'user') => (
  <SampleAnswersAccordion
    prompt={prompt}
    onSampleAnswerGenerated={vi.fn()}
    onDeleteSampleAnswer={vi.fn()}
    onUpdateSampleAnswer={vi.fn()}
    userRole={userRole}
    defaultCollapsed={false}
  />
);
const level = (mark: number) =>
  screen.getByRole('button', { name: new RegExp(`^${mark}/6 marks`) });

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(generateSampleAnswer).mockReset();
});
afterEach(cleanup);

describe('answers the ladder cannot show', () => {
  const broken = [
    sample({ id: 'no-mark', mark: undefined as unknown as number }),
    sample({ id: 'too-high', mark: 9 }),
    sample({ id: 'blank', answer: '  ' }),
  ];

  it('are split from the rest, and a withheld answer is not one of them', () => {
    const withheld = sample({ id: 'withheld', answer: '', withheld: true });
    const { readable, unreadable } = splitReadableSamples([sample(), withheld, ...broken], 6);
    expect(readable.map((s) => s.id)).toEqual(['a4', 'withheld']);
    expect(unreadable.map((s) => s.id)).toEqual(['no-mark', 'too-high', 'blank']);
  });

  it('are left out for a student, with no word about them', () => {
    const { container } = render(panel(promptWith([sample(), ...broken])));
    expect(container.querySelectorAll('[data-exemplar-row]')).toHaveLength(1);
    expect(screen.getByText('6 marks · 1 answer · 1 level')).toBeTruthy();
    expect(screen.queryByText(/hidden because/)).toBeNull();
  });

  it('are named to a teacher, who can open each one to fix it', () => {
    render(panel(promptWith([sample(), ...broken]), 'admin'));
    expect(screen.getByText(/3 sample answers are hidden/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fix answer 1' }));
    expect((screen.getByLabelText(/^Mark/) as HTMLInputElement).value).toBe('0');
  });
});

describe('moving between levels and questions', () => {
  it('clears a filter that hides the level a marking guide link asks for', () => {
    render(panel(promptWith([sample(), sample({ id: 'u2', mark: 2, source: 'USER' })])));
    fireEvent.click(screen.getByRole('button', { name: /^Human written\s*1$/ }));
    expect(screen.queryByRole('button', { name: /^4\/6 marks/ })).toBeNull();
    act(() => requestOpenExemplar('p-robust', 4));
    expect(level(4).getAttribute('aria-expanded')).toBe('true');
  });

  it('does not carry an open level over to the next question', () => {
    const { rerender } = render(panel(promptWith([sample()])));
    fireEvent.click(level(4));
    rerender(panel(promptWith([sample({ id: 'b4' })], { id: 'p-next' })));
    const toggle = screen.getByRole('button', { name: /^Sample answers/i });
    if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
    expect(level(4).getAttribute('aria-expanded')).toBe('false');
  });
});

describe('the editor keeps an edit from being lost or saved broken', () => {
  const open = (sampleToEdit = sample({ feedback: 'Clear.' })) => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(
      <SampleAnswerEditorModal
        isOpen
        onClose={onClose}
        prompt={promptWith([sampleToEdit])}
        sampleToEdit={sampleToEdit}
        onSave={onSave}
      />
    );
    return { onClose, onSave, text: screen.getByLabelText('Answer text') };
  };

  it('holds a changed answer when Escape is pressed, and lets Cancel discard it', () => {
    const { onClose, text } = open();
    fireEvent.change(text, { target: { value: 'New words.' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/unsaved changes/);
    expect(screen.getByText(/commentary was written for the saved version/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape when nothing has changed', () => {
    const { onClose } = open();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('refuses to save an answer with no text', () => {
    const { onSave, text } = open();
    fireEvent.change(text, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/Write the answer/);
  });
});

describe('a batch outlives the changes it makes to the question', () => {
  it('stays busy while each new answer lands in the question', async () => {
    let finishSecond: (s: SampleAnswer) => void = () => {};
    vi.mocked(generateSampleAnswer)
      .mockResolvedValueOnce(sample({ id: 'g1', mark: 1, answer: 'Short.' }))
      .mockImplementationOnce(() => new Promise((resolve) => (finishSecond = resolve)));

    const Host = () => {
      const [answers, setAnswers] = React.useState<SampleAnswer[]>([
        sample({ id: 'top', mark: 6, answer: 'A full answer already here.' }),
      ]);
      return (
        <SampleAnswerGeneratorModal
          isOpen
          onClose={vi.fn()}
          prompt={promptWith(answers)}
          onSampleAnswerGenerated={(a) => setAnswers((prev) => [...prev, a])}
        />
      );
    };
    render(<Host />);
    fireEvent.click(screen.getByTitle(/every band that has no exemplar yet/));
    fireEvent.click(screen.getByText(/^Generate 2 sample answers$/));
    await waitFor(() => expect(generateSampleAnswer).toHaveBeenCalledTimes(2));
    // The first answer has changed the question, and the second is still being written.
    expect((screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    await act(async () => finishSecond(sample({ id: 'g2', mark: 3, answer: 'Longer.' })));
  });

  it('keeps the recalibration picks when the question changes underneath', () => {
    const answers = [sample(), sample({ id: 'b2', mark: 2, answer: 'Two marks.' })];
    const dialog = (list: SampleAnswer[]) => (
      <RecalibrateSamplesModal
        isOpen
        onClose={vi.fn()}
        prompt={promptWith(list)}
        onRecalibrate={vi.fn()}
      />
    );
    const { rerender } = render(dialog(answers));
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    fireEvent.click(screen.getByLabelText('Recalibrate the 2 of 6 sample'));
    rerender(dialog([...answers, sample({ id: 'c6', mark: 6 })]));
    expect(screen.getByRole('button', { name: 'Recalibrate 1 answer' })).toBeTruthy();
  });
});
