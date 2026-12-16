import { describe, it, expect, vi, beforeEach } from 'vitest';

// A recording stand-in for the jsPDF engine. It keeps every line drawn, the page
// each one sits on, and every string of text, so the tests can check the sheet's
// shape without a real PDF renderer.
const engine = vi.hoisted(() => {
  const created: Array<{
    pages: number;
    current: number;
    lines: Array<{ page: number; y: number; colour: number[]; width: number }>;
    texts: Array<{ page: number; text: string }>;
    saved: string | null;
    rects: Array<{ page: number; y: number }>;
  }> = [];

  class FakeJsPdf {
    pages = 1;
    current = 1;
    lines: Array<{ page: number; y: number; colour: number[]; width: number }> = [];
    texts: Array<{ page: number; text: string }> = [];
    saved: string | null = null;
    rects: Array<{ page: number; y: number }> = [];
    private colour: number[] = [0, 0, 0];
    private width = 0.2;

    constructor() {
      created.push(this);
      // Drawing calls the sheet does not check (the brand mark, fills, shapes)
      // are accepted as no-ops, so only the lines, text and pages are recorded.
      return new Proxy(this, {
        get(target, prop, receiver) {
          if (prop in target) return Reflect.get(target, prop, receiver);
          return () => undefined;
        },
      }) as unknown as FakeJsPdf;
    }
    addPage() {
      this.pages += 1;
      this.current = this.pages;
    }
    setPage(n: number) {
      this.current = n;
      return this;
    }
    setDrawColor(r: number, g?: number, b?: number) {
      this.colour = g === undefined ? [r, r, r] : [r, g, b ?? g];
    }
    setLineWidth(w: number) {
      this.width = w;
    }
    line(_x1: number, y1: number) {
      this.lines.push({ page: this.current, y: y1, colour: this.colour, width: this.width });
    }
    rect(_x: number, y: number) {
      this.rects.push({ page: this.current, y });
    }
    text(t: string | string[]) {
      const value = Array.isArray(t) ? t.join(' ') : String(t);
      this.texts.push({ page: this.current, text: value });
    }
    splitTextToSize(text: string, width: number) {
      const per = Math.max(10, Math.floor(width / 2));
      const out: string[] = [];
      for (let i = 0; i < text.length; i += per) out.push(text.slice(i, i + per));
      return out.length ? out : [''];
    }
    getTextWidth(t: string) {
      return t.length * 1.8;
    }
    setFont() {}
    setFontSize() {}
    setTextColor() {}
    setLineDashPattern() {}
    setProperties() {}
    addFileToVFS() {}
    addFont() {}
    save(name: string) {
      this.saved = name;
    }
  }
  return { created, FakeJsPdf };
});

vi.mock('../../pdf/fontLoader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../pdf/fontLoader')>();
  return {
    ...actual,
    loadJsPdf: async () => engine.FakeJsPdf,
    loadInterFont: async () => false,
  };
});

import { getCommandTermInfo } from '../../data/commandTerms';
import { parseMarkingCriteria } from '../../utils/markingGuideParse';
import {
  answerLinesFor,
  exportWritingPromptPdf,
  guidanceFor,
  writingPromptFilename,
  ANSWER_PITCH_MM,
  WORDS_PER_LINE,
} from '../../pdf/exportWritingPrompt';

const WRITE_RULE = [140, 140, 140];
const LONG_SCENARIO = Array.from(
  { length: 60 },
  (_, i) => `Paragraph ${i + 1} of the stimulus.`
).join(' ');

const lastDoc = () => engine.created[engine.created.length - 1];
/** The answer rules: writing-rule grey, thin, and not the head's heavy rule. */
const answerRules = () =>
  lastDoc().lines.filter((l) => l.colour.join() === WRITE_RULE.join() && l.width === 0.2);

beforeEach(() => {
  engine.created.length = 0;
});

describe('answerLinesFor', () => {
  it('sizes the ruled rows from the full-mark word range, with a floor for one mark', () => {
    // getFullMarkWordRange: 1 mark 1-10, 2 marks 15-40, 3 marks 40-80, 10 marks 320-450.
    expect(answerLinesFor(1)).toBe(3);
    expect(answerLinesFor(2)).toBe(Math.ceil(40 / WORDS_PER_LINE));
    expect(answerLinesFor(3)).toBe(Math.ceil(80 / WORDS_PER_LINE));
    expect(answerLinesFor(10)).toBe(Math.ceil(450 / WORDS_PER_LINE));
  });

  it('keeps growing past ten marks at the 10-mark rate', () => {
    expect(answerLinesFor(20)).toBe(Math.ceil((20 * 45) / WORDS_PER_LINE));
    expect(answerLinesFor(20)).toBeGreaterThan(answerLinesFor(10));
  });

  it('never gives less space as the marks rise', () => {
    for (let m = 1; m < 20; m++) {
      expect(answerLinesFor(m + 1)).toBeGreaterThanOrEqual(answerLinesFor(m));
    }
  });
});

describe('guidanceFor', () => {
  it('states the word range and a whole-minute time, as the question card does', () => {
    const g = guidanceFor(6, 'EXPLAIN');
    expect([g.minWords, g.maxWords]).toEqual([140, 220]);
    expect(Number.isInteger(g.minutes)).toBe(true);
    expect(g.minutes).toBeGreaterThanOrEqual(1);
  });
});

describe('writingPromptFilename', () => {
  it('names the file by verb and marks', () => {
    expect(
      writingPromptFilename({ question: 'q', verb: 'CRITICALLY ANALYSE', totalMarks: 20 })
    ).toBe('HSC-Writing-Prompt-CRITICALLY-ANALYSE-20-marks');
  });
});

describe('exportWritingPromptPdf', () => {
  const short = {
    question: 'Explain why the sky is blue.',
    verb: 'EXPLAIN' as const,
    totalMarks: 2,
  };

  it('prints a short prompt as a front with the rows its marks call for, and a reverse', async () => {
    const result = await exportWritingPromptPdf({
      prompt: short,
      onToast: vi.fn(),
      showFields: false,
    });

    expect(result.pages).toBe(2);
    expect(lastDoc().pages).toBe(2);
    // The reverse's own head has one writing-grey hairline, as every page after the first does.
    expect(answerRules()).toHaveLength(answerLinesFor(2) + (result.pages - 1));
    expect(answerRules().filter((l) => l.page === 1)).toHaveLength(answerLinesFor(2));
    expect(lastDoc().saved).toBe('HSC-Writing-Prompt-EXPLAIN-2-marks.pdf');
  });

  it('spaces the answer rules on the 8 mm pitch', async () => {
    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), showFields: false });
    const ys = answerRules()
      .filter((l) => l.page === 1)
      .map((l) => l.y);
    for (let i = 1; i < ys.length; i++) {
      expect(ys[i] - ys[i - 1]).toBeCloseTo(ANSWER_PITCH_MM, 5);
    }
  });

  it('carries a long answer onto further pages, each with its own footer', async () => {
    const big = {
      question: 'Discuss the role of the state.',
      verb: 'DISCUSS' as const,
      totalMarks: 20,
    };
    const result = await exportWritingPromptPdf({
      prompt: big,
      onToast: vi.fn(),
      showFields: false,
    });

    expect(result.pages).toBeGreaterThan(2);
    const texts = lastDoc().texts.map((t) => t.text);
    for (let p = 1; p <= result.pages; p++) {
      expect(texts).toContain(`Page ${p} of ${result.pages}`);
    }
    // Every ruled row is drawn, plus one running-head rule on each continuation page.
    expect(answerRules()).toHaveLength(answerLinesFor(20) + (result.pages - 1));
  });

  it('prints the stimulus before the answer space', async () => {
    const withScenario = {
      question: 'Evaluate the scenario.',
      verb: 'EVALUATE' as const,
      totalMarks: 8,
      scenario: LONG_SCENARIO,
    };
    const result = await exportWritingPromptPdf({
      prompt: withScenario,
      onToast: vi.fn(),
      showFields: false,
    });
    const texts = lastDoc().texts.map((t) => t.text);

    expect(texts.some((t) => t.includes('Paragraph 1 of the stimulus.'))).toBe(true);
    expect(texts.indexOf('SCENARIO')).toBeGreaterThanOrEqual(0);
    expect(texts.indexOf('SCENARIO')).toBeLessThan(texts.indexOf('ANSWER'));
    expect(result.pages).toBeGreaterThan(1);
  });

  it('adds the Name / Class / Date fill-ins to the first page only when asked', async () => {
    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), showFields: true });
    const withFields = lastDoc().texts.map((t) => t.text);
    expect(withFields).toEqual(expect.arrayContaining(['Name:', 'Class:', 'Date:']));

    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), showFields: false });
    const without = lastDoc().texts.map((t) => t.text);
    expect(without).not.toContain('Name:');
  });

  it('draws onto Letter when asked, with the same answer space', async () => {
    const result = await exportWritingPromptPdf({
      prompt: short,
      pageSize: 'letter',
      onToast: vi.fn(),
      showFields: false,
    });
    expect(result.pages).toBe(2);
    expect(answerRules().filter((l) => l.page === 1)).toHaveLength(answerLinesFor(2));
  });

  it('puts the stored marking ladder and key terms on the reverse of page 1, each with a tick box', async () => {
    const withLadder = {
      question: 'Explain why the sky is blue.',
      verb: 'EXPLAIN' as const,
      totalMarks: 6,
      markingCriteria:
        '6 marks: Explains the mechanism fully, with evidence.\n4 marks: Explains the mechanism with one link.\n2 marks: Names scattering.',
      keywords: ['Rayleigh scattering', 'wavelength'],
    };
    const result = await exportWritingPromptPdf({
      prompt: withLadder,
      onToast: vi.fn(),
      showFields: false,
    });
    const doc = lastDoc();
    const onReverse = (text: string) => doc.texts.some((t) => t.text === text && t.page === 2);

    expect(result.pages).toBe(2);
    // The built-in font fallback changes the middle dot, so match the words, not the dot.
    expect(
      doc.texts.some(
        (t) =>
          t.page === 2 &&
          t.text.startsWith('Back of page 1') &&
          t.text.includes('EXPLAIN') &&
          t.text.includes('6 marks')
      )
    ).toBe(true);
    expect(onReverse('MARKING LADDER')).toBe(true);
    expect(onReverse('SYLLABUS KEY TERMS')).toBe(true);
    expect(onReverse('Rayleigh scattering')).toBe(true);
    expect(onReverse('wavelength')).toBe(true);
    expect(doc.texts.some((t) => t.text.includes('Explains the mechanism fully'))).toBe(true);

    // One tick box per stored ladder row and one per key term, all on the reverse.
    const ladder = parseMarkingCriteria(
      withLadder.markingCriteria,
      withLadder.totalMarks,
      getCommandTermInfo(withLadder.verb).tier
    );
    expect(ladder.length).toBeGreaterThan(0);
    // The footer's brand mark also draws rectangles, below the body; only those above the footer count.
    const bodyBoxes = (page: number) => doc.rects.filter((r) => r.page === page && r.y < 275);
    expect(bodyBoxes(2)).toHaveLength(ladder.length + withLadder.keywords.length);
    expect(bodyBoxes(1)).toHaveLength(0);
  });

  it('says so on the reverse when no ladder or key terms are stored', async () => {
    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), showFields: false });
    const texts = lastDoc().texts.map((t) => t.text);

    expect(texts).toContain('No marking ladder is stored for this question.');
    expect(texts).toContain('No key terms are stored for this question.');
  });
});
