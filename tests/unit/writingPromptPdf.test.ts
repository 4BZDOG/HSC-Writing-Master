import { describe, it, expect, vi, beforeEach } from 'vitest';

// A recording stand-in for the jsPDF engine. It keeps every line drawn, the page
// each one sits on, and every string of text, so the tests can check the sheet's
// shape without a real PDF renderer.
const engine = vi.hoisted(() => {
  const created: Array<{
    pages: number;
    current: number;
    lines: Array<{ page: number; y: number; colour: number[]; width: number }>;
    texts: Array<{ page: number; y: number; text: string }>;
    saved: string | null;
    rects: Array<{ page: number; y: number; style?: string }>;
    links: Array<{ page: number; url: string }>;
    images: Array<{ page: number; x: number; y: number; w: number; h: number; data: string }>;
  }> = [];

  class FakeJsPdf {
    pages = 1;
    current = 1;
    // The display-heading helper reads the page height from the engine's internals.
    internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
    // The display heading is sheared with a transform matrix, which the engine builds with `new`.
    Matrix = class {};
    lines: Array<{ page: number; y: number; colour: number[]; width: number }> = [];
    texts: Array<{ page: number; y: number; text: string }> = [];
    saved: string | null = null;
    rects: Array<{ page: number; y: number; style?: string }> = [];
    links: Array<{ page: number; url: string }> = [];
    images: Array<{ page: number; x: number; y: number; w: number; h: number; data: string }> = [];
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
    addImage(data: string, _format: string, x: number, y: number, w: number, h: number) {
      this.images.push({ page: this.current, x, y, w, h, data });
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
    rect(_x: number, y: number, _w: number, _h: number, style?: string) {
      this.rects.push({ page: this.current, y, style });
    }
    link(_x: number, _y: number, _w: number, _h: number, options: { url: string }) {
      this.links.push({ page: this.current, url: options.url });
    }
    text(t: string | string[], _x: number, y: number) {
      const value = Array.isArray(t) ? t.join(' ') : String(t);
      this.texts.push({ page: this.current, y, text: value });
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
import { bandRgb } from '../../pdf/brand';
import { parseMarkingCriteria } from '../../utils/markingGuideParse';
import {
  answerLinesFor,
  displayUrl,
  exportWritingPromptPdf,
  fieldValuesFor,
  fitCrumbs,
  guidanceFor,
  howToAnswerFor,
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
/** The baseline of a label, on a page: the response and feedback rules sit below their labels. */
const labelY = (page: number, text: string) =>
  lastDoc().texts.find((t) => t.page === page && t.text === text)?.y ?? Infinity;

/** The page the marking starts on. It is always the last page, under its own head. */
const markingPage = () =>
  lastDoc().texts.find((t) => t.text === 'MARKING LADDER')?.page ?? Infinity;

/**
 * The writing rules of the response: page 1 below its label, then every page of
 * ruled lines before the marking. A page's head hairline sits at the top of it.
 */
const answerRules = () =>
  lastDoc().lines.filter((l) => {
    if (l.colour.join() !== WRITE_RULE.join() || l.width !== 0.2) return false;
    if (l.page === 1) return l.y > labelY(1, 'YOUR RESPONSE');
    if (l.page < markingPage()) return l.y > 15;
    return false;
  });
/** The feedback's ruled lines, below the feedback label on the marking page. */
const feedbackRules = () =>
  lastDoc().lines.filter(
    (l) =>
      l.page === markingPage() &&
      l.colour.join() === WRITE_RULE.join() &&
      l.width === 0.2 &&
      l.y > labelY(markingPage(), 'FEEDBACK')
  );
/** Full ruled rows on a page of lines, below its running head. */
const FULL_PAGE_ROWS = Math.floor((297 - 10 - 14 - 19) / ANSWER_PITCH_MM);
/** A body tick box: a stroked square above the footer, not a section bar or the brand mark. */
const tickBoxes = (page: number) =>
  lastDoc().rects.filter((r) => r.page === page && r.y < 275 && r.style === undefined);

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

describe('fitCrumbs', () => {
  const measure = (text: string) => text.length;
  const SEP = 5; // '  \u203a  '

  it('keeps every part whole when the line has room', () => {
    expect(fitCrumbs(['Course', 'Topic', 'Dot point'], 100, measure)).toEqual([
      'Course',
      'Topic',
      'Dot point',
    ]);
  });

  it('shortens the longest part word by word, never the course, to one line', () => {
    const parts = [
      'Software Engineering',
      'Secure software architecture',
      'Apply methods to improve code efficiency, readability and maintainability',
    ];
    const max = 80;
    const fitted = fitCrumbs(parts, max, measure);
    expect(fitted).toHaveLength(3);
    expect(fitted[0]).toBe('Software Engineering');
    expect(fitted.join('').length + SEP * 2).toBeLessThanOrEqual(max);
    // The dot point keeps its opening words and says it was cut.
    expect(fitted[2].startsWith('Apply methods')).toBe(true);
    expect(fitted[2].endsWith('\u2026')).toBe(true);
    // No trailing comma before the ellipsis.
    expect(fitted.some((part) => /,\u2026$/.test(part))).toBe(false);
  });

  it('clips by characters only when no part has a word left to give', () => {
    const fitted = fitCrumbs(['Course', 'Supercalifragilisticexpialidocious'], 20, measure);
    expect(fitted.join('').length + SEP).toBeLessThanOrEqual(20);
  });
});

describe('howToAnswerFor', () => {
  it("gives EXPLAIN's NESA meaning, its method and the words that carry it", () => {
    const guide = howToAnswerFor({ verb: 'EXPLAIN', totalMarks: 6 });
    expect(guide.term).toBe('EXPLAIN');
    expect(guide.definition).toMatch(/cause and effect/);
    expect(guide.steps.length).toBeGreaterThan(0);
    expect(guide.words).toContain('because');
    expect(guide.fullMark.length).toBeGreaterThan(0);
    expect(guide.band).toBeGreaterThanOrEqual(1);
  });
});

describe('fieldValuesFor', () => {
  it("fills a student's name and the date, and leaves a teacher's sheet blank", () => {
    expect(fieldValuesFor({ name: 'Sam Lee', role: 'student' }, '17 Dec 2026')).toEqual({
      Name: 'Sam Lee',
      Date: '17 Dec 2026',
    });
    expect(fieldValuesFor({ name: 'Mr Forbes', role: 'teacher' }, '17 Dec 2026')).toEqual({});
    expect(fieldValuesFor(undefined, '17 Dec 2026')).toEqual({});
  });
});

describe('displayUrl', () => {
  it('drops the scheme and the query', () => {
    expect(displayUrl('https://example.org/app/?assign=a,b')).toBe('example.org/app');
  });
});

describe('exportWritingPromptPdf', () => {
  const short = {
    question: 'Explain why the sky is blue.',
    verb: 'EXPLAIN' as const,
    totalMarks: 2,
  };

  it('prints a short answer as the response on page 1, then the marking on its own page', async () => {
    const result = await exportWritingPromptPdf({
      prompt: short,
      onToast: vi.fn(),
      showFields: false,
    });

    expect(result.pages).toBe(2);
    expect(lastDoc().pages).toBe(2);
    expect(answerRules().filter((l) => l.page === 1)).toHaveLength(answerLinesFor(2));
    // A short answer needs no lines page: the marking follows the response directly.
    expect(markingPage()).toBe(2);
    expect(answerRules().filter((l) => l.page === 2)).toHaveLength(0);
    expect(feedbackRules().length).toBeGreaterThan(3);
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

  it('runs a longer answer over full pages of lines, with the marking last', async () => {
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
    // Page 1 takes the rows its marks call for, as far as it reaches; the lines after
    // it fill whole pages, so together they cover every row the marks need.
    const onPageOne = answerRules().filter((l) => l.page === 1).length;
    const afterwards = answerRules().filter((l) => l.page > 1).length;
    expect(onPageOne).toBeGreaterThan(0);
    expect(onPageOne).toBeLessThanOrEqual(answerLinesFor(20));
    expect(onPageOne + afterwards).toBeGreaterThanOrEqual(answerLinesFor(20));
    expect(onPageOne + afterwards - answerLinesFor(20)).toBeLessThan(FULL_PAGE_ROWS);
    for (let p = 2; p < markingPage(); p++) {
      expect(answerRules().filter((l) => l.page === p)).toHaveLength(FULL_PAGE_ROWS);
    }
    // The marking comes last, on its own page.
    expect(markingPage()).toBe(result.pages);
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
    expect(texts.indexOf('SCENARIO')).toBeLessThan(texts.indexOf('YOUR RESPONSE'));
    expect(result.pages).toBeGreaterThan(1);
  });

  it('draws a shipped figure under the scenario, centred and in proportion', async () => {
    const withFigure = {
      question: 'Describe the trend shown in the graph.',
      verb: 'DESCRIBE' as const,
      totalMarks: 3,
      scenario: 'Hypothetical: A graph shows the concentration over time.',
    };
    await exportWritingPromptPdf({
      prompt: withFigure,
      figure: { dataUrl: 'data:image/png;base64,AAAA', width: 1000, height: 500, alt: 'A graph' },
      onToast: vi.fn(),
      showFields: false,
    });
    const [image] = lastDoc().images;
    expect(image).toBeTruthy();
    expect(image.data).toBe('data:image/png;base64,AAAA');
    expect(image.page).toBe(1);
    expect(image.h / image.w).toBeCloseTo(0.5, 5);
    expect(image.x + image.w / 2).toBeCloseTo(105, 1); // centred on an A4 page
    const texts = lastDoc().texts.map((t) => t.text);
    expect(texts.indexOf('SCENARIO')).toBeLessThan(texts.indexOf('YOUR RESPONSE'));
  });

  it('prints without a figure when none is given', async () => {
    await exportWritingPromptPdf({
      prompt: { question: 'Describe.', verb: 'DESCRIBE' as const, totalMarks: 3 },
      onToast: vi.fn(),
      showFields: false,
    });
    expect(lastDoc().images).toHaveLength(0);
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

  it('puts the stored marking ladder and key terms on their own page, last, each with a tick box', async () => {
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
    const onMarking = (text: string) =>
      doc.texts.some((t) => t.text === text && t.page === markingPage());

    // The how-to-answer panel and twenty ruled lines run the response on to page 2.
    expect(result.pages).toBe(3);
    expect(markingPage()).toBe(result.pages);
    // The built-in font fallback changes the middle dot, so match the words, not the dot.
    expect(
      doc.texts.some(
        (t) =>
          t.page === markingPage() &&
          t.text.startsWith('Marking') &&
          t.text.includes('EXPLAIN') &&
          t.text.includes('6 marks')
      )
    ).toBe(true);
    expect(onMarking('MARKING LADDER')).toBe(true);
    expect(onMarking('SYLLABUS KEY TERMS')).toBe(true);
    expect(onMarking('Rayleigh scattering')).toBe(true);
    expect(onMarking('wavelength')).toBe(true);
    expect(doc.texts.some((t) => t.text.includes('Explains the mechanism fully'))).toBe(true);

    // One tick box per stored ladder row and one per key term, all on the marking page.
    const ladder = parseMarkingCriteria(
      withLadder.markingCriteria,
      withLadder.totalMarks,
      getCommandTermInfo(withLadder.verb).tier
    );
    expect(ladder.length).toBeGreaterThan(0);
    // The footer's brand mark also draws rectangles, below the body; only those above the footer count.
    expect(tickBoxes(markingPage())).toHaveLength(ladder.length + withLadder.keywords.length);
    expect(tickBoxes(1)).toHaveLength(0);
  });

  it('says so on the marking page when no ladder or key terms are stored', async () => {
    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), showFields: false });
    const texts = lastDoc().texts.map((t) => t.text);

    expect(texts).toContain('No marking ladder is stored for this question.');
    expect(texts).toContain('No key terms are stored for this question.');
  });

  it('sets the course, its year and the syllabus path on the first page', async () => {
    await exportWritingPromptPdf({
      prompt: short,
      course: 'Software Engineering',
      courseYear: 'Year 11',
      path: ['Software development', 'Programming', 'Iterative development'],
      onToast: vi.fn(),
      showFields: false,
    });
    const page1 = lastDoc()
      .texts.filter((t) => t.page === 1)
      .map((t) => t.text);
    expect(page1).toContain('Software Engineering');
    expect(page1.some((t) => t.includes('Year 11'))).toBe(true);
    expect(page1.some((t) => t.includes('Iterative development'))).toBe(true);
    // The course also heads the marking page, so it reads on its own.
    expect(lastDoc().texts.some((t) => t.page === 2 && t.text === 'Software Engineering')).toBe(
      true
    );
  });

  it('names the course in a running head, when there is one', async () => {
    await exportWritingPromptPdf({
      prompt: short,
      course: 'Software Engineering',
      onToast: vi.fn(),
      showFields: false,
    });
    const texts = lastDoc().texts.map((t) => t.text);
    expect(texts.filter((t) => t === 'Software Engineering')).toHaveLength(2);
  });

  it("draws the masthead rule and the tier label bars in the verb's tier colour", async () => {
    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), showFields: false });
    const tierColour = bandRgb(getCommandTermInfo(short.verb).tier).join();
    const onPageOne = lastDoc().lines.filter(
      (l) => l.page === 1 && l.colour.join() === tierColour && l.width === 0.6
    );
    expect(onPageOne).toHaveLength(1);
  });

  it('shows the full-mark length and suggested time as stat values on the first page', async () => {
    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), showFields: false });
    const page1 = lastDoc()
      .texts.filter((t) => t.page === 1)
      .map((t) => t.text);
    expect(page1).toContain('Marks');
    expect(page1).toContain('2');
    expect(page1.some((t) => t.includes('words') && t.includes('15'))).toBe(true);
    expect(page1.some((t) => t.startsWith('about ') && t.endsWith('min'))).toBe(true);
  });
  it("prints a signed-in student's name and the date on their sheet", async () => {
    await exportWritingPromptPdf({
      prompt: short,
      onToast: vi.fn(),
      printedBy: { name: 'Sam Lee', role: 'student' },
    });
    const page1 = lastDoc().texts.filter((t) => t.page === 1);
    expect(page1.some((t) => t.text === 'Sam Lee')).toBe(true);
  });

  it('names a signed-in teacher as the person who set the sheet', async () => {
    await exportWritingPromptPdf({
      prompt: short,
      onToast: vi.fn(),
      printedBy: { name: 'Mr Forbes', role: 'teacher' },
    });
    const page1 = lastDoc().texts.filter((t) => t.page === 1);
    expect(page1.some((t) => t.text.startsWith('Set by Mr Forbes'))).toBe(true);
    expect(page1.some((t) => t.text === 'Mr Forbes')).toBe(false);
  });

  it('heroes the question with the verb and its syllabus terms in bold', async () => {
    await exportWritingPromptPdf({
      prompt: {
        question: 'Explain how caching improves response time.',
        verb: 'EXPLAIN',
        totalMarks: 4,
        keywords: ['caching'],
      },
      onToast: vi.fn(),
      showFields: false,
    });
    const page1 = lastDoc()
      .texts.filter((t) => t.page === 1)
      .map((t) => t.text);
    // Rich lines draw each run on its own, so the bold terms arrive as their own strings.
    expect(page1).toContain('caching');
    expect(page1.some((t) => t.startsWith('HOW TO ANSWER'))).toBe(true);
  });

  it('links the marking page to the question for live marking', async () => {
    const url = 'https://example.org/app/?assign=c,t,s,d,p';
    await exportWritingPromptPdf({ prompt: short, onToast: vi.fn(), liveUrl: url });
    const doc = lastDoc();
    expect(doc.links).toEqual([{ page: markingPage(), url }]);
    expect(doc.texts.some((t) => t.page === markingPage() && t.text === 'example.org/app')).toBe(
      true
    );
  });

  it('lists what markers look for and the common mistakes on the marking page', async () => {
    await exportWritingPromptPdf({
      prompt: {
        ...short,
        markerNotes: ['Links cause to effect.'],
        commonStudentErrors: ['Lists facts.'],
      },
      onToast: vi.fn(),
    });
    const onMarking = lastDoc()
      .texts.filter((t) => t.page === markingPage())
      .map((t) => t.text);
    expect(onMarking).toContain('WHAT MARKERS LOOK FOR');
    expect(onMarking).toContain('COMMON MISTAKES');
    expect(onMarking).toContain('Links cause to effect.');
    expect(onMarking).toContain('Lists facts.');
  });
});
