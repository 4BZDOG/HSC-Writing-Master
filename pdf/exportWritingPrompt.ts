// pdf/exportWritingPrompt.ts
//
// A printable writing prompt: the question, its scenario and a ruled answer
// space sized to the marks, as a vector PDF (A4 by default, Letter on request).
//
// The print rules are the ones the Maths, Puzzle and Sudoku sheets follow:
//   - rules are grey enough to survive a greyscale laser, and the text is ink
//     black or secondary grey at 4.5:1 or better;
//   - a heavy black rule closes the head, above the question;
//   - Name / Class / Date fill-in lines sit in the head when the teacher keeps
//     them on (the same preference the report exports use);
//   - writing rules sit on an 8 mm pitch, the pitch the maths worksheets use for
//     working, so a pen has room between them.
//
// The answer space comes from the marks. A full-mark answer's upper word count
// (`getFullMarkWordRange`) is divided by the words a line of handwriting holds,
// so a 2-mark answer gets a few lines and a 20-mark essay gets several pages.

import { getCommandTermInfo, getFullMarkWordRange, getRecommendedTime } from '../data/commandTerms';
import type { Prompt } from '../types';
import { normalizeContent, toText } from './text';
import { parseMarkingCriteria } from '../utils/markingGuideParse';
import { FONT_FAMILY, FontSource, loadInterFont, loadJsPdf } from './fontLoader';
import {
  createMeasurer,
  drawFields,
  drawFooter,
  drawLines,
  HELVETICA,
  TextStyleCtx,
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
  JsPdfLike,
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
/** The ruled head's heavy rule: 1.5 pt, the same weight as the other sheets. */
const HEAD_RULE_MM = 0.53;
const HAIRLINE_MM = 0.2;
/** Right-hand column for the Name / Class / Date fill-ins. */
const FIELDS_WIDTH_MM = 62;
/** Tick boxes on the reverse page: a 4 mm square, as a student can tick with a pen. */
const TICK_MM = 4;
/** Where a ladder row's description starts, clear of its tick box and mark label. */
const LADDER_TEXT_LEFT_MM = 34;
const EPS = 1e-6;

type RGB = [number, number, number];
/** Sheet ink: headings and the question. #111 is 18:1 on white. */
const INK: RGB = [17, 17, 17];
/** Secondary text: #64748b, 4.8:1 on white, as the print rule asks. */
const MUTED: RGB = [100, 116, 139];
/** Fill-in labels and their rules: darker than the writing rules so they read on a laser. */
const FIELD_GREY: RGB = [110, 110, 110];
/** Writing rules: visible when printed greyscale, lighter than the ink. */
const WRITE_RULE: RGB = [140, 140, 140];

const DISCLAIMER =
  'Practice prompt from HSC Writing Coach. Length and time guides are estimates, not NESA requirements.';

const RENDER_TEXT = 'The writing prompt could not be drawn. Try again.';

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
  const minutes = Math.max(1, Math.round(getRecommendedTime(marks, getCommandTermInfo(verb)) / 60));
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
  'question' | 'verb' | 'totalMarks' | 'scenario' | 'markingCriteria' | 'keywords'
>;

export interface ExportWritingPromptOptions {
  prompt: PromptForSheet;
  /** Where the prompt sits in the course, e.g. "Module C › The craft of writing". */
  context?: string;
  pageSize?: PageSizeName;
  /** Name / Class / Date fill-in lines in the head of the first page. */
  showFields?: boolean;
  filename?: string;
  fontSources?: FontSource[];
  onToast?: ToastFn;
  onProgress?: ProgressFn;
}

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
  const { prompt } = opts;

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
  const dateStr = formatDate();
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
  const runningHead = `Writing prompt · ${verbLabel} · ${marksLabel}`;
  const backHead = `Back of page 1 · ${verbLabel} · ${marksLabel}`;
  const { minWords, maxWords, minutes } = guidanceFor(prompt.totalMarks, prompt.verb);
  const answerRows = answerLinesFor(prompt.totalMarks);

  progress(0.35, 'Laying out the prompt…');
  try {
    /** The reverse of page 1 is drawn once, straight after it. */
    let backDrawn = false;

    /** Open a page with a quiet running head, so a loose sheet still says what it is. */
    const openPage = (back: boolean) => {
      doc.addPage();
      pages += 1;
      y = top;
      const base = top + 3;
      drawLines(doc, [back ? backHead : runningHead], {
        ...ctx,
        x: left,
        y: base,
        fontPt: 8,
        style: 'normal',
        color: MUTED,
        lineHeightFactor: 1.2,
      });
      doc.setDrawColor(...WRITE_RULE);
      doc.setLineWidth(HAIRLINE_MM);
      doc.line(left, base + 2, right, base + 2);
      y = base + 6;
    };

    /** Writing goes on to a new page. The first page after page 1 is the reverse side, so it prints on the back of it. */
    const newPage = () => {
      if (!backDrawn) {
        backDrawn = true;
        openPage(true);
        drawBackContent();
      }
      openPage(false);
    };

    /**
     * Draw wrapped text from the cursor, moving to a new page when the lines run
     * out of room. `y` is the top of the next line box.
     */
    const flow = (
      raw: string,
      run: { fontPt: number; style: FontStyle; color: RGB; factor: number }
    ) => {
      const lineMm = run.fontPt * run.factor * MM_PER_PT;
      const lines = measurer.wrap(toText(raw), width, run.fontPt, run.style);
      let i = 0;
      while (i < lines.length) {
        const room = Math.floor((bottom - y) / lineMm + EPS);
        if (room < 1) {
          if (y <= top + EPS) throw new Error('A line of the prompt does not fit on a page.');
          newPage();
          continue;
        }
        const take = Math.min(room, lines.length - i);
        drawLines(doc, lines.slice(i, i + take), {
          ...ctx,
          x: left,
          y: y + run.fontPt * MM_PER_PT * 0.8,
          fontPt: run.fontPt,
          style: run.style,
          color: run.color,
          lineHeightFactor: run.factor,
          align: 'left',
        });
        y += take * lineMm;
        i += take;
      }
    };

    /** A small caps-style label above a block, such as ANSWER or SCENARIO. */
    const label = (text: string) => {
      if (bottom - y < 8) newPage();
      drawLines(doc, [text], {
        ...ctx,
        x: left,
        y: y + 2.6,
        fontPt: 8,
        style: 'bold',
        color: INK,
        lineHeightFactor: 1.2,
      });
      y += 4.5;
    };

    /** A small label on the reverse page. Its content is short, so it never starts a page itself. */
    const backLabel = (text: string) => {
      drawLines(doc, [text], {
        ...ctx,
        x: left,
        y: y + 2.6,
        fontPt: 8,
        style: 'bold',
        color: INK,
        lineHeightFactor: 1.2,
      });
      y += 4.5;
    };

    /** A tick box a student can mark with a pen, centred on the text beside it at this baseline. */
    const tickBox = (x: number, baseline: number) => {
      doc.setDrawColor(...INK);
      doc.setLineWidth(0.3);
      doc.rect(x, baseline - TICK_MM * 0.72, TICK_MM, TICK_MM);
      doc.setLineWidth(HAIRLINE_MM);
    };

    /**
     * The reverse of page 1: the question's stored marking ladder and its syllabus
     * key terms, each with a tick box. Both are stored on the question, so the
     * sheet needs no AI call to print them. The feedback's own tick boxes are
     * generated per response and cannot be printed in advance.
     */
    const drawBackContent = () => {
      const ladder = parseMarkingCriteria(
        prompt.markingCriteria ?? '',
        prompt.totalMarks,
        getCommandTermInfo(prompt.verb).tier
      );
      const ensureRoom = (h: number) => {
        if (y + h > bottom) openPage(true);
      };
      const ladderLineMm = 9.5 * 1.3 * MM_PER_PT;

      backLabel('MARKING LADDER');
      if (ladder.length === 0) {
        ensureRoom(7);
        drawLines(doc, ['No marking ladder is stored for this question.'], {
          ...ctx,
          x: left,
          y: y + 2.8,
          fontPt: 9,
          style: 'normal',
          color: MUTED,
          lineHeightFactor: 1.3,
        });
        y += 7;
      }
      for (const item of ladder) {
        const lines = measurer.wrap(
          toText(item.description),
          width - LADDER_TEXT_LEFT_MM,
          9.5,
          'normal'
        );
        const rowH = Math.max(lines.length * ladderLineMm, TICK_MM + 2);
        ensureRoom(rowH + 2.5);
        const baseline = y + 9.5 * MM_PER_PT * 0.8;
        tickBox(left, baseline);
        const markText = /mark/i.test(item.markLabel) ? item.markLabel : `${item.markLabel} marks`;
        drawLines(doc, [markText], {
          ...ctx,
          x: left + TICK_MM + 3,
          y: baseline,
          fontPt: 9.5,
          style: 'bold',
          color: INK,
          lineHeightFactor: 1.3,
        });
        drawLines(doc, lines, {
          ...ctx,
          x: left + LADDER_TEXT_LEFT_MM,
          y: baseline,
          fontPt: 9.5,
          style: 'normal',
          color: INK,
          lineHeightFactor: 1.3,
        });
        y += rowH + 2.5;
      }

      y += 3;
      backLabel('SYLLABUS KEY TERMS');
      const terms = [
        ...new Set((prompt.keywords ?? []).map((k) => toText(k).trim()).filter(Boolean)),
      ];
      if (terms.length === 0) {
        ensureRoom(7);
        drawLines(doc, ['No key terms are stored for this question.'], {
          ...ctx,
          x: left,
          y: y + 2.8,
          fontPt: 9,
          style: 'normal',
          color: MUTED,
          lineHeightFactor: 1.3,
        });
        y += 7;
        return;
      }
      // Two columns, read across: the terms a student should use, each ticked off.
      const colGap = 8;
      const colW = (width - colGap) / 2;
      const termLineMm = 9 * 1.3 * MM_PER_PT;
      for (let i = 0; i < terms.length; i += 2) {
        const pair = terms.slice(i, i + 2);
        const cells = pair.map((term) => measurer.wrap(term, colW - TICK_MM - 3, 9, 'normal'));
        const rowH = Math.max(TICK_MM + 2, ...cells.map((lines) => lines.length * termLineMm));
        ensureRoom(rowH + 1.5);
        cells.forEach((lines, c) => {
          const x = left + c * (colW + colGap);
          const baseline = y + 9 * MM_PER_PT * 0.8;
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
    };

    // ---- Head (page 1) ------------------------------------------------------
    const labelBase = top + 3.6;
    drawLines(doc, ['WRITING PROMPT'], {
      ...ctx,
      x: left,
      y: labelBase,
      fontPt: 8,
      style: 'bold',
      color: INK,
      lineHeightFactor: 1.2,
    });
    let headY = labelBase + 4;
    if (opts.context) {
      const contextWidth = showFields ? width - FIELDS_WIDTH_MM - 6 : width;
      const contextLines = measurer.wrap(toText(opts.context), contextWidth, 9, 'normal');
      drawLines(doc, contextLines, {
        ...ctx,
        x: left,
        y: headY + 3.4,
        fontPt: 9,
        style: 'normal',
        color: MUTED,
        lineHeightFactor: 1.3,
      });
      headY += contextLines.length * 9 * 1.3 * MM_PER_PT + 1.5;
    }
    drawLines(doc, [`${verbLabel}  ·  ${marksLabel}`], {
      ...ctx,
      x: left,
      y: headY + 7,
      fontPt: 16,
      style: 'bold',
      color: INK,
      lineHeightFactor: 1.2,
    });
    let headBottom = headY + 9;
    if (showFields) {
      const fieldsHeight = drawFields(
        doc,
        ctx,
        right - FIELDS_WIDTH_MM,
        top + 6,
        FIELDS_WIDTH_MM,
        1,
        FIELD_GREY
      );
      headBottom = Math.max(headBottom, top + 6 + fieldsHeight);
    }
    const ruleY = headBottom + 2;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(HEAD_RULE_MM);
    doc.line(left, ruleY, right, ruleY);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(HAIRLINE_MM);
    y = ruleY + 5;

    // ---- Question, stimulus and guidance ------------------------------------
    flow(question, { fontPt: 12, style: 'normal', color: INK, factor: 1.3 });
    y += 3;
    if (scenario) {
      label('SCENARIO');
      flow(scenario, { fontPt: 10, style: 'normal', color: INK, factor: 1.4 });
      y += 3;
    }
    flow(
      `Full-mark answer: about ${minWords}–${maxWords} words. Suggested time: about ${minutes} min.`,
      {
        fontPt: 9,
        style: 'normal',
        color: MUTED,
        factor: 1.3,
      }
    );

    // ---- Answer space --------------------------------------------------------
    y += 4;
    // The label and two rules stay together: a lone label at a page foot reads as a mistake.
    if (bottom - y < 2 * ANSWER_PITCH_MM + 8) newPage();
    label('ANSWER');
    let remaining = answerRows;
    while (remaining > 0) {
      const room = Math.floor((bottom - y) / ANSWER_PITCH_MM + EPS);
      if (room < 1) {
        newPage();
        continue;
      }
      const take = Math.min(room, remaining);
      doc.setDrawColor(...WRITE_RULE);
      doc.setLineWidth(HAIRLINE_MM);
      for (let k = 1; k <= take; k++) {
        const ry = y + k * ANSWER_PITCH_MM;
        doc.line(left, ry, right, ry);
      }
      y += take * ANSWER_PITCH_MM;
      remaining -= take;
    }
    if (!backDrawn) {
      backDrawn = true;
      openPage(true);
      drawBackContent();
    }
  } catch (err) {
    toast(RENDER_TEXT, 'error');
    throw new PdfExportError('render', RENDER_TEXT, err);
  }

  progress(0.7, 'Drawing pages…');
  try {
    doc.setProperties({
      title: `Writing prompt — ${verbLabel}, ${marksLabel}`,
      subject: opts.context ?? 'Writing prompt',
      author: 'HSC Writing Coach',
      creator: 'HSC Writing Coach PDF exporter',
      keywords: ['HSC', 'writing prompt', 'practice', String(prompt.verb ?? '')]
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
