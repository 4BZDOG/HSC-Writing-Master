import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import type { Course, Prompt, PromptVerb, SampleAnswer } from '../../types';
import { authorshipOfMarked, originOf } from '../../utils/sampleAuthorship';
import { deduplicateSampleAnswers } from '../../utils/dataManagerUtils';
import {
  carryPersonalFields,
  hashCourse,
  isUnedited,
  stampShipped,
} from '../../utils/shippedCourseStamp';
import { onText } from '../../utils/prescribedTextChoice';
import SampleAnswersAccordion from '../../components/SampleAnswersAccordion';

/**
 * Who wrote a sample answer, and what happens to the ones a student saves.
 *
 * A sample is labelled Official HSC, Human written, AI + human or AI only. One
 * saved from the student's own marking or improving carries `savedAt`: it is their
 * work, like a draft, so a newer copy of the course keeps it, and it does not make
 * the course look edited.
 */

vi.mock('../../services/geminiService', () => ({
  generateSampleAnswer: vi.fn(),
  reviseSampleAnswer: vi.fn(),
  performQualityCheck: vi.fn(),
}));

afterEach(cleanup);

const sa = (over: Partial<SampleAnswer> = {}): SampleAnswer =>
  ({ id: 'sa', answer: 'text', mark: 4, band: 4, source: 'AI', ...over }) as SampleAnswer;

describe('authorship', () => {
  it('reads older samples from their source', () => {
    expect(originOf(sa({ source: 'HSC_EXEMPLAR' }))).toBe('official');
    expect(originOf(sa({ source: 'USER' }))).toBe('human');
    expect(originOf(sa({ derivedFromStudent: true }))).toBe('ai-human');
    expect(originOf(sa())).toBe('ai');
  });

  it('goes by the saved authorship where there is one', () => {
    expect(originOf(sa({ source: 'USER', authorship: 'ai-human' }))).toBe('ai-human');
    // An official exemplar stays official whatever it carries.
    expect(originOf(sa({ source: 'HSC_EXEMPLAR', authorship: 'ai' }))).toBe('official');
  });

  it('labels a marked answer from the journal’s verdict', () => {
    expect(authorshipOfMarked({ assisted: false, aiShare: 0.04 })).toBe('human');
    expect(authorshipOfMarked({ assisted: true, aiShare: 0.3 })).toBe('ai-human');
    expect(authorshipOfMarked({ assisted: true, aiShare: 0.9 })).toBe('ai');
  });
});

describe('the same text saved twice', () => {
  it('keeps the student’s marked answer over the AI sample, as AI wording', () => {
    const kept = deduplicateSampleAnswers([
      sa({ id: 'lift', answer: 'same', mark: 4, derivedFromStudent: true }),
      sa({ id: 'mine', answer: 'same', mark: 4, source: 'USER', authorship: 'human' }),
    ]);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ id: 'mine', authorship: 'ai-human' });
  });

  it('calls it AI only when the text was an exemplar the AI wrote from scratch', () => {
    const [kept] = deduplicateSampleAnswers([
      sa({ id: 'mine', answer: 'same', mark: 3, source: 'USER' }),
      sa({ id: 'ai', answer: 'same', mark: 2 }),
    ]);
    expect(kept).toMatchObject({ id: 'mine', authorship: 'ai' });
  });

  it('still keeps a verified exemplar over a student’s answer', () => {
    const [kept] = deduplicateSampleAnswers([
      sa({ id: 'mine', answer: 'same', source: 'USER' }),
      sa({ id: 'hsc', answer: 'same', source: 'HSC_EXEMPLAR' }),
    ]);
    expect(kept.id).toBe('hsc');
  });
});

const course = (samples: SampleAnswer[]): Course =>
  ({
    id: 'c',
    name: 'Course',
    outcomes: [],
    topics: [
      {
        id: 't',
        name: 'T',
        subTopics: [
          {
            id: 's',
            name: 'S',
            dotPoints: [
              {
                id: 'd',
                description: 'D',
                prompts: [{ id: 'p', question: 'Q', totalMarks: 6, sampleAnswers: samples }],
              },
            ],
          },
        ],
      },
    ],
  }) as unknown as Course;

const samplesOf = (c: Course) =>
  c.topics[0].subTopics[0].dotPoints[0].prompts[0].sampleAnswers ?? [];

describe('a student’s saved samples and a newer copy of the course', () => {
  const shipped = [sa({ id: 'model', source: 'HSC_EXEMPLAR', answer: 'model' })];
  const mine = sa({ id: 'mine', source: 'USER', answer: 'mine', savedAt: 1 });

  it('does not make the course look edited', () => {
    const stamped = stampShipped(course(shipped));
    const withMine = { ...course([...shipped, mine]), shippedHash: stamped.shippedHash };
    expect(hashCourse(withMine)).toBe(stamped.shippedHash);
    expect(isUnedited(withMine)).toBe(true);
    // A curator's sample, which carries no `savedAt`, still does.
    const curated = {
      ...course([...shipped, sa({ id: 'x', answer: 'x' })]),
      shippedHash: stamped.shippedHash,
    };
    expect(isUnedited(curated)).toBe(false);
  });

  it('carries them onto the newer copy, once each', () => {
    const newer = course([...shipped, sa({ id: 'new-model', answer: 'new' })]);
    const { course: carried, orphaned } = carryPersonalFields(course([...shipped, mine]), newer);
    expect(orphaned).toBe(false);
    expect(samplesOf(carried).map((s) => s.id)).toEqual(['model', 'new-model', 'mine']);
    // Carried twice (the dedupe of duplicate courses does), it is still there once.
    const again = carryPersonalFields(course([mine]), carried).course;
    expect(samplesOf(again).filter((s) => s.id === 'mine')).toHaveLength(1);
  });
});

describe('a chosen prescribed text', () => {
  it('keeps the student’s own untagged samples beside the exemplars on it', () => {
    const shown = onText(
      [
        sa({ id: 'a', prescribedText: '1984' }),
        sa({ id: 'b', prescribedText: 'Hamlet' }),
        sa({ id: 'mine', source: 'USER', savedAt: 1 }),
        sa({ id: 'curated' }),
      ],
      '1984'
    );
    expect(shown.map((s) => s.id)).toEqual(['a', 'mine']);
  });
});

describe('the sample answers filter', () => {
  const renderPanel = (sampleAnswers: SampleAnswer[]) =>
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

  const mixed = [
    sa({ id: 'h', mark: 6, source: 'HSC_EXEMPLAR', answer: 'official six' }),
    sa({ id: 'a', mark: 6, answer: 'ai six' }),
    sa({ id: 'm', mark: 3, source: 'USER', authorship: 'human', savedAt: 1, answer: 'mine three' }),
    sa({
      id: 'l',
      mark: 4,
      derivedFromStudent: true,
      authorship: 'ai-human',
      savedAt: 2,
      answer: 'lift four',
    }),
  ];

  it('offers only the kinds of answer there are, with their counts', () => {
    renderPanel(mixed);
    const filter = screen.getByRole('group', { name: /show sample answers written by/i });
    const labels = within(filter)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(labels).toEqual([
      'All4',
      'Yours2',
      'Official HSC1',
      'Human written1',
      'AI + human1',
      'AI only1',
    ]);
    expect(screen.getByText(/4 exemplars · 3 levels · 2 yours/)).toBeTruthy();
  });

  it('narrows every level to the student’s own answers', () => {
    renderPanel(mixed);
    fireEvent.click(screen.getByRole('button', { name: /^Yours/ }));
    expect(screen.getByRole('button', { name: /^Yours/ }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    // The 6-mark level held none of theirs, so it is gone; the other two remain.
    expect(document.querySelector('[data-exemplar-mark="6"]')).toBeNull();
    expect(document.querySelector('[data-exemplar-mark="4"]')).not.toBeNull();
    expect(document.querySelector('[data-exemplar-mark="3"]')).not.toBeNull();
  });

  it('is not shown when every answer is the same kind', () => {
    renderPanel([sa({ id: 'a', mark: 6 }), sa({ id: 'b', mark: 4, answer: 'other' })]);
    expect(screen.queryByRole('group', { name: /show sample answers written by/i })).toBeNull();
  });
});
