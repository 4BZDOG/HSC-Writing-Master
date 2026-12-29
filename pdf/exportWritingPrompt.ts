// pdf/exportWritingPrompt.ts
//
// A printable writing prompt. Page 1 carries the question, its scenario and the
// student's ruled response space, sized to the marks. A longer answer carries on
// over full pages of ruled lines. The marking always comes last, on its own page.
// Every page is drawn in the product's letterhead (the brand mark, the band strip)
// and the verb's tier colour, so a printed sheet reads as the same product as the
// screen.
//
// Page 1, top to bottom:
//   - the letterhead, closed by the band strip;
//   - the syllabus breadcrumb, across the full width on ONE line, shortened word by
//     word from its longest part (`fitCrumbs`) rather than wrapped;
//   - the masthead: the command verb in the display voice, its NESA meaning beneath,
//     and the Name / Class / Date fill-ins on the right (a signed-in student's name
//     and the date are filled in already);
//   - the question as the hero, large, with its command verb and syllabus terms in
//     bold, the way the question card emphasises them on screen;
//   - the stat strip: marks, full-mark length, suggested time and the top band;
//   - how to answer: the verb's method, linking words and what a full-mark answer
//     holds, from the same command-term data the "How to answer" card reads;
//   - the scenario, then the response.
//
// The marking page holds the marker's result boxes, a code that opens this
// question in the app for live marking, the stored marking ladder (each row with
// the band it earns), the syllabus key terms, what markers look for and the common
// mistakes, then a ruled space for feedback. Everything on it is stored on the
// question, so printing needs no AI call. The per-criterion breakdown in the app's
// feedback is written by the marker model for each answer, so it is not printed.
//
// The print rules are the ones the Maths, Puzzle and Sudoku sheets follow:
//   - rules are grey enough to survive a greyscale laser, and the text is ink
//     black or secondary grey at 4.5:1 or better;
//   - band colours are fills; band text takes the ink step (`bandInkColor`);
//   - writing rules sit on an 8 mm pitch, the pitch the maths worksheets use for
//     working, so a pen has room between them.
//
// The response space comes from the marks. A full-mark answer's upper word count
// (`getFullMarkWordRange`) is divided by the words a line of handwriting holds,
// so a 2-mark answer gets a few lines.

import { ADAPTED_NOTE, PAST_HSC_CREDIT, isAdaptedPastQuestion } from '../utils/pastHscCredit';
import { isOwnTextWording } from '../utils/ownTextAnswer';
import qrcode from 'qrcode-generator';
import {
  getFullMarkWordRange,
  getPromptTermInfo,
  getRecommendedTime,
  getStructureExpectation,
} from '../data/commandTerms';
import type { Prompt } from '../types';
import { normalizeContent, toText } from './text';
import {
  isBandLabelled,
  parseMarkingCriteria,
  questionCeilingBand,
} from '../utils/markingGuideParse';
import {
  collectStrategyDetail,
  displayStepText,
  groupStrategyMoves,
  parseStrategyTip,
  splitMethodMoves,
} from '../utils/strategyTip';
import { withIndefiniteArticle } from '../utils/grammar';
import { FONT_FAMILY, FontSource, loadInterFont, loadJsPdf } from './fontLoader';
import { bandRgb, drawBrandStrip } from './brand';
import { bandInkColor } from './buildBlocks';
import { parseInlineSpans, spansToText } from './inline';
import { wrapRich } from './wrapRich';
import {
  createMeasurer,
  drawDisplayLine,
  drawFields,
  drawFooter,
  drawLetterhead,
  drawLines,
  FieldValues,
  HELVETICA,
  measureDisplayLine,
  TextStyleCtx,
  tint,
} from './helpers';
import {
  formatDate,
  makeExportId,
  PdfExportError,
  repaint,
  sanitizeFilename,
  STAGE_MESSAGE,
} from './exportEvaluation';
import { domToast } from './toast';
import {
  FontStyle,
  InlineSpan,
  JsPdfLike,
  LETTERHEAD,
  MM_PER_PT,
  PAGE_DIMENSIONS,
  PAGE_MARGIN_MM,
  PageSizeName,
  ProgressFn,
  ToastFn,
} from './types';

/** Writing-rule pitch (mm), the same as the worksheets' working lines. */
export const ANSWER_PITCH_MM = 8;
/**
 * Handwritten words that fit on one 190 mm ruled line at the pitch above. School
 * handwriting runs about 3 mm a character, roughly 17 mm a word, so a full line
 * holds about ten words.
 */
export const WORDS_PER_LINE = 10;
/** The fewest ruled lines, so a one-mark answer still has room to write. */
export const MIN_ANSWER_LINES = 3;

/** Space kept clear above the footer for its disclaimer and rule. */
const FOOTER_RESERVE_MM = 14;
const HAIRLINE_MM = 0.2;
/** The rule under the masthead: a little heavier than a hairline, in the verb's tier colour. */
const ACCENT_RULE_MM = 0.6;
/** Right-hand column for the Name / Class / Date fill-ins. */
const FIELDS_WIDTH_MM = 62;
/** Tick boxes: a 4 mm square, as a student can tick with a pen. */
const TICK_MM = 4;
/** Where a ladder row's description starts, clear of its tick box, mark label and band. */
const LADDER_TEXT_LEFT_MM = 34;
/** A section label's tier bar: short, and centred on the capitals beside it. */
const BAR_W_MM = 5;
const BAR_H_MM = 0.9;
const LABEL_INDENT_MM = 7;
/** The stat strip's height: a label over a value, between two hairlines. */
const STAT_STRIP_MM = 12.5;
/** The hero question: large enough to be the first thing read, in ink. */
export const QUESTION_PT = 15;
const QUESTION_LEADING = 1.32;
/** The question's tier bar, and the indent its text takes beside it. */
const QUESTION_BAR_MM = 1.2;
const QUESTION_INDENT_MM = 5;
/** The breadcrumb, one line across the full width. */
const CRUMB_PT = 8;
/** The QR code that opens the question for live marking: big enough for a phone at arm's length. */
const QR_MM = 28;
const EPS = 1e-6;

type RGB = [number, number, number];
/** Sheet ink: headings and the question. #111 is 18:1 on white. */
const INK: RGB = [17, 17, 17];
/** Secondary text: #64748b, 4.8:1 on white, as the print rule asks. */
const MUTED: RGB = [100, 116, 139];
/** Fill-in labels and their rules: darker than the writing rules so they read on a laser. */
const FIELD_GREY: RGB = [110, 110, 110];
/** Writing rules and hairlines: visible when printed greyscale, lighter than the ink. */
const WRITE_RULE: RGB = [140, 140, 140];

const DISCLAIMER =
  'Practice prompt from HSC Writing Coach. Length and time guides are estimates, not NESA requirements.';

const RENDER_TEXT = 'The writing prompt could not be drawn. Try again.';

/** The separator between breadcrumb parts, as the screen's breadcrumb draws it. */
export const CRUMB_SEPARATOR = '  \u203a  ';
const ELLIPSIS = '\u2026';

/**
 * The ruled answer rows a prompt needs: the upper end of its full-mark word range,
 * divided by the words a line holds, never fewer than `MIN_ANSWER_LINES`.
 */
export const answerLinesFor = (marks: number): number => {
  const [, maxWords] = getFullMarkWordRange(marks);
  return Math.max(MIN_ANSWER_LINES, Math.ceil(maxWords / WORDS_PER_LINE));
};

/** The length and time a full-mark answer takes, as the question card states them. */
export const guidanceFor = (
  marks: number,
  verb?: Prompt['verb']
): { minWords: number; maxWords: number; minutes: number } => {
  const [minWords, maxWords] = getFullMarkWordRange(marks);
  const minutes = Math.max(
    1,
    Math.round(getRecommendedTime(marks, getPromptTermInfo({ verb })) / 60)
  );
  return { minWords, maxWords, minutes };
};

/** The file name, `HSC-Writing-Prompt-EXPLAIN-6-marks`, which the exporter makes safe. */
export const writingPromptFilename = (prompt: PromptForSheet): string =>
  [
    'HSC-Writing-Prompt',
    String(prompt.verb ?? 'question')
      .toUpperCase()
      .replace(/\s+/g, '-'),
    `${prompt.totalMarks}-marks`,
  ].join('-');

/** The fields a printed prompt needs. A full `Prompt` satisfies this. */
export type PromptForSheet = Pick<
  Prompt,
  | 'question'
  | 'verb'
  | 'totalMarks'
  | 'scenario'
  | 'markingCriteria'
  | 'keywords'
  | 'bandCeiling'
  | 'markerNotes'
  | 'commonStudentErrors'
> &
  Partial<Pick<Prompt, 'id' | 'isPastHSC'>>;

/**
 * Who printed the sheet, when they are signed in. A student's name goes on the
 * Name line with the date; a teacher prints for a class, so their name goes in the
 * letterhead as the person who set it and the Name line stays blank for a pen.
 */
export interface SheetPrinter {
  name: string;
  role: 'student' | 'teacher';
}

/**
 * A figure shipped with the question (`scenarioImage.src`), read as a PNG data URL so
 * it can be drawn after the scenario. `width` and `height` are its pixel size.
 */
export interface PromptFigure {
  dataUrl: string;
  width: number;
  height: number;
  alt?: string;
}

/**
 * Reads a shipped figure for printing. Resolves to undefined when the prompt has no
 * shipped figure or the file cannot be read, so the sheet still prints as text.
 */
export const loadPromptFigure = async (
  ref: { src?: string; alt?: string } | undefined
): Promise<PromptFigure | undefined> => {
  if (!ref?.src) return undefined;
  try {
    const url = `${import.meta.env.BASE_URL}${ref.src.replace(/^\/+/, '')}`;
    const response = await fetch(url);
    if (!response.ok) return undefined;
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    bitmap.close();
    return { dataUrl, width, height, alt: ref.alt };
  } catch {
    return undefined;
  }
};

export interface ExportWritingPromptOptions {
  prompt: PromptForSheet;
  /** A figure shipped with the question, drawn after the scenario. See `loadPromptFigure`. */
  figure?: PromptFigure;
  /** The course the question belongs to, e.g. "Software Engineering". */
  course?: string;
  /** The course's syllabus year when it is not the Year 12 default, e.g. "Year 11". */
  courseYear?: string;
  /** The syllabus path under the course: topic, sub-topic, then dot point. */
  path?: string[];
  pageSize?: PageSizeName;
  /** Name / Class / Date fill-in lines in the masthead of the first page. */
  showFields?: boolean;
  /** The signed-in person printing, if any. */
  printedBy?: SheetPrinter;
  /** The date the sheet is printed. Today when absent. */
  printedOn?: Date;
  /** The link that opens this question in the app, for live marking (see `buildAssignmentLink`). */
  liveUrl?: string;
  filename?: string;
  fontSources?: FontSource[];
  onToast?: ToastFn;
  onProgress?: ProgressFn;
}

/**
 * The breadcrumb's parts, fitted to ONE line of `maxWidthMm`.
 *
 * Nothing is dropped and nothing wraps. While the line is too long, the widest part
 * after the first (the course, which is short and names the sheet) gives up its
 * last word, and an ellipsis stands in for what went. Every part keeps its opening
 * words, which are the readable ones, and the longest part (usually the dot point)
 * shortens first, so the parts end up balanced rather than one of them vanishing.
 * Only when no part has a word left to give is the widest clipped by characters.
 *
 * `measure(text, index)` is the width of part `index` as it will be drawn, so the
 * caller can draw the course in bold; index -1 is the separator.
 */
export const fitCrumbs = (
  segments: string[],
  maxWidthMm: number,
  measure: (text: string, index: number) => number
): string[] => {
  const parts = segments.map((s) => toText(s).trim()).filter(Boolean);
  if (parts.length === 0) return [];
  const words = parts.map((p) => p.split(/\s+/));
  const cut = parts.map(() => false);
  const chars: Array<string | null> = parts.map(() => null);
  const textOf = (i: number): string => {
    if (chars[i] !== null) return chars[i] as string;
    const joined = words[i].join(' ');
    return cut[i] ? joined.replace(/[\s,;:.\-\u2013\u2014(]+$/, '') + ELLIPSIS : joined;
  };
  const sepWidth = measure(CRUMB_SEPARATOR, -1);
  const total = () =>
    parts.reduce((sum, _, i) => sum + measure(textOf(i), i), 0) + sepWidth * (parts.length - 1);
  const first = parts.length > 1 ? 1 : 0;

  while (total() > maxWidthMm + EPS) {
    let pick = -1;
    let widest = -1;
    for (let i = first; i < parts.length; i++) {
      if (words[i].length <= 1) continue;
      const w = measure(textOf(i), i);
      if (w > widest) {
        widest = w;
        pick = i;
      }
    }
    if (pick < 0) break;
    words[pick] = words[pick].slice(0, -1);
    cut[pick] = true;
  }

  // Still too long: a part of one long word, or a long course. Clip the widest.
  let guard = 2000;
  while (total() > maxWidthMm + EPS && guard-- > 0) {
    let pick = 0;
    for (let i = 1; i < parts.length; i++) {
      if (measure(textOf(i), i) > measure(textOf(pick), pick)) pick = i;
    }
    const current = textOf(pick).replace(new RegExp(`${ELLIPSIS}$`), '');
    if (current.length <= 1) break;
    chars[pick] = current.slice(0, -1).trimEnd() + ELLIPSIS;
  }
  return parts.map((_, i) => textOf(i));
};

/** How to answer the question: what the "How to answer" card shows, as plain parts. */
export interface AnswerGuide {
  term: string;
  /** The NESA glossary meaning of the verb. */
  definition: string;
  /** The method, in order. The first step leads. */
  steps: string[];
  /** Words that carry the verb, such as "because, leads to". */
  words: string[];
  /** A sentence shape to borrow, when the verb's tip gives one. */
  shapes: string[];
  /** What a full-mark answer holds: one or more alternatives. */
  fullMark: string[];
  /** What to avoid: the tip's closing caveat. */
  watch: string[];
  /** The highest band the question awards. */
  band: number;
}

/**
 * The verb's guidance, from the command-term data the app's "How to answer" card
 * and the marker read (`parseStrategyTip`, `getStructureExpectation`), so the sheet
 * gives the same advice as the screen.
 */
export const howToAnswerFor = (
  prompt: Pick<PromptForSheet, 'verb' | 'totalMarks' | 'bandCeiling'>
): AnswerGuide => {
  const info = getPromptTermInfo(prompt);
  const moves = groupStrategyMoves(parseStrategyTip(info.tip));
  const { method, watch } = splitMethodMoves(moves);
  const { terms, examples } = collectStrategyDetail(moves);
  const fullMark = getStructureExpectation(prompt.totalMarks)
    .replace(/\.$/, '')
    .split(/\s+OR\s+/)
    .map((alt) => `${alt.charAt(0).toUpperCase()}${alt.slice(1)}.`);
  return {
    term: info.term,
    definition: info.definition,
    steps: method.map((move) => displayStepText(move.text)),
    words: terms,
    shapes: examples,
    fullMark,
    watch: watch.map((move) => move.text),
    band: questionCeilingBand(prompt.totalMarks, prompt.verb, prompt.bandCeiling),
  };
};

/** The fill-ins a signed-in student's sheet arrives with: their name and the date. */
export const fieldValuesFor = (printedBy: SheetPrinter | undefined, date: string): FieldValues =>
  printedBy?.role === 'student' && printedBy.name.trim()
    ? { Name: printedBy.name.trim(), Date: date }
    : {};

/** The link as a reader would type it: no scheme, no query. */
export const displayUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`.replace(/\/$/, '');
  } catch {
    return url;
  }
};

/**
 * Draw a QR code for `url`, `size` mm square, quiet zone included. Each run of dark
 * modules in a row is one rectangle, so a code is a few hundred fills, not thousands.
 * Returns false when the link cannot be encoded, and the sheet goes on without it.
 */
const drawQr = (doc: JsPdfLike, url: string, x: number, y: number, size: number): boolean => {
  let qr: ReturnType<typeof qrcode>;
  try {
    qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
  } catch {
    return false;
  }
  const n = qr.getModuleCount();
  const quiet = 2;
  const cell = size / (n + quiet * 2);
  doc.setFillColor(...INK);
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.isDark(r, c)) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && qr.isDark(r, c)) c++;
      // A hair of overlap closes the seams some viewers leave between rows.
      doc.rect(
        x + (quiet + start) * cell,
        y + (quiet + r) * cell,
        (c - start) * cell,
        cell + 0.02,
        'F'
      );
    }
  }
  return true;
};

/**
 * Generate and save a printable PDF of one writing prompt. Resolves with the page
 * count; rejects with a PdfExportError naming the stage that failed. Every
 * rejection has already been shown as a toast, so a caller may ignore it.
 */
export const exportWritingPromptPdf = async (
  opts: ExportWritingPromptOptions
): Promise<{ pages: number }> => {
  const toast: ToastFn = opts.onToast ?? domToast;
  const progress: ProgressFn = opts.onProgress ?? (() => {});
  const pageSize: PageSizeName = opts.pageSize ?? 'a4';
  const showFields = opts.showFields ?? true;
  const { prompt, figure } = opts;

  progress(0.05, 'Loading PDF engine…');
  let JsPDF;
  try {
    JsPDF = await loadJsPdf();
  } catch (err) {
    const message = err instanceof Error ? err.message : STAGE_MESSAGE.engine;
    toast(message, 'error');
    throw new PdfExportError('engine', message, err);
  }

  const dims = PAGE_DIMENSIONS[pageSize];
  const doc = new JsPDF({
    unit: 'mm',
    format: [dims.width, dims.height],
    orientation: 'portrait',
    compress: true,
  }) as unknown as JsPdfLike;

  progress(0.2, 'Preparing fonts…');
  const customFontAvailable = await loadInterFont(doc, opts.fontSources);
  if (!customFontAvailable) {
    toast('Custom font unavailable — exporting with the built-in font.', 'info');
  }
  const ctx: TextStyleCtx = {
    family: customFontAvailable ? FONT_FAMILY : HELVETICA,
    customFontAvailable,
  };

  const exportId = makeExportId();
  const dateStr = formatDate(opts.printedOn);
  const margin = PAGE_MARGIN_MM;
  const left = margin;
  const right = dims.width - margin;
  const width = right - left;
  const top = margin;
  const bottom = dims.height - margin - FOOTER_RESERVE_MM;
  const measurer = createMeasurer(doc, ctx);
  // The cursor (`y`, the top of the next line box) and the page count are shared by every block.
  let pages = 1;
  let y = top;

  const question = normalizeContent(prompt.question);
  const scenario = prompt.scenario ? normalizeContent(prompt.scenario) : '';
  const verbLabel = String(prompt.verb ?? 'Question').toUpperCase();
  const marksLabel = `${prompt.totalMarks} ${prompt.totalMarks === 1 ? 'mark' : 'marks'}`;
  const courseName = opts.course?.trim() ?? '';
  const courseYear = opts.courseYear?.trim() ?? '';
  const pathParts = (opts.path ?? []).map((part) => part.trim()).filter(Boolean);
  const pathLine = pathParts.join(' › ');
  const runningHead = `Writing prompt · ${verbLabel} · ${marksLabel}`;
  const markingHead = `Marking · ${verbLabel} · ${marksLabel}`;
  const { minWords, maxWords, minutes } = guidanceFor(prompt.totalMarks, prompt.verb);
  const answerRows = answerLinesFor(prompt.totalMarks);
  const guide = howToAnswerFor(prompt);
  const keywords = [
    ...new Set((prompt.keywords ?? []).map((k) => toText(k).trim()).filter(Boolean)),
  ];
  const printer = opts.printedBy?.name.trim() ? opts.printedBy : undefined;
  const fieldValues = fieldValuesFor(printer, dateStr);
  // The question's tier, in the product's colour for it. Fills only: text stays ink.
  const tier = getPromptTermInfo(prompt).tier;
  const accent = bandRgb(tier);
  const accentInk = bandInkColor(tier);

  progress(0.35, 'Laying out the prompt…');
  try {
    /** One rule-and-pitch run of writing lines, from the cursor down. */
    const drawRuledRows = (rows: number) => {
      doc.setDrawColor(...WRITE_RULE);
      doc.setLineWidth(HAIRLINE_MM);
      for (let k = 1; k <= rows; k++) {
        const ry = y + k * ANSWER_PITCH_MM;
        doc.line(left, ry, right, ry);
      }
      y += rows * ANSWER_PITCH_MM;
    };

    /**
     * Open a page with a quiet running head, so a loose sheet still says what it is:
     * the BAND 6 wordmark in the display voice, then what the page holds, and the
     * course on the right.
     */
    const openPage = (head: string) => {
      doc.addPage();
      pages += 1;
      y = top;
      const base = top + 3;
      drawDisplayLine(doc, 'BAND 6', { ...ctx, x: left, y: base, fontPt: 8, color: INK });
      const markW = measureDisplayLine(doc, 'BAND 6', ctx, 8);
      drawLines(doc, [head], {
        ...ctx,
        x: left + markW + 3,
        y: base,
        fontPt: 8,
        style: 'normal',
        color: MUTED,
        lineHeightFactor: 1.2,
      });
      if (courseName) {
        drawLines(doc, [courseName], {
          ...ctx,
          x: right,
          y: base,
          fontPt: 8,
          style: 'bold',
          color: MUTED,
          align: 'right',
          lineHeightFactor: 1.2,
        });
      }
      doc.setDrawColor(...WRITE_RULE);
      doc.setLineWidth(HAIRLINE_MM);
      doc.line(left, base + 2, right, base + 2);
      y = base + 6;
    };

    /** Writing carries on to a new page, under the running head. */
    const newPage = () => openPage(runningHead);

    /**
     * Draw wrapped text from the cursor, moving to a new page when the lines run
     * out of room. `y` is the top of the next line box. Spans carry the bold.
     */
    const flowSpans = (
      spans: InlineSpan[],
      run: { fontPt: number; style: FontStyle; color: RGB; factor: number; indent?: number },
      onChunk?: (top: number, height: number) => void
    ) => {
      const indent = run.indent ?? 0;
      const lineMm = run.fontPt * run.factor * MM_PER_PT;
      const lines = wrapRich(spans, width - indent, run.fontPt, measurer);
      let i = 0;
      while (i < lines.length) {
        const room = Math.floor((bottom - y) / lineMm + EPS);
        if (room < 1) {
          if (y <= top + EPS) throw new Error('A line of the prompt does not fit on a page.');
          newPage();
          continue;
        }
        const take = Math.min(room, lines.length - i);
        const chunk = lines.slice(i, i + take);
        onChunk?.(y, take * lineMm);
        drawLines(
          doc,
          chunk.map((line) => spansToText(line)),
          {
            ...ctx,
            x: left + indent,
            y: y + run.fontPt * MM_PER_PT * 0.8,
            fontPt: run.fontPt,
            style: run.style,
            color: run.color,
            lineHeightFactor: run.factor,
            align: 'left',
            richLines: chunk,
          }
        );
        y += take * lineMm;
        i += take;
      }
    };

    /** Plain text, flowed as one span. */
    const flow = (
      raw: string,
      run: { fontPt: number; style: FontStyle; color: RGB; factor: number }
    ) => flowSpans([{ text: toText(raw), style: run.style }], run);

    /** A section label at `x`: a short bar in the verb's tier colour, then the caps. */
    const drawLabelAt = (text: string, x: number, atY: number) => {
      doc.setFillColor(accent[0], accent[1], accent[2]);
      doc.rect(x, atY + 1.2, BAR_W_MM, BAR_H_MM, 'F');
      drawLines(doc, [text], {
        ...ctx,
        x: x + LABEL_INDENT_MM,
        y: atY + 2.6,
        fontPt: 8,
        style: 'bold',
        color: INK,
        lineHeightFactor: 1.2,
      });
    };

    /** A section label across the page. */
    const drawSectionLabel = (text: string) => {
      drawLabelAt(text, left, y);
      y += 4.5;
    };

    /** A section label on page 1, which moves to a new page when it would sit at the foot. */
    const label = (text: string) => {
      if (bottom - y < 8) newPage();
      drawSectionLabel(text);
    };

    /** A tick box a student can mark with a pen, centred on the text beside it at this baseline. */
    const tickBox = (x: number, baseline: number) => {
      doc.setDrawColor(...INK);
      doc.setLineWidth(0.3);
      doc.rect(x, baseline - TICK_MM * 0.72, TICK_MM, TICK_MM);
      doc.setLineWidth(HAIRLINE_MM);
    };

    /** A placeholder line in muted text, for a question with nothing stored for a section. */
    const drawEmptyNote = (text: string) => {
      drawLines(doc, [text], {
        ...ctx,
        x: left,
        y: y + 2.8,
        fontPt: 9,
        style: 'normal',
        color: MUTED,
        lineHeightFactor: 1.3,
      });
      y += 7;
    };

    /** A small caps heading inside a panel, in secondary grey. */
    const drawEyebrow = (text: string, x: number, baseline: number) =>
      drawLines(doc, [text], {
        ...ctx,
        x,
        y: baseline,
        fontPt: 6.8,
        style: 'bold',
        color: MUTED,
        lineHeightFactor: 1.2,
      });

    // ---- The breadcrumb: one line, the full width -------------------------
    /**
     * The course in bold ink with its year beside it, then the syllabus path in
     * secondary grey, the dot point (where the question sits) back in ink. Parts
     * shorten word by word to keep it to one line (see `fitCrumbs`).
     */
    const drawCrumbs = (baseline: number) => {
      const segments = [courseName, ...pathParts].filter(Boolean);
      if (segments.length === 0) return false;
      const hasCourse = !!courseName;
      const yearText = hasCourse && courseYear ? courseYear : '';
      const yearW = yearText ? measurer.measure(yearText, CRUMB_PT - 1, 'bold') + 2.4 : 0;
      const styleOf = (i: number): FontStyle => (hasCourse && i === 0 ? 'bold' : 'normal');
      const fitted = fitCrumbs(segments, width, (text, i) =>
        i < 0
          ? measurer.measure(text, CRUMB_PT, 'normal')
          : measurer.measure(text, CRUMB_PT, styleOf(i)) + (i === 0 ? yearW : 0)
      );
      let x = left;
      const sepW = measurer.measure(CRUMB_SEPARATOR, CRUMB_PT, 'normal');
      fitted.forEach((text, i) => {
        const last = i === fitted.length - 1;
        const colour = (hasCourse && i === 0) || last ? INK : MUTED;
        drawLines(doc, [text], {
          ...ctx,
          x,
          y: baseline,
          fontPt: CRUMB_PT,
          style: styleOf(i),
          color: colour,
          lineHeightFactor: 1.2,
        });
        x += measurer.measure(text, CRUMB_PT, styleOf(i));
        if (i === 0 && yearText) {
          drawLines(doc, [yearText], {
            ...ctx,
            x: x + 2.4,
            y: baseline,
            fontPt: CRUMB_PT - 1,
            style: 'bold',
            color: accentInk,
            lineHeightFactor: 1.2,
          });
          x += yearW;
        }
        if (!last) {
          drawLines(doc, [CRUMB_SEPARATOR], {
            ...ctx,
            x,
            y: baseline,
            fontPt: CRUMB_PT,
            style: 'normal',
            color: MUTED,
            lineHeightFactor: 1.2,
          });
          x += sepW;
        }
      });
      return true;
    };

    // ---- How to answer --------------------------------------------------------
    /**
     * The verb's method on the left, numbered; the words that carry it, a sentence
     * shape, what a full-mark answer holds and what to avoid on the right. Measured
     * before it is drawn, so the panel never splits across a page.
     */
    const drawHowToAnswer = () => {
      const pad = 3;
      const gap = 6;
      const leftW = (width - pad * 2 - gap) * 0.55;
      const rightW = width - pad * 2 - gap - leftW;
      const bodyPt = 8.8;
      const bodyMm = bodyPt * 1.32 * MM_PER_PT;
      const numW = 4.5;

      const stepLines = guide.steps.map((step) =>
        measurer.wrap(toText(step), leftW - numW, bodyPt, 'normal')
      );
      type Part = { eyebrow: string; lines: string[]; style: FontStyle };
      // The left column is what to do: the method, then what full marks need. The
      // right is how to sound: the words, a sentence shape, and what to avoid.
      const leftParts: Part[] = [];
      leftParts.push({
        eyebrow: guide.fullMark.length > 1 ? 'FULL MARKS NEED ONE OF' : 'FULL MARKS NEED',
        lines: guide.fullMark.flatMap((alt, i) =>
          measurer.wrap(
            `${guide.fullMark.length > 1 ? (i > 0 ? 'or ' : '') : ''}${toText(alt)}`,
            leftW,
            bodyPt,
            'normal'
          )
        ),
        style: 'normal',
      });
      const rightParts: Part[] = [];
      if (guide.words.length) {
        rightParts.push({
          eyebrow: 'WORDS THAT DO THE WORK',
          lines: measurer.wrap(guide.words.join('  ·  '), rightW, bodyPt, 'bold'),
          style: 'bold',
        });
      }
      for (const shape of guide.shapes.slice(0, 1)) {
        rightParts.push({
          eyebrow: 'A SENTENCE SHAPE TO BORROW',
          lines: measurer.wrap(toText(shape), rightW, bodyPt, 'normal'),
          style: 'normal',
        });
      }
      if (guide.watch.length) {
        rightParts.push({
          eyebrow: 'WATCH FOR',
          lines: measurer.wrap(toText(guide.watch.join(' ')), rightW, bodyPt, 'normal'),
          style: 'normal',
        });
      }
      const eyebrowMm = 4;
      const partGap = 2.2;
      const partsH = (parts: Part[], gapFirst: boolean) =>
        parts.reduce(
          (sum, part, i) =>
            sum + eyebrowMm + part.lines.length * bodyMm + (i > 0 || gapFirst ? partGap : 0),
          0
        );
      const stepsH =
        guide.steps.length > 0
          ? eyebrowMm + stepLines.reduce((sum, lines) => sum + lines.length * bodyMm + 1, 0)
          : 0;
      const leftH = stepsH + partsH(leftParts, stepsH > 0);
      const rightH = partsH(rightParts, false);
      const boxH = Math.max(leftH, rightH) + pad * 2;

      if (bottom - y < boxH + 6) newPage();
      drawSectionLabel(`HOW TO ANSWER ${withIndefiniteArticle(guide.term).toUpperCase()} QUESTION`);
      const boxTop = y + 0.5;
      // A wash of the tier colour, light enough to print as a pale grey.
      const wash = tint(accent, 0.9);
      doc.setFillColor(wash[0], wash[1], wash[2]);
      doc.rect(left, boxTop, width, boxH, 'F');
      doc.setFillColor(accent[0], accent[1], accent[2]);
      doc.rect(left, boxTop, 0.8, boxH, 'F');

      // Left: the method.
      let ly = boxTop + pad + 2.6;
      if (guide.steps.length) {
        drawEyebrow('METHOD', left + pad, ly);
        ly += eyebrowMm - 2.6 + bodyPt * MM_PER_PT * 0.8 + 0.4;
        stepLines.forEach((lines, i) => {
          drawLines(doc, [`${i + 1}`], {
            ...ctx,
            x: left + pad,
            y: ly,
            fontPt: bodyPt,
            style: 'bold',
            color: accentInk,
            lineHeightFactor: 1.32,
          });
          drawLines(doc, lines, {
            ...ctx,
            x: left + pad + numW,
            y: ly,
            fontPt: bodyPt,
            style: 'normal',
            color: INK,
            lineHeightFactor: 1.32,
          });
          ly += lines.length * bodyMm + 1;
        });
      }

      /** A column of headed parts from `startY`; returns where it ends. */
      const drawParts = (parts: Part[], x: number, startY: number, gapFirst: boolean) => {
        let py = startY;
        parts.forEach((part, i) => {
          if (i > 0 || gapFirst) py += partGap;
          drawEyebrow(part.eyebrow, x, py + 2.6);
          py += eyebrowMm;
          drawLines(doc, part.lines, {
            ...ctx,
            x,
            y: py + bodyPt * MM_PER_PT * 0.8,
            fontPt: bodyPt,
            style: part.style,
            color: INK,
            lineHeightFactor: 1.32,
          });
          py += part.lines.length * bodyMm;
        });
        return py;
      };
      drawParts(leftParts, left + pad, boxTop + pad + stepsH, stepsH > 0);

      // Right: the words, a shape and the caveat.
      drawParts(rightParts, left + pad + leftW + gap, boxTop + pad, false);
      y = boxTop + boxH;
    };

    /**
     * The marking page, always last: the marker's result, a code that opens the
     * question for live marking, the stored marking ladder with the band each row
     * earns, the syllabus key terms, what markers look for and the common
     * mistakes, then a ruled space for feedback. All of it is stored on the
     * question, so the sheet needs no AI call to print it.
     */
    const drawMarkingPage = () => {
      openPage(markingHead);
      const ladder = parseMarkingCriteria(prompt.markingCriteria ?? '', prompt.totalMarks, tier);
      const ensureRoom = (h: number) => {
        if (y + h > bottom) openPage(markingHead);
      };
      const ladderLineMm = 9.5 * 1.3 * MM_PER_PT;

      // ---- Result, and live marking -------------------------------------------
      const liveUrl = opts.liveUrl?.trim() ?? '';
      const panelH = liveUrl ? QR_MM + 2 : 17;
      const panelTop = y;
      // The marker's result: a box for the mark out of the total, and one for the band.
      drawEyebrow('RESULT', left, panelTop + 3);
      const boxTop = panelTop + 5;
      const boxH = 11;
      doc.setDrawColor(...INK);
      doc.setLineWidth(0.35);
      doc.rect(left, boxTop, 17, boxH, 'S');
      drawLines(doc, [`/ ${prompt.totalMarks}`], {
        ...ctx,
        x: left + 19.5,
        y: boxTop + 7.6,
        fontPt: 13,
        style: 'bold',
        color: INK,
        lineHeightFactor: 1.2,
      });
      const bandX = left + 38;
      drawDisplayLine(doc, 'BAND', { ...ctx, x: bandX, y: boxTop + 7.6, fontPt: 13, color: INK });
      const bandWordW = measureDisplayLine(doc, 'BAND', ctx, 13);
      doc.setDrawColor(...INK);
      doc.setLineWidth(0.35);
      doc.rect(bandX + bandWordW + 2.5, boxTop, 11, boxH, 'S');
      doc.setLineWidth(HAIRLINE_MM);

      if (liveUrl) {
        const qrX = right - QR_MM;
        const drawn = drawQr(doc, liveUrl, qrX, panelTop, QR_MM);
        const textX = bandX + bandWordW + 2.5 + 11 + 10;
        const textW = (drawn ? qrX - 3 : right) - textX;
        drawDisplayLine(doc, 'MARK IT LIVE ON BAND 6', {
          ...ctx,
          x: textX,
          y: panelTop + 6.2,
          fontPt: 10.5,
          color: INK,
        });
        const blurb = drawn
          ? 'Scan to open this question in HSC Writing Coach. Type your answer and get it marked against this ladder, with feedback on every criterion.'
          : 'Open this question in HSC Writing Coach, type your answer and get it marked against this ladder, with feedback on every criterion.';
        const blurbLines = measurer.wrap(blurb, textW, 8.2, 'normal');
        drawLines(doc, blurbLines, {
          ...ctx,
          x: textX,
          y: panelTop + 10.8,
          fontPt: 8.2,
          style: 'normal',
          color: MUTED,
          lineHeightFactor: 1.3,
        });
        const urlY = panelTop + 10.8 + blurbLines.length * 8.2 * 1.3 * MM_PER_PT + 0.6;
        const urlText = displayUrl(liveUrl);
        const urlLines = measurer.wrap(urlText, textW, 8, 'bold').slice(0, 1);
        drawLines(doc, urlLines, {
          ...ctx,
          x: textX,
          y: urlY,
          fontPt: 8,
          style: 'bold',
          color: accentInk,
          lineHeightFactor: 1.2,
        });
        // The code and the words open the question when the PDF is read on a screen.
        doc.link?.(textX, panelTop, right - textX, QR_MM, { url: liveUrl });
      }
      y = panelTop + panelH + 3;
      doc.setDrawColor(...WRITE_RULE);
      doc.setLineWidth(HAIRLINE_MM);
      doc.line(left, y, right, y);
      y += 4;

      // ---- The marking ladder -------------------------------------------------
      drawSectionLabel('MARKING LADDER');
      if (ladder.length === 0) {
        ensureRoom(7);
        drawEmptyNote('No marking ladder is stored for this question.');
      }
      for (const item of ladder) {
        const lines = measurer.wrap(
          toText(item.description),
          width - LADDER_TEXT_LEFT_MM,
          9.5,
          'normal'
        );
        const bandRow = isBandLabelled(item);
        const rowH = Math.max(lines.length * ladderLineMm, TICK_MM + 2, bandRow ? 0 : 8.2);
        ensureRoom(rowH + 5);
        const baseline = y + 1.6 + 9.5 * MM_PER_PT * 0.8;
        tickBox(left, baseline);
        const markText = bandRow
          ? item.markLabel
          : /mark/i.test(item.markLabel)
            ? item.markLabel
            : `${item.markLabel} ${item.markLabel === '1' ? 'mark' : 'marks'}`;
        drawLines(doc, [markText], {
          ...ctx,
          x: left + TICK_MM + 3,
          y: baseline,
          fontPt: 9.5,
          style: 'bold',
          color: INK,
          lineHeightFactor: 1.3,
        });
        if (!bandRow && item.band >= 1) {
          // The band the row earns, in the product's display voice: a swatch in the
          // band's colour, the words in its ink step.
          const chipY = baseline + 4.2;
          const swatch = bandRgb(item.band);
          doc.setFillColor(swatch[0], swatch[1], swatch[2]);
          doc.rect(left + TICK_MM + 3, chipY - 2.1, 2.2, 2.2, 'F');
          drawDisplayLine(doc, `BAND ${item.band}`, {
            ...ctx,
            x: left + TICK_MM + 6.4,
            y: chipY,
            fontPt: 7,
            color: bandInkColor(item.band),
          });
        }
        drawLines(doc, lines, {
          ...ctx,
          x: left + LADDER_TEXT_LEFT_MM,
          y: baseline,
          fontPt: 9.5,
          style: 'normal',
          color: INK,
          lineHeightFactor: 1.3,
        });
        // A hairline closes each row, so the ladder reads as a table, not a list.
        y += rowH + 2.4;
        doc.setDrawColor(...WRITE_RULE);
        doc.setLineWidth(HAIRLINE_MM);
        doc.line(left, y, right, y);
        y += 1.2;
      }

      // ---- Syllabus key terms -------------------------------------------------
      y += 3;
      ensureRoom(14);
      drawSectionLabel('SYLLABUS KEY TERMS');
      if (keywords.length === 0) {
        ensureRoom(7);
        drawEmptyNote('No key terms are stored for this question.');
      } else {
        // Two columns, read across: the terms a student should use, each ticked off.
        const colGap = 8;
        const colW = (width - colGap) / 2;
        const termLineMm = 9 * 1.3 * MM_PER_PT;
        for (let i = 0; i < keywords.length; i += 2) {
          const pair = keywords.slice(i, i + 2);
          const cells = pair.map((term) => measurer.wrap(term, colW - TICK_MM - 3, 9, 'normal'));
          const rowH = Math.max(TICK_MM + 2, ...cells.map((lines) => lines.length * termLineMm));
          ensureRoom(rowH + 1.5);
          cells.forEach((lines, c) => {
            const x = left + c * (colW + colGap);
            const baseline = y + 1.6 + 9 * MM_PER_PT * 0.8;
            tickBox(x, baseline);
            drawLines(doc, lines, {
              ...ctx,
              x: x + TICK_MM + 3,
              y: baseline,
              fontPt: 9,
              style: 'normal',
              color: INK,
              lineHeightFactor: 1.3,
            });
          });
          y += rowH + 1.5;
        }
      }

      // ---- What markers look for, and the common mistakes ---------------------
      const lookFor = (prompt.markerNotes ?? []).map((n) => toText(n).trim()).filter(Boolean);
      const mistakes = (prompt.commonStudentErrors ?? [])
        .map((n) => toText(n).trim())
        .filter(Boolean);
      if (lookFor.length || mistakes.length) {
        const colGap = 8;
        const both = lookFor.length > 0 && mistakes.length > 0;
        const colW = both ? (width - colGap) / 2 : width;
        const notePt = 8.6;
        const noteMm = notePt * 1.3 * MM_PER_PT;
        const textIndent = 5;
        const columns = [
          { title: 'WHAT MARKERS LOOK FOR', items: lookFor, tick: true },
          { title: 'COMMON MISTAKES', items: mistakes, tick: false },
        ].filter((col) => col.items.length > 0);
        y += 4;
        ensureRoom(16);
        columns.forEach((col, c) => drawLabelAt(col.title, left + c * (colW + colGap), y));
        y += 4.5;
        const rows = Math.max(...columns.map((col) => col.items.length));
        for (let r = 0; r < rows; r++) {
          const cells = columns.map((col) =>
            col.items[r] ? measurer.wrap(col.items[r], colW - textIndent, notePt, 'normal') : []
          );
          const rowH = Math.max(TICK_MM + 1, ...cells.map((lines) => lines.length * noteMm));
          ensureRoom(rowH + 1.5);
          cells.forEach((lines, c) => {
            if (!lines.length) return;
            const x = left + c * (colW + colGap);
            const baseline = y + 1.4 + notePt * MM_PER_PT * 0.8;
            if (columns[c].tick) {
              tickBox(x, baseline);
            } else {
              // A short dash in secondary grey: a mistake is avoided, not ticked off.
              doc.setDrawColor(...MUTED);
              doc.setLineWidth(0.5);
              doc.line(x + 0.6, baseline - 1.1, x + 3, baseline - 1.1);
              doc.setLineWidth(HAIRLINE_MM);
            }
            drawLines(doc, lines, {
              ...ctx,
              x: x + textIndent + (columns[c].tick ? 0.6 : 0),
              y: baseline,
              fontPt: notePt,
              style: 'normal',
              color: INK,
              lineHeightFactor: 1.3,
            });
          });
          y += rowH + 1.5;
        }
      }

      // Feedback fills what is left of the page, on the response's pitch. It needs
      // a label and at least three lines, or it starts a sheet of its own.
      y += 4;
      if (bottom - y < 3 * ANSWER_PITCH_MM + 8) openPage(markingHead);
      drawSectionLabel('FEEDBACK');
      drawRuledRows(Math.floor((bottom - y) / ANSWER_PITCH_MM + EPS));
    };

    // ---- Head (page 1): letterhead and breadcrumb ----------------------------
    drawLetterhead(doc, {
      ...ctx,
      title: '',
      accent: INK,
      muted: MUTED,
      pScale: 1,
      margin,
      pageWidth: dims.width,
    });
    // The letterhead's right: what the sheet is, and who set it or whose it is.
    drawLines(doc, ['Writing prompt'], {
      ...ctx,
      x: right,
      y: top + 3.8,
      fontPt: 9,
      style: 'bold',
      color: INK,
      align: 'right',
      lineHeightFactor: 1.2,
    });
    const byline =
      printer?.role === 'teacher'
        ? `Set by ${printer.name} · ${dateStr}`
        : printer?.role === 'student' && !showFields
          ? `${printer.name} · ${dateStr}`
          : '';
    if (byline) {
      drawLines(doc, [byline], {
        ...ctx,
        x: right,
        y: top + 7.6,
        fontPt: 7.5,
        style: 'normal',
        color: MUTED,
        align: 'right',
        lineHeightFactor: 1.2,
      });
    }
    // The band strip closes the letterhead, as on the feedback report.
    const stripY = top + LETTERHEAD.tileBaseMm + 2;
    drawBrandStrip(doc, left, stripY, width, LETTERHEAD.stripBaseMm);
    let headBottom = stripY + LETTERHEAD.stripBaseMm;
    if (drawCrumbs(headBottom + 4.6)) headBottom += 5.8;

    // ---- Masthead: the verb, its meaning, and the fill-ins ------------------
    const mastTop = headBottom + LETTERHEAD.titleGapBaseMm + 0.5;
    drawDisplayLine(doc, verbLabel, {
      ...ctx,
      x: left,
      y: mastTop + 6.4,
      fontPt: 22,
      color: INK,
    });
    let mastBottom = mastTop + 7.6;
    if (guide.definition) {
      const defWidth = showFields ? width - FIELDS_WIDTH_MM - 8 : width;
      const defLines = measurer.wrap(toText(guide.definition), defWidth, 8.8, 'normal');
      const defLineMm = 8.8 * 1.32 * MM_PER_PT;
      const defBase = mastTop + 11.2;
      drawLines(doc, defLines, {
        ...ctx,
        x: left,
        y: defBase,
        fontPt: 8.8,
        style: 'normal',
        color: MUTED,
        lineHeightFactor: 1.32,
      });
      mastBottom = Math.max(mastBottom, defBase + (defLines.length - 1) * defLineMm + 1.2);
    }
    if (showFields) {
      const fieldsHeight = drawFields(
        doc,
        ctx,
        right - FIELDS_WIDTH_MM,
        mastTop + 1,
        FIELDS_WIDTH_MM,
        1,
        FIELD_GREY,
        fieldValues
      );
      mastBottom = Math.max(mastBottom, mastTop + 1 + fieldsHeight);
    }

    // The accent rule: the verb's tier colour, the one colour the sheet takes from the question.
    const ruleY = mastBottom + 2.2;
    doc.setDrawColor(accent[0], accent[1], accent[2]);
    doc.setLineWidth(ACCENT_RULE_MM);
    doc.line(left, ruleY, right, ruleY);
    y = ruleY + 5;

    // ---- The question, as the hero -------------------------------------------
    // Large and in ink, the command verb and the syllabus terms in bold, a bar of
    // the tier colour beside it: the first thing read on the page.
    const questionSpans = parseInlineSpans(question, {
      keywords,
      verb: prompt.verb,
      verbBold: true,
      keywordBold: true,
    }).map(({ underline: _underline, ...span }) => span);
    flowSpans(
      questionSpans,
      {
        fontPt: QUESTION_PT,
        style: 'normal',
        color: INK,
        factor: QUESTION_LEADING,
        indent: QUESTION_INDENT_MM,
      },
      (chunkTop, height) => {
        doc.setFillColor(accent[0], accent[1], accent[2]);
        doc.rect(left, chunkTop + 0.6, QUESTION_BAR_MM, height - 0.6, 'F');
      }
    );
    y += 4;
    if (prompt.isPastHSC) {
      const adapted = isAdaptedPastQuestion(prompt, isOwnTextWording(prompt.question));
      flow([adapted ? ADAPTED_NOTE : '', PAST_HSC_CREDIT].filter(Boolean).join(' '), {
        fontPt: 8,
        style: 'normal',
        color: MUTED,
        factor: 1.35,
      });
      y += 3;
    }

    // ---- The stat strip: marks, length, time and the top band ----------------
    if (bottom - y < STAT_STRIP_MM + 4) newPage();
    const stripTop = y;
    const cells: Array<{ label: string; value: string; band?: number }> = [
      { label: 'Marks', value: String(prompt.totalMarks) },
      { label: 'Full-mark length', value: `${minWords}–${maxWords} words` },
      { label: 'Suggested time', value: `about ${minutes} min` },
      { label: 'Top band', value: `BAND ${guide.band}`, band: guide.band },
    ];
    const cellW = width / cells.length;
    doc.setDrawColor(...WRITE_RULE);
    doc.setLineWidth(HAIRLINE_MM);
    doc.line(left, stripTop, right, stripTop);
    doc.line(left, stripTop + STAT_STRIP_MM, right, stripTop + STAT_STRIP_MM);
    cells.forEach((cell, i) => {
      const cellX = left + i * cellW;
      if (i > 0) {
        doc.setDrawColor(...WRITE_RULE);
        doc.line(cellX, stripTop, cellX, stripTop + STAT_STRIP_MM);
      }
      const textX = cellX + (i > 0 ? 4 : 0);
      drawLines(doc, [cell.label], {
        ...ctx,
        x: textX,
        y: stripTop + 4,
        fontPt: 7,
        style: 'normal',
        color: MUTED,
        lineHeightFactor: 1.2,
      });
      if (cell.band) {
        // The top band in the product's own voice: a swatch, then BAND N in display italics.
        const swatch = bandRgb(cell.band);
        doc.setFillColor(swatch[0], swatch[1], swatch[2]);
        doc.rect(textX, stripTop + 6.6, 3, 3, 'F');
        drawDisplayLine(doc, cell.value, {
          ...ctx,
          x: textX + 4.6,
          y: stripTop + 9.6,
          fontPt: 12,
          color: INK,
        });
        return;
      }
      drawLines(doc, [cell.value], {
        ...ctx,
        x: textX,
        y: stripTop + 9.6,
        fontPt: 12,
        style: 'bold',
        color: INK,
        lineHeightFactor: 1.2,
      });
    });
    y = stripTop + STAT_STRIP_MM + 5;

    // ---- How to answer, the stimulus and the response -------------------------
    drawHowToAnswer();
    if (scenario) {
      y += 5;
      label('SCENARIO');
      flow(scenario, { fontPt: 10, style: 'normal', color: INK, factor: 1.4 });
    }
    // A shipped figure is the stimulus: it sits under the scenario, centred, and moves to
    // a new page rather than split. Its size is capped so the response space keeps room.
    if (figure && figure.width > 0 && figure.height > 0) {
      y += 3;
      const figW = Math.min(width * 0.8, 80 * (figure.width / figure.height));
      const figH = figW * (figure.height / figure.width);
      if (bottom - y < figH) newPage();
      doc.addImage(figure.dataUrl, 'PNG', left + (width - figW) / 2, y, figW, figH);
      y += figH + 4;
    }

    y += 5;
    // The label and two rules stay together: a lone label at a page foot reads as a mistake.
    if (bottom - y < 2 * ANSWER_PITCH_MM + 8) newPage();
    label('YOUR RESPONSE');
    // Page 1 takes the rows its marks call for, as far as it reaches.
    let remaining = answerRows;
    const onPageOne = Math.min(Math.floor((bottom - y) / ANSWER_PITCH_MM + EPS), remaining);
    drawRuledRows(onPageOne);
    remaining -= onPageOne;
    // Only a longer answer needs more lines: they run on over full pages of ruled lines.
    while (remaining > 0) {
      newPage();
      const rows = Math.floor((bottom - y) / ANSWER_PITCH_MM + EPS);
      drawRuledRows(rows);
      remaining -= rows;
    }
    // The marking always has a page of its own, after the writing.
    drawMarkingPage();
  } catch (err) {
    toast(RENDER_TEXT, 'error');
    throw new PdfExportError('render', RENDER_TEXT, err);
  }

  progress(0.7, 'Drawing pages…');
  try {
    doc.setProperties({
      title: `Writing prompt — ${verbLabel}, ${marksLabel}`,
      subject: [courseName, pathLine].filter(Boolean).join(' · ') || 'Writing prompt',
      author: printer?.name ?? 'HSC Writing Coach',
      creator: 'BAND 6 HSC Writing Coach PDF exporter',
      keywords: ['HSC', 'BAND 6', 'writing prompt', 'practice', String(prompt.verb ?? '')]
        .filter(Boolean)
        .join(', '),
    });
  } catch {
    // Document properties are non-essential; ignore engines that lack them.
  }

  // Footers last, once the page count is known, so each reads "Page X of Y".
  try {
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page);
      drawFooter(doc, {
        ...ctx,
        exportId,
        dateStr,
        pageWidth: dims.width,
        pageHeight: dims.height,
        margin,
        pScale: 1,
        pageNumber: page,
        pageTotal: pages,
        disclaimer: DISCLAIMER,
      });
      await repaint();
    }
  } catch (err) {
    toast(RENDER_TEXT, 'error');
    throw new PdfExportError('render', RENDER_TEXT, err);
  }

  progress(0.95, 'Saving…');
  try {
    doc.save(sanitizeFilename(opts.filename ?? writingPromptFilename(prompt)));
  } catch (err) {
    toast(STAGE_MESSAGE.save, 'error');
    throw new PdfExportError('save', STAGE_MESSAGE.save, err);
  }
  progress(1, 'Done');

  toast(`Writing prompt exported — ${pages} page${pages === 1 ? '' : 's'}.`, 'success');
  return { pages };
};
