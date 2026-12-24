import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import type { EvaluationResult, Prompt, PromptVerb } from '../../types';

/**
 * Focus moves into a dialog that is already open when it first mounts.
 *
 * These three draw nothing until an effect has set `mounted`, one render after
 * they open. Their focus trap used to run in the first render, when there was no
 * dialog to move focus into, so focus stayed on the button behind it. The dev
 * server hid that: StrictMode runs every effect twice there, and the second run
 * found the dialog. Only the production build, which has no StrictMode double
 * run, showed it. So these tests render without StrictMode.
 */
vi.mock('../../services/geminiService', () => ({
  refineManualPrompt: vi.fn(),
  generateNewPrompt: vi.fn(),
}));
vi.mock('../../pdf', () => ({ exportEvaluationPdf: vi.fn() }));

import EvaluationResultModal from '../../components/EvaluationResultModal';
import ManualPromptModal from '../../components/ManualPromptModal';
import PromptGeneratorModal from '../../components/PromptGeneratorModal';

let opener: HTMLButtonElement;

beforeEach(() => {
  opener = document.createElement('button');
  document.body.appendChild(opener);
  opener.focus();
});

afterEach(() => {
  cleanup();
  opener.remove();
});

const expectFocusInDialog = () => {
  const dialog = screen.getByRole('dialog');
  expect(dialog.contains(document.activeElement)).toBe(true);
};

const place = {
  isOpen: true,
  onClose: vi.fn(),
  courseName: 'Software Engineering',
  topicName: 'Programming',
  dotPoint: 'explain caching',
};

describe('a dialog that mounts open takes focus', () => {
  it('the marking result', () => {
    render(
      <EvaluationResultModal
        isOpen
        onClose={vi.fn()}
        result={
          {
            overallMark: 1,
            overallBand: 1,
            overallFeedback: 'Sound.',
            quickTip: 'Name a second purpose.',
            strengths: [],
            improvements: [],
            criteria: [],
          } as unknown as EvaluationResult
        }
        prompt={
          {
            id: 'p1',
            question: 'Explain the purposes of data visualisation.',
            totalMarks: 4,
            verb: 'EXPLAIN' as PromptVerb,
            keywords: [],
            sampleAnswers: [],
          } as unknown as Prompt
        }
        userAnswer="Data visualisation helps people see patterns."
        onUseRevisedAnswer={vi.fn()}
        onImproveAnswer={vi.fn()}
        onCompareImprovement={vi.fn()}
        isImproving={false}
        improveAnswerError={null}
        onSaveToSamples={vi.fn()}
        onFeedbackSubmit={vi.fn()}
      />
    );
    expectFocusInDialog();
  });

  it('the manual question composer', () => {
    render(<ManualPromptModal {...place} onSave={vi.fn()} outcomes={[]} />);
    expectFocusInDialog();
  });

  it('the question generator', () => {
    render(
      <PromptGeneratorModal {...place} marks={5} onPromptGenerated={vi.fn()} courseOutcomes={[]} />
    );
    expectFocusInDialog();
  });
});
