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
  }> = [];

  class FakeJsPdf {
    pages = 1;
    current = 1;
    lines: Array<{ page: number; y: number; colour: number[]; width: number }> = [];
    texts: Array<{ page: number; text: string }> = [];
    saved: string | null = null;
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

  it('prints a short prompt on one page with the rows its marks call for', async () => {
    const result = await exportWritingPromptPdf({
      prompt: short,
      onToast: vi.fn(),
      showFields: false,
    });

    expect(result.pages).toBe(1);
    expect(lastDoc().pages).toBe(1);
    expect(answerRules()).toHaveLength(answerLinesFor(2));
    expect(lastDoc().saved).toBe('HSC-Writing-Prompt-EXPLAIN-2-marks.pdf');
  });

  it('spaces the answer rules on the 8 mm pitch', async () => {
    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), showFields: false });
    const ys = answerRules().map((l) => l.y);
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
    expect(result.pages).toBe(1);
    expect(answerRules()).toHaveLength(answerLinesFor(2));
  });
});
