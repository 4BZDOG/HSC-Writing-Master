import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import SampleAnswersAccordion from '../../components/SampleAnswersAccordion';
import type { Prompt, PromptVerb, SampleAnswer } from '../../types';

/**
 * An AI sample that is a lift of the student's OWN response reads differently
 * from one written from scratch — it inherits their structure and voice. The
 * library says which is which rather than filing both under "AI Model".
 */
vi.mock('../../services/geminiService', () => ({
  generateSampleAnswer: vi.fn(),
  reviseSampleAnswer: vi.fn(),
  performQualityCheck: vi.fn(),
}));

afterEach(cleanup);

const sample = (over: Partial<SampleAnswer> = {}): SampleAnswer =>
  ({
    id: 'sa1',
    answer: 'Caching reduces latency because…',
    mark: 4,
    band: 3,
    source: 'AI',
    feedback: 'Sound.',
    ...over,
  }) as SampleAnswer;

const renderAccordion = (sampleAnswers: SampleAnswer[]) =>
  render(
    <SampleAnswersAccordion
      prompt={
        {
          id: 'p1',
          question: 'Analyse the impact of caching.',
          totalMarks: 6,
          verb: 'Analyse' as PromptVerb,
          keywords: [],
          sampleAnswers,
        } as Prompt
      }
      onSampleAnswerGenerated={vi.fn()}
      onDeleteSampleAnswer={vi.fn()}
      onUpdateSampleAnswer={vi.fn()}
      userRole="user"
      defaultCollapsed={false}
    />
  );

describe('sample answer authorship badges', () => {
  it('marks an AI lift of a student answer as "AI + human"', () => {
    renderAccordion([sample({ derivedFromStudent: true })]);

    expect(screen.getByText('AI + human')).toBeTruthy();
    expect(screen.queryByText('AI only')).toBeNull();
  });

  it('labels a clean-room AI exemplar "AI only"', () => {
    renderAccordion([sample()]);

    expect(screen.getByText('AI only')).toBeTruthy();
    expect(screen.queryByText('AI + human')).toBeNull();
  });

  it('labels a student’s unaided answer and an official exemplar', () => {
    cleanup();
    renderAccordion([sample({ source: 'USER' })]);
    expect(screen.getByText('Human written')).toBeTruthy();

    cleanup();
    renderAccordion([sample({ source: 'HSC_EXEMPLAR' })]);
    expect(screen.getByText('Official HSC')).toBeTruthy();
  });

  it('labels a student’s answer built from the AI’s version "AI + human"', () => {
    renderAccordion([sample({ source: 'USER', authorship: 'ai-human' })]);

    expect(screen.getByText('AI + human')).toBeTruthy();
    expect(screen.queryByText('Human written')).toBeNull();
  });

  it('says "Yours" on a sample saved from the student’s own marking', () => {
    renderAccordion([sample({ source: 'USER', authorship: 'human', savedAt: 1 })]);

    expect(screen.getByText('Yours')).toBeTruthy();
  });
});
