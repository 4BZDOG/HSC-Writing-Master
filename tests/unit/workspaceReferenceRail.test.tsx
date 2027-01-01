import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ReferenceMaterials, { AccordionSection } from '../../components/ReferenceMaterials';
import SampleAnswersAccordion from '../../components/SampleAnswersAccordion';
import { Prompt, CourseOutcome, PromptVerb, SampleAnswer, Topic } from '../../types';
import { isTwoColumnWidth, TWO_COLUMN_BREAKPOINT } from '../../utils/layoutConstants';
import { readSupportUsage, resetSupportEngagement } from '../../utils/supportEngagement';
import { getBandRgb } from '../../utils/renderUtils';
import { questionCeilingBand } from '../../utils/markingGuideParse';

/**
 * Ordering and communication contract for the workspace's left reference rail
 * and the exemplars that now live inside it. The bundled sample courses carry
 * no linked outcomes, so the outcome-briefing path can only be exercised here.
 */

vi.mock('../../services/geminiService', () => ({
  explainOutcomeInContext: vi.fn().mockResolvedValue('Because the question asks you to explain.'),
  generateRubricForPrompt: vi.fn(),
}));

afterEach(cleanup);

const OUTCOMES: CourseOutcome[] = [
  { code: 'BI-12-01', description: 'Analyses the structure and function of biological molecules.' },
  { code: 'BI-12-04', description: 'Explains the mechanisms of inheritance.' },
];

const prompt = (over: Partial<Prompt> = {}): Prompt =>
  ({
    id: 'p1',
    question: 'Explain the roles of mRNA and tRNA in polypeptide synthesis.',
    verb: 'EXPLAIN' as PromptVerb,
    totalMarks: 6,
    keywords: ['mRNA', 'tRNA'],
    markingCriteria: '6 marks: Explains both roles thoroughly.',
    linkedOutcomes: ['BI-12-01', 'BI-12-04'],
    sampleAnswers: [],
    ...over,
  }) as Prompt;

const topic = (): Topic =>
  ({
    id: 't1',
    name: 'Heredity',
    subTopics: [],
    performanceBandDescriptors: [
      { band: 6, shortLabel: 'Extensive', description: 'Demonstrates extensive knowledge.' },
      { band: 5, shortLabel: 'Thorough', description: 'Demonstrates thorough knowledge.' },
    ],
  }) as unknown as Topic;

const railProps = {
  onKeywordsChange: vi.fn(),
  onMarkingCriteriaChange: vi.fn(),
  isEnriching: false,
  onRegenerateKeywords: vi.fn(),
  isRegeneratingKeywords: false,
  regenerateError: null,
  onSuggestKeywords: vi.fn(),
  isSuggestingKeywords: false,
  suggestError: null,
  userRole: 'user' as const,
};

/** Panel headings in DOM order, read from the disclosure buttons themselves. */
const sectionTitles = () =>
  Array.from(document.querySelectorAll('button[aria-expanded]')).map(
    (el) => (el.textContent ?? '').trim().split('\n')[0]
  );

describe('ReferenceMaterials: the reference headers are lit in the question’s band', () => {
  // EVALUATE is Tier 6, so a 6-mark question's ceiling is Band 6. Syllabus Terms was
  // drawn in a fixed band 4 for every question, beside a guide in the question's own
  // band; these pin that both panels now read the same figure.
  const evaluate = { verb: 'EVALUATE' as PromptVerb, totalMarks: 6 };

  it('draws Syllabus Terms and the Marking Guide in the same band, the question’s ceiling', () => {
    const { container } = render(
      <ReferenceMaterials
        {...railProps}
        prompt={prompt(evaluate)}
        topic={topic()}
        courseOutcomes={OUTCOMES}
      />
    );
    const [terms, guide] = Array.from(container.firstElementChild!.children) as HTMLElement[];
    const ceiling = questionCeilingBand(6, 'EVALUATE' as PromptVerb);
    expect(ceiling).not.toBe(4);
    expect(terms.style.getPropertyValue('--band-rgb')).toBe(getBandRgb(ceiling));
    expect(guide.style.getPropertyValue('--band-rgb')).toBe(getBandRgb(ceiling));
  });

  it('counts the key terms the question names, and the supporting ones beside them', () => {
    // "mRNA" and "tRNA" are named in the question; "start codon" is not, so it is supporting.
    render(
      <ReferenceMaterials
        {...railProps}
        prompt={prompt({ ...evaluate, keywords: ['mRNA', 'tRNA', 'start codon'] })}
        topic={topic()}
        courseOutcomes={OUTCOMES}
      />
    );
    expect(screen.getByText('2 key · 1 supporting')).toBeTruthy();
  });

  it('says there are no terms yet, rather than a count of nothing', () => {
    render(
      <ReferenceMaterials
        {...railProps}
        prompt={prompt({ ...evaluate, keywords: [] })}
        topic={topic()}
        courseOutcomes={OUTCOMES}
      />
    );
    expect(screen.getByText('No terms yet')).toBeTruthy();
  });
});

describe('ReferenceMaterials rail', () => {
  // What's Assessed, Common mistakes and Grade Standards are off the rail for
  // now; what remains is the terms, then the marking guide.
  it('carries only the Syllabus Terms and Marking Guide panels', () => {
    render(
      <ReferenceMaterials
        {...railProps}
        prompt={prompt()}
        topic={topic()}
        courseOutcomes={OUTCOMES}
      />
    );
    const titles = sectionTitles();
    expect(titles).toHaveLength(2);
    expect(titles[0]).toMatch(/Syllabus Terms/i);
    expect(titles[1]).toMatch(/Marking Guide/i);
  });

  it('does not render the hidden panels, even when their data is present', () => {
    render(
      <ReferenceMaterials
        {...railProps}
        prompt={prompt({
          commonStudentErrors: ['Confusing transcription with replication'],
          markerNotes: ['Credit explicit mention of start codons'],
        })}
        topic={topic()}
        courseOutcomes={OUTCOMES}
        userRole="admin"
      />
    );
    expect(screen.queryByText(/What's Assessed/i)).toBeNull();
    expect(screen.queryByText(/Common mistakes/i)).toBeNull();
    expect(screen.queryByText(/Grade Standards/i)).toBeNull();
    expect(screen.queryByText(OUTCOMES[0].description)).toBeNull();
    expect(screen.queryByText(/Confusing transcription/)).toBeNull();
  });

  // The exemplars moved out of the rail entirely — they now dock beneath the
  // student's own writing, where the comparison happens (see Workspace).
  it('no longer carries the exemplars', () => {
    render(
      <ReferenceMaterials
        {...railProps}
        prompt={prompt()}
        topic={topic()}
        courseOutcomes={OUTCOMES}
      />
    );
    expect(screen.queryByText(/Sample Answers/i)).toBeNull();
  });
});

describe('SampleAnswersAccordion', () => {
  const sampleProps = {
    onSampleAnswerGenerated: vi.fn(),
    onUseSampleAnswer: vi.fn(),
    onDeleteSampleAnswer: vi.fn(),
    onUpdateSampleAnswer: vi.fn(),
    userRole: 'user' as const,
  };
  const withSamples = prompt({
    sampleAnswers: [{ id: 's1', answer: 'A model response.', mark: 6, band: 6, source: 'AI' }],
  } as Partial<Prompt>);

  // Folded by default. Its tools and its rows live in the body, so nothing of them is
  // on screen until the panel is opened.
  it('starts folded, and unfolds from the header', () => {
    render(<SampleAnswersAccordion {...sampleProps} prompt={withSamples} />);
    const header = screen.getByRole('button', { name: /Sample Answers/i });
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/6\/6 Marks/i)).toBeNull();
    expect(screen.queryByTitle(/Increase text size/i)).toBeNull();

    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/6\/6 Marks/i)).toBeTruthy();
    // Reading size is in the body's tools row, which a student sees once it is open.
    expect(screen.getByTitle(/Increase text size/i)).toBeTruthy();
  });

  it('keeps the AI actions for staff and hides them from students', () => {
    const { unmount } = render(
      <SampleAnswersAccordion
        {...sampleProps}
        prompt={withSamples}
        onRecalibrate={vi.fn().mockResolvedValue(undefined)}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Sample Answers/i }));
    expect(screen.queryByRole('button', { name: /Generate/i })).toBeNull();
    expect(screen.queryByTitle(/Recalibrate all samples/i)).toBeNull();
    unmount();

    render(
      <SampleAnswersAccordion
        {...sampleProps}
        userRole="teacher"
        prompt={withSamples}
        onRecalibrate={vi.fn().mockResolvedValue(undefined)}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Sample Answers/i }));
    expect(screen.getByRole('button', { name: /Generate/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Recalibrate samples with AI/i })).toBeTruthy();
  });

  it('can be asked to start open', () => {
    render(
      <SampleAnswersAccordion {...sampleProps} prompt={withSamples} defaultCollapsed={false} />
    );
    expect(screen.getByText(/6\/6 Marks/i)).toBeTruthy();
  });

  it('defers to a shared reading size when the workspace supplies one', () => {
    const onFontSizeChange = vi.fn();
    render(
      <SampleAnswersAccordion
        {...sampleProps}
        prompt={withSamples}
        defaultCollapsed={false}
        fontSize={20}
        onFontSizeChange={onFontSizeChange}
      />
    );
    expect(screen.getByText('20')).toBeTruthy();
    fireEvent.click(screen.getByTitle(/Increase text size/i));
    expect(onFontSizeChange).toHaveBeenCalledWith(22);
  });
});

describe('card chrome sync', () => {
  it('only applies when the two cards are side by side', () => {
    // The header/footer/height sync exists so the prompt and the writing area
    // line up as columns. Below `lg` the grid stacks them, and a prompt footer
    // that wraps its outcome chips onto three rows was dragging the writing
    // area's 41px footer to 163px of empty space.
    expect(isTwoColumnWidth(1600)).toBe(true);
    expect(isTwoColumnWidth(TWO_COLUMN_BREAKPOINT)).toBe(true);
    expect(isTwoColumnWidth(TWO_COLUMN_BREAKPOINT - 1)).toBe(false);
    expect(isTwoColumnWidth(390)).toBe(false);
  });
});

describe('panel chrome consistency', () => {
  it('gives every rail panel the same disclosure contract', () => {
    render(
      <>
        <ReferenceMaterials
          {...railProps}
          prompt={prompt()}
          topic={topic()}
          courseOutcomes={OUTCOMES}
        />
        <SampleAnswersAccordion
          prompt={prompt()}
          onSampleAnswerGenerated={vi.fn()}
          onUseSampleAnswer={vi.fn()}
          onDeleteSampleAnswer={vi.fn()}
          onUpdateSampleAnswer={vi.fn()}
          userRole="user"
        />
      </>
    );
    const panels = Array.from(document.querySelectorAll('button[aria-expanded]'));
    expect(panels.length).toBe(3);
    // Screen readers get the same story from all of them, exemplars included.
    for (const panel of panels) {
      expect(panel.getAttribute('aria-expanded')).toMatch(/true|false/);
      expect(panel.getAttribute('aria-controls')).toBeTruthy();
    }
  });

  it('says the Marking Guide is not written yet rather than naming a band over nothing', () => {
    render(
      <ReferenceMaterials
        {...railProps}
        prompt={prompt({ markingCriteria: '' })}
        topic={topic()}
        courseOutcomes={OUTCOMES}
      />
    );
    // The marks lead the line, so the phrase is read within it rather than alone.
    expect(screen.getByText(/Not written yet/)).toBeTruthy();
  });

  it('does not head the Marking Guide twice', () => {
    render(
      <ReferenceMaterials
        {...railProps}
        prompt={prompt()}
        topic={topic()}
        courseOutcomes={OUTCOMES}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Marking Guide/i }));
    // The panel supplies the title and the band line; the criteria manager
    // used to repeat both immediately underneath.
    expect(screen.queryByText(/^Marking Criteria$/i)).toBeNull();
    // Worded for whether a guide exists: "Written to Band N", or "Not written
    // yet" rather than a band line over an empty panel.
    expect(screen.getByText(/Written to Band \d|Not written yet/i)).toBeTruthy();
  });

  /**
   * The rail is the source of the "before you wrote" section in the marking
   * report. Registration has to happen on MOUNT, not on open — a panel that
   * only declares itself once it is opened can never be reported as skipped,
   * which is the half of the record that matters.
   */
  describe('support engagement record', () => {
    it('declares every panel it offers, and records the one that was opened', () => {
      resetSupportEngagement();
      render(
        <ReferenceMaterials
          {...railProps}
          prompt={prompt()}
          topic={topic()}
          courseOutcomes={OUTCOMES}
        />
      );

      expect(readSupportUsage('p1').available).toEqual(['keywords', 'markingGuide']);
      expect(readSupportUsage('p1').opened).toEqual([]);

      fireEvent.click(screen.getByRole('button', { name: /Marking Guide/i }));

      expect(readSupportUsage('p1').opened).toEqual(['markingGuide']);
      expect(readSupportUsage('p1').skipped).toEqual(['keywords']);
    });
  });
});

// Both header icon badges paint the band's SOLID fill when open, which for
// band 3 is yellow (getBandConfig(3).solidBg) — the same fill the "Synthesis
// Target" and "Performance Band" pickers hardcoded `text-white` on, at
// 1.92:1. These two badges carried the identical defect and were missed when
// the pickers were fixed, because they're icon badges, not pickers.
describe('band-3 header icon badges use their matched text colour, not white-on-yellow', () => {
  it('AccordionSection (ReferenceMaterials rail)', () => {
    render(
      <AccordionSection title="Marking Guide" icon={<span />} band={3} defaultOpen={true}>
        content
      </AccordionSection>
    );
    const badge = document.querySelector('button .rounded-tile') as HTMLElement;
    expect(badge.className).not.toContain('text-white');
    expect(badge.className).toContain('text-yellow-950');
  });

  it('SampleAnswersAccordion (max-band placard)', () => {
    const promptAtTier3: Prompt = {
      id: 'p-tier3',
      question: 'Explain the process of natural selection.',
      verb: 'EXPLAIN' as PromptVerb, // Tier 3 -> max band 3 -> yellow solid fill
      totalMarks: 6,
      keywords: [],
      linkedOutcomes: [],
      markingCriteria: '',
      sampleAnswers: [] as SampleAnswer[],
    } as Prompt;

    render(
      <SampleAnswersAccordion
        prompt={promptAtTier3}
        onSampleAnswerGenerated={vi.fn()}
        onDeleteSampleAnswer={vi.fn()}
        onUpdateSampleAnswer={vi.fn()}
        userRole="user"
        defaultCollapsed={false}
      />
    );
    // Sample Answers is a hero, so its tile is the 40px one, not the ordinary `rounded-xl`.
    const badge = document.querySelector('button .w-10.h-10') as HTMLElement;
    // The tile is the band's own hue with the dark ink `band-solid` sets, never white.
    expect(badge.className).not.toContain('text-white');
    expect(badge.className).toContain('band-solid');
  });
});
