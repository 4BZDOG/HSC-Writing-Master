import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import SampleAnswersAccordion from '../../components/SampleAnswersAccordion';
import { MarkingGuidePanel, SyllabusTermsPanel } from '../../components/ReferenceMaterials';
import { getBandForMark, getCommandTermInfo } from '../../data/commandTerms';
import {
  requestOpenCriterion,
  requestOpenExemplar,
  resetLinkedExemplars,
} from '../../utils/ladderLink';
import {
  LADDER_BODY,
  LADDER_DISCLOSURE,
  LADDER_EDGE_SHUT,
  LADDER_GUTTER,
  LADDER_LINK,
  LADDER_READING,
  LADDER_ROW,
  LADDER_ROW_PHONE_INSET,
  LADDER_STACK,
} from '../../utils/ladderChrome';
import { getBandRgb } from '../../utils/renderUtils';
import { readSupportUsage, resetSupportEngagement } from '../../utils/supportEngagement';
import type { Prompt, PromptVerb, SampleAnswer } from '../../types';

/**
 * The two halves of the mark ladder, held together.
 *
 * The Marking Guide and the Sample Answers panel are two views of one ladder. Rendered
 * side by side from one prompt, a mark must draw the same gutter in both, the criterion
 * the note quotes must be the criterion the guide prints, and a guide row's "Model
 * answer" must open the matching level and focus it.
 */

vi.mock('../../services/geminiService', () => ({
  generateRubricForPrompt: vi.fn(),
  generateSampleAnswer: vi.fn(),
  reviseSampleAnswer: vi.fn(),
  performQualityCheck: vi.fn(),
}));

const GUIDE = [
  '6 marks: Explains the membrane in detail, with a worked example',
  '5 marks: Explains the membrane with accurate examples',
  '4 marks: Explains the membrane with accurate detail',
  '3 marks: Describes the membrane with some accuracy',
  '2 marks: Identifies one feature of the membrane',
  '1 mark: Makes a general statement about the membrane',
].join('\n');

const sample = (mark: number, over: Partial<SampleAnswer> = {}): SampleAnswer =>
  ({
    id: `s${mark}-${over.source ?? 'AI'}`,
    mark,
    band: mark,
    answer: `Model at ${mark}.`,
    source: 'AI',
    ...over,
  }) as SampleAnswer;

const makePrompt = (id: string, sampleAnswers: SampleAnswer[]): Prompt =>
  ({
    id,
    question: 'Explain how the cell membrane regulates transport.',
    verb: 'EXPLAIN' as PromptVerb,
    totalMarks: 6,
    keywords: [],
    markingCriteria: GUIDE,
    linkedOutcomes: [],
    sampleAnswers,
  }) as unknown as Prompt;

const TIER = getCommandTermInfo('EXPLAIN' as PromptVerb).tier;

const renderBoth = (prompt: Prompt, options: { defaultCollapsed?: boolean } = {}) =>
  render(
    <>
      <div data-testid="guide">
        <MarkingGuidePanel prompt={prompt} userRole="user" onMarkingCriteriaChange={vi.fn()} />
      </div>
      <div data-testid="samples">
        <SampleAnswersAccordion
          prompt={prompt}
          onSampleAnswerGenerated={vi.fn()}
          onDeleteSampleAnswer={vi.fn()}
          onUpdateSampleAnswer={vi.fn()}
          userRole="user"
          defaultCollapsed={options.defaultCollapsed ?? true}
        />
      </div>
    </>
  );

const guideToggle = () => screen.getByRole('button', { name: /^Marking guide/ });
const samplesToggle = () => screen.getByRole('button', { name: /^Sample answers/ });

/** A level's disclosure in the Sample Answers panel, by the mark it names first. */
const levelOf = (mark: number): HTMLElement =>
  within(screen.getByTestId('samples')).getByRole('button', {
    name: new RegExp(`^${mark}/6 marks`),
  });

/** The gutter of a row, by the first class it shares with every gutter. */
const gutterIn = (scope: HTMLElement, mark: string): HTMLElement => {
  const gutters = Array.from(
    scope.querySelectorAll<HTMLElement>(`[class*="${LADDER_GUTTER.split(' ')[0]}"]`)
  );
  // The figure's own text is the mark; its total ("/6") is a child of the figure.
  const found = gutters.find((g) => g.firstElementChild?.firstChild?.textContent === mark);
  if (!found) throw new Error(`no gutter for mark ${mark}`);
  return found;
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  resetSupportEngagement();
  resetLinkedExemplars();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a mark draws the same gutter in the guide and in the exemplars', () => {
  const prompt = makePrompt('p-parity', [sample(5), sample(3), sample(1)]);

  it('gives mark 5 the same mark, caption, band and edge on both panels', () => {
    renderBoth(prompt, { defaultCollapsed: false });
    fireEvent.click(guideToggle());

    const guideGutter = gutterIn(screen.getByTestId('guide'), '5');
    const sampleGutter = gutterIn(screen.getByTestId('samples'), '5');
    // The gutter's text is the mark over the total, then the band beneath it.
    const band = getBandForMark(5, 6, TIER);
    expect(guideGutter.textContent).toBe(`5/6Band ${band}`);
    expect(sampleGutter.textContent).toBe(`5/6Band ${band}`);
    // The same classes, phone override included: both are a closed row whose criterion or
    // preview is always shown, so both take the narrow gutter on a phone.
    expect(sampleGutter.className).toBe(guideGutter.className);
    expect(sampleGutter.className).toContain('max-sm:w-14');
    expect(sampleGutter.style.getPropertyValue('--band-rgb')).toBe(
      guideGutter.style.getPropertyValue('--band-rgb')
    );
    expect(sampleGutter.style.getPropertyValue('--band-rgb')).toBe(getBandRgb(band));
  });

  it('gives the row the same edge and the same shape on both panels', () => {
    renderBoth(prompt, { defaultCollapsed: false });
    fireEvent.click(guideToggle());

    const guideRow = gutterIn(screen.getByTestId('guide'), '5').parentElement!;
    const sampleRow = levelOf(5).closest('[data-exemplar-row]') as HTMLElement;
    expect(guideRow.className).toContain(LADDER_ROW.split(' ')[0]);
    expect(sampleRow.className).toContain(LADDER_ROW.split(' ')[0]);
    expect(sampleRow.classList.contains(LADDER_EDGE_SHUT)).toBe(true);
    expect(guideRow.classList.contains(LADDER_EDGE_SHUT)).toBe(true);
    expect(sampleRow.className.split(' ').filter((c) => c.startsWith('rounded'))).toEqual(
      guideRow.className.split(' ').filter((c) => c.startsWith('rounded'))
    );
  });

  it('gives the two panels one header anatomy: the same title row height and icon tile', () => {
    renderBoth(prompt);
    const guideRow = guideToggle().parentElement!;
    const sampleRow = samplesToggle().parentElement!;
    expect(sampleRow.className).toContain(
      guideRow.className.split(' ').find((c) => c.startsWith('min-h-'))!
    );
    // Both are hero tiles, so both are the 40px tile.
    expect(samplesToggle().querySelector('.w-10')!.className).toBe(
      guideToggle().querySelector('.w-10')!.className
    );
  });
});

/** The guide's row for a mark: the parent of its gutter, which is the ladder row. */
const guideRowFor = (mark: string): HTMLElement =>
  gutterIn(screen.getByTestId('guide'), mark).parentElement as HTMLElement;

/** The guide's rows that are lit as linked to the open exemplar, by their gutter mark. */
const linkedGuideMarks = (): string[] =>
  Array.from(screen.getByTestId('guide').querySelectorAll<HTMLElement>('[data-linked="true"]')).map(
    (row) => row.querySelector('[class*="font-mono"]')!.firstChild!.textContent!
  );

describe('the exemplar no longer repeats the criterion; the guide lights the one it answers to', () => {
  it('draws no criterion block in the open exemplar row', () => {
    const prompt = makePrompt('p-quote', [sample(5)]);
    renderBoth(prompt, { defaultCollapsed: false });
    fireEvent.click(levelOf(5));
    expect(screen.queryByRole('group', { name: 'Marking criterion' })).toBeNull();
    expect(screen.getByTestId('samples').textContent).not.toContain('with accurate examples');
  });

  it('lights the guide row that holds the open exemplar’s mark, with a badge that says why', () => {
    const prompt = makePrompt('p-link', [sample(5), sample(3)]);
    renderBoth(prompt, { defaultCollapsed: false });
    expect(linkedGuideMarks()).toEqual([]);

    fireEvent.click(levelOf(5));
    expect(linkedGuideMarks()).toEqual(['5']);
    const row = guideRowFor('5');
    expect(row.className).toContain('ladder-linked');
    expect(within(row).getByText('Matches the sample answer you are reading')).toBeTruthy();
    // Only that row: every other row is as it was.
    expect(guideRowFor('3').className).not.toContain('ladder-linked');
    expect(screen.getAllByText('Matches the sample answer you are reading')).toHaveLength(1);
  });

  it('moves the light to the next row when the student opens another level', () => {
    renderBoth(makePrompt('p-move', [sample(5), sample(3)]), { defaultCollapsed: false });
    fireEvent.click(levelOf(5));
    fireEvent.click(levelOf(3));
    expect(linkedGuideMarks()).toEqual(['3']);
  });

  it('clears the light when the exemplar row closes', () => {
    renderBoth(makePrompt('p-clear', [sample(5)]), { defaultCollapsed: false });
    fireEvent.click(levelOf(5));
    expect(linkedGuideMarks()).toEqual(['5']);
    fireEvent.click(levelOf(5));
    expect(linkedGuideMarks()).toEqual([]);
    expect(screen.queryByText('Matches the sample answer you are reading')).toBeNull();
  });

  it('clears the light when the whole Sample Answers panel is folded', () => {
    renderBoth(makePrompt('p-fold', [sample(5)]), { defaultCollapsed: false });
    fireEvent.click(levelOf(5));
    expect(linkedGuideMarks()).toEqual(['5']);
    fireEvent.click(samplesToggle());
    expect(linkedGuideMarks()).toEqual([]);
  });

  it('lights a guide that mounts AFTER the exemplar was opened', () => {
    const prompt = makePrompt('p-late', [sample(4)]);
    render(
      <SampleAnswersAccordion
        prompt={prompt}
        onSampleAnswerGenerated={vi.fn()}
        onDeleteSampleAnswer={vi.fn()}
        onUpdateSampleAnswer={vi.fn()}
        userRole="user"
        defaultCollapsed={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^4\/6 marks/ }));
    // The guide arrives now, after the event has gone by.
    render(
      <div data-testid="guide">
        <MarkingGuidePanel prompt={prompt} userRole="user" onMarkingCriteriaChange={vi.fn()} />
      </div>
    );
    expect(linkedGuideMarks()).toEqual(['4']);
  });

  it('does not light a guide for a different question', () => {
    const open = makePrompt('p-open', [sample(4)]);
    const other = makePrompt('p-other', [sample(4)]);
    render(
      <SampleAnswersAccordion
        prompt={open}
        onSampleAnswerGenerated={vi.fn()}
        onDeleteSampleAnswer={vi.fn()}
        onUpdateSampleAnswer={vi.fn()}
        userRole="user"
        defaultCollapsed={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^4\/6 marks/ }));
    render(
      <div data-testid="guide">
        <MarkingGuidePanel prompt={other} userRole="user" onMarkingCriteriaChange={vi.fn()} />
      </div>
    );
    expect(linkedGuideMarks()).toEqual([]);
  });

  it('lights the one row of a range that holds the exemplar’s mark', () => {
    const prompt = makePrompt('p-range', [sample(4)]);
    prompt.markingCriteria = [
      '5–6 marks: Explains the membrane in detail, with a worked example',
      '3–4 marks: Describes the membrane with some accuracy',
      '1–2 marks: Identifies one feature of the membrane',
    ].join('\n');
    renderBoth(prompt, { defaultCollapsed: false });
    fireEvent.click(levelOf(4));
    const lit = screen.getByTestId('guide').querySelectorAll('[data-linked="true"]');
    expect(lit).toHaveLength(1);
    expect(lit[0].textContent).toContain('Describes the membrane with some accuracy');
  });

  it('lights nothing when the guide has no row for the level', () => {
    const prompt = makePrompt('p-none', [sample(4)]);
    prompt.markingCriteria = '6 marks: Explains the membrane in detail';
    renderBoth(prompt, { defaultCollapsed: false });
    fireEvent.click(levelOf(4));
    expect(linkedGuideMarks()).toEqual([]);
  });

  it('settles the pulse once and respects reduced motion: the ring is a state, the pulse an animation', () => {
    const css = readFileSync('index.css', 'utf8');
    expect(css).toMatch(/\.ladder-linked\s*\{[^}]*animation:\s*ladder-linked-pulse [^;]*\b1;/s);
    // The global reduced-motion rule stills every animation's duration.
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*,[^}]*animation-duration: 0\.01ms !important/s
    );
  });
});

describe('an exemplar’s "View marking criterion" takes the student to the guide’s row', () => {
  const prompt = makePrompt('p-jump', [sample(6), sample(4), sample(1)]);
  const jumpButton = (mark = 4) =>
    within(screen.getByTestId('samples')).getByRole('button', {
      name: `View marking criterion for ${mark} marks`,
    });

  it('opens the shut guide, brings the row into view and moves focus to it', () => {
    vi.useFakeTimers();
    renderBoth(prompt);
    fireEvent.click(samplesToggle());
    fireEvent.click(levelOf(4));
    expect(guideToggle().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(jumpButton());
    expect(guideToggle().getAttribute('aria-expanded')).toBe('true');

    // The guide grows over half a second, so the scroll waits for it to finish.
    expect(document.activeElement).not.toBe(guideRowFor('4'));
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(document.activeElement).toBe(guideRowFor('4'));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest',
      behavior: 'smooth',
    });
  });

  it('draws the jump once on a phone, in the row’s header, with no solid bar over the paper', () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    try {
      renderBoth(prompt);
      fireEvent.click(guideToggle());
      fireEvent.click(samplesToggle());
      fireEvent.click(levelOf(4));
      // getByRole throws on a second copy, so this also says there is only one.
      const jump = jumpButton();
      expect(jump.textContent).toBe('Criterion');
      expect(within(screen.getByTestId('samples')).queryByText('Sample answer')).toBeNull();
      fireEvent.click(jump);
      expect(document.activeElement).toBe(guideRowFor('4'));
    } finally {
      window.matchMedia = original;
    }
  });

  it('scrolls and focuses at once when the guide is already open', () => {
    renderBoth(prompt);
    fireEvent.click(guideToggle());
    fireEvent.click(samplesToggle());
    fireEvent.click(levelOf(4));
    fireEvent.click(jumpButton());
    expect(guideToggle().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(guideRowFor('4'));
    // The row it focuses is the row that is lit.
    expect(guideRowFor('4').getAttribute('data-linked')).toBe('true');
  });

  it('scrolls without animation when the student prefers reduced motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    try {
      renderBoth(prompt);
      fireEvent.click(guideToggle());
      fireEvent.click(samplesToggle());
      fireEvent.click(levelOf(4));
      fireEvent.click(jumpButton());
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
        block: 'nearest',
        behavior: 'auto',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  /** Records the inline animation of `row` each time layout is read on it during `press`. */
  const readsOf = (row: HTMLElement, press: () => void): string[] => {
    const seen: string[] = [];
    const spy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this === row) seen.push(this.style.animation);
      return 0;
    });
    try {
      press();
    } finally {
      spy.mockRestore();
    }
    return seen;
  };

  it('plays the linked pulse again when the jump brings an already-lit row into view', () => {
    renderBoth(prompt);
    fireEvent.click(guideToggle());
    fireEvent.click(samplesToggle());
    fireEvent.click(levelOf(4));
    const row = guideRowFor('4');
    expect(row.className).toContain('ladder-linked');

    const seen = readsOf(row, () => fireEvent.click(jumpButton()));
    // The animation is cleared, the layout is read so the clear takes, and the stylesheet's
    // pulse is handed back: the row starts its pulse again from the top.
    expect(seen).toContain('none');
    expect(row.style.animation).toBe('');
  });

  it('does not replay the pulse for a student who prefers reduced motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    try {
      renderBoth(prompt);
      fireEvent.click(guideToggle());
      fireEvent.click(samplesToggle());
      fireEvent.click(levelOf(4));
      const row = guideRowFor('4');
      const seen = readsOf(row, () => fireEvent.click(jumpButton()));
      expect(seen).not.toContain('none');
      expect(row.style.animation).toBe('');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('answers a request made from outside the exemplar row, by name and by mark', () => {
    renderBoth(prompt);
    fireEvent.click(guideToggle());
    act(() => requestOpenCriterion('p-jump', 4));
    expect(document.activeElement).toBe(guideRowFor('4'));
  });

  it('ignores a request for a question that is not on screen', () => {
    renderBoth(prompt);
    act(() => requestOpenCriterion('some-other-question', 4));
    expect(guideToggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(document.body);
  });

  it('leaves focus where the student has gone once the jump has been made', () => {
    renderBoth(prompt);
    fireEvent.click(guideToggle());
    act(() => requestOpenCriterion('p-jump', 4));
    const toggle = samplesToggle();
    toggle.focus();
    fireEvent.click(guideToggle());
    expect(document.activeElement).not.toBe(guideRowFor('4'));
  });
});

describe('a guide row’s "Sample answer" opens the matching level here', () => {
  const prompt = makePrompt('p-cross', [sample(6), sample(4), sample(1)]);

  it('opens the panel, the level, and focuses its disclosure, from the guide’s own control', () => {
    renderBoth(prompt);
    fireEvent.click(guideToggle());
    expect(samplesToggle().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'See the sample answer for 4 marks' }));

    expect(samplesToggle().getAttribute('aria-expanded')).toBe('true');
    expect(levelOf(4).getAttribute('aria-expanded')).toBe('true');
    expect(levelOf(6).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(levelOf(4));
  });

  it('brings the level into view, smoothly, unless the student asks for less motion', () => {
    renderBoth(prompt);
    fireEvent.click(guideToggle());
    fireEvent.click(screen.getByRole('button', { name: 'See the sample answer for 4 marks' }));
    const scroll = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
  });

  it('scrolls without animation when the student prefers reduced motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    try {
      renderBoth(prompt);
      fireEvent.click(guideToggle());
      fireEvent.click(screen.getByRole('button', { name: 'See the sample answer for 4 marks' }));
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
        block: 'nearest',
        behavior: 'auto',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('records the panel as read, as it is when the student opens it themselves', () => {
    renderBoth(prompt);
    fireEvent.click(guideToggle());
    fireEvent.click(screen.getByRole('button', { name: 'See the sample answer for 4 marks' }));
    expect(readSupportUsage('p-cross').opened).toContain('sampleAnswers');
  });

  it('opens the nearest level below a mark it has no exemplar for', () => {
    renderBoth(prompt);
    act(() => requestOpenExemplar('p-cross', 5));
    expect(levelOf(4).getAttribute('aria-expanded')).toBe('true');
    expect(samplesToggle().getAttribute('aria-expanded')).toBe('true');
  });

  it('opens the nearest level above when nothing sits below the mark', () => {
    renderBoth(prompt);
    act(() => requestOpenExemplar('p-cross', 0));
    expect(levelOf(1).getAttribute('aria-expanded')).toBe('true');
  });

  it('ignores a request for a question that is not on screen', () => {
    renderBoth(prompt);
    act(() => requestOpenExemplar('some-other-question', 4));
    expect(samplesToggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(document.body);
  });

  it('does nothing when the question has no exemplars at all', () => {
    renderBoth(makePrompt('p-empty', []));
    act(() => requestOpenExemplar('p-empty', 4));
    expect(samplesToggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('leaves focus where the student has gone once the cross-link has been acted on', () => {
    renderBoth(prompt);
    act(() => requestOpenExemplar('p-cross', 4));
    expect(document.activeElement).toBe(levelOf(4));
    // A later render with no new request does not pull focus back to the level.
    const other = samplesToggle();
    other.focus();
    fireEvent.click(levelOf(6));
    expect(document.activeElement).toBe(other);
  });
});

describe('the disclosure in a level is still a native button', () => {
  it('keeps the whole-body target the ladder names', () => {
    renderBoth(makePrompt('p-target', [sample(6)]), { defaultCollapsed: false });
    expect(levelOf(6).tagName).toBe('BUTTON');
    expect(levelOf(6).getAttribute('type')).toBe('button');
    for (const token of LADDER_DISCLOSURE.split(' ').filter((t) => t === 'p-3' || t === 'block')) {
      expect(levelOf(6).className).toContain(token);
    }
  });
});

/**
 * The three ladders, held together: the Syllabus Terms rows, the Marking Guide rows and
 * the exemplar rows. They are one design language, so a closed row of each takes the
 * same phone gutter, the same reading face, the same inset and the same stack gap, and
 * the two links between the guide and the exemplars are one token.
 */
describe('the three ladders read as one', () => {
  const renderThree = () => {
    const prompt = {
      ...makePrompt('p-three', [sample(5), sample(3)]),
      keywords: ['membrane', 'transport'],
    } as Prompt;
    return render(
      <>
        <div data-testid="terms">
          <SyllabusTermsPanel
            prompt={prompt}
            topic={undefined}
            onKeywordsChange={vi.fn()}
            isEnriching={false}
            onRegenerateKeywords={vi.fn()}
            isRegeneratingKeywords={false}
            regenerateError={null}
            onSuggestKeywords={vi.fn()}
            isSuggestingKeywords={false}
            suggestError={null}
            userRole="admin"
          />
        </div>
        <div data-testid="guide">
          <MarkingGuidePanel prompt={prompt} userRole="admin" onMarkingCriteriaChange={vi.fn()} />
        </div>
        <div data-testid="samples">
          <SampleAnswersAccordion
            prompt={prompt}
            onSampleAnswerGenerated={vi.fn()}
            onDeleteSampleAnswer={vi.fn()}
            onUpdateSampleAnswer={vi.fn()}
            userRole="admin"
            defaultCollapsed={false}
          />
        </div>
      </>
    );
  };

  /** The tokens of a class string, as a set, so a test can ask for each one. */
  const tokens = (el: Element): string[] => (el.getAttribute('class') ?? '').split(/\s+/);

  it('gives a closed row of every panel the same narrow gutter on a phone', () => {
    renderThree();
    const termsGutters = Array.from(
      screen.getByTestId('terms').querySelectorAll<HTMLElement>('.border-r')
    ).filter((el) => el.className.includes('w-[4.5rem]'));
    expect(termsGutters.length).toBeGreaterThan(0);
    const guideGutter = gutterIn(screen.getByTestId('guide'), '5');
    const sampleGutter = gutterIn(screen.getByTestId('samples'), '5');
    for (const gutter of [...termsGutters, guideGutter, sampleGutter]) {
      expect(tokens(gutter)).toContain('max-sm:w-14');
      expect(tokens(gutter)).not.toContain('max-sm:w-1');
      expect(tokens(gutter)).toContain('w-[4.5rem]');
    }
  });

  it('sets a criterion and an exemplar’s preview in the same reading face', () => {
    renderThree();
    const criterion = gutterIn(
      screen.getByTestId('guide'),
      '6'
    ).nextElementSibling!.querySelector<HTMLElement>('.font-serif')!;
    const preview = screen.getByTestId('samples').querySelector<HTMLElement>('.line-clamp-2')!;
    expect(criterion.className).toContain(LADDER_READING);
    for (const token of LADDER_READING.split(' ')) {
      expect(tokens(preview), `the preview lost \`${token}\``).toContain(token);
    }
  });

  it('gives a guide row and an exemplar row the same inset from the gutter on a phone', () => {
    renderThree();
    const guideBody = gutterIn(screen.getByTestId('guide'), '6').nextElementSibling!;
    expect(guideBody.className).toContain(LADDER_BODY);
    expect(guideBody.className).toContain(LADDER_ROW_PHONE_INSET);
    const sampleDisclosure = levelOf(5);
    expect(sampleDisclosure.className).toContain(LADDER_ROW_PHONE_INSET);
  });

  it('stacks the rows of every panel with the one gap', () => {
    renderThree();
    const termsStack = screen
      .getByTestId('terms')
      .querySelector<HTMLElement>(`.${LADDER_STACK.split(' ')[0]}`);
    expect(termsStack).not.toBeNull();
    expect(termsStack!.className).toContain(LADDER_STACK);
    expect(
      screen.getByTestId('guide').querySelector(`.${LADDER_STACK.split(' ')[0]}`)!.className
    ).toContain(LADDER_STACK);
    expect(
      screen.getByTestId('samples').querySelector(`.${LADDER_STACK.split(' ')[0]}`)!.className
    ).toContain(LADDER_STACK);
  });

  it('draws a guide’s "Sample answer" and an exemplar’s "View marking criterion" as one link', () => {
    renderThree();
    const modelAnswer = within(screen.getByTestId('guide')).getByRole('button', {
      name: /^See the sample answer for 5 marks/,
    });
    expect(tokens(modelAnswer)).toEqual(expect.arrayContaining(LADDER_LINK.split(' ')));
    // The exemplar's link lives on the open paper, so open the level to reach it.
    fireEvent.click(levelOf(5));
    const criterion = within(screen.getByTestId('samples')).getByRole('button', {
      name: /^View marking criterion for 5 marks/,
    });
    expect(tokens(criterion)).toEqual(expect.arrayContaining(LADDER_LINK.split(' ')));
  });

  it('gives every toolbar tool a 44px phone target, the AI one as a plain icon', () => {
    renderThree();
    const aiDraft = within(screen.getByTestId('guide')).getByRole('button', { name: /^AI Draft/ });
    expect(tokens(aiDraft)).toContain('min-h-11');
    expect(tokens(aiDraft)).toContain('min-w-11');
    // The word is hidden on a phone and kept for a screen reader.
    expect(aiDraft.querySelector('.max-sm\\:sr-only')).not.toBeNull();
    const edit = within(screen.getByTestId('guide')).getByRole('button', { name: 'Edit criteria' });
    expect(tokens(edit)).toContain('min-h-11');
    expect(tokens(edit)).toContain('min-w-11');
    const add = within(screen.getByTestId('terms')).getByRole('button', { name: 'Add term' });
    expect(tokens(add)).toContain('min-w-11');
    expect(tokens(add)).toContain('min-h-11');
  });
});
