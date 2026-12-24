import React, {
  useCallback,
  useRef,
  useImperativeHandle,
  forwardRef,
  useEffect,
  useId,
  useLayoutEffect,
  useState,
  useMemo,
} from 'react';
import {
  renderEditorHighlights,
  getBandConfig,
  getBandHex,
  getBandRgb,
  getBandName,
} from '../utils/renderUtils';
import { getPromptTermInfo } from '../data/commandTerms';
import {
  AlertTriangle,
  Maximize,
  Minimize,
  Bold,
  Italic,
  Copy,
  Check,
  PenTool,
  Baseline,
  Compass,
  GraduationCap,
  X,
  CodeXml,
} from 'lucide-react';
import { PromptVerb, WritingMode } from '../types';
import { getReadinessChroma, type ReadinessResult } from '../utils/draftReadiness';
import { isFeatureLocked, requestUpgrade } from '../services/entitlements';
import {
  cappedCardHeight,
  freeCardMaxHeight,
  freeCardMaxHeightAt,
  freeCardMinHeight,
  freeCardMinHeightAt,
} from '../utils/layoutConstants';
import { keyboardAlignDelta } from '../utils/softKeyboard';
import { useSoftKeyboard } from '../hooks/useSoftKeyboard';
import { useChromeHeightReporter } from '../hooks/useChromeHeightReporter';
import { PlusLockChip } from './UpgradeModal';

import { useOpenedOnce } from './PanelDisclosure';
import { useSupportResource } from '../hooks/useSupportResource';
import { isOverlayOpen } from '../hooks/useEscapeKey';
import {
  CARD_FOOTER_BOX,
  CARD_HEADER_BAR,
  CARD_HEADER_BOX,
  FOCUS_SHORT_CLASSES,
  cardHeaderWash,
  CARD_HEADER_ICON,
  CARD_HEADER_IDENTITY,
  CARD_HEADER_META,
  CARD_HEADER_META_ROW,
  CARD_HEADER_ROW,
  CARD_HEADER_TITLE,
  CARD_HEADER_TITLE_BLOCK,
  CARD_HEADER_TRAY,
} from '../utils/cardChrome';
import HowToAnswer from './HowToAnswer';
import ExamClockChip from './ExamClockChip';
import AttemptChips, { type AttemptStatus } from './AttemptChips';
import { CODE_INDENT, codeNewline } from '../utils/codeAnswer';
import { READING_SIZE_DEFAULT } from '../utils/readingSize';
import { EXAM_BOOKLET_BORDER } from '../utils/panelStyles';
import { setWriting } from '../utils/writingSignal';
import {
  HandwritingUploadButton,
  HandwritingUploadDialog,
  HandwritingWellPrompt,
} from './HandwritingUploadButton';
import BandSpinner from './BandSpinner';

interface EditorProps {
  value: string;
  onChange: (value: string) => void;
  onEvaluate?: () => void;
  onSave?: () => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  keywords?: string[];
  verb?: PromptVerb;
  /** The question being answered. Only used to record which supports the
   *  student opened before writing — see utils/supportEngagement.ts. */
  promptId?: string;
  isFocusMode?: boolean;
  /** Focus Mode on a wide window: the card's height, from what the question
   *  leaves of the window, so the card fills the screen and a long draft scrolls
   *  inside the well rather than pushing the page down. */
  focusMinHeight?: string;
  onToggleFocusMode?: () => void;
  progress?: number; // 0 to 1 scale representing completeness/quality
  /** The live draft-readiness signal (see utils/draftReadiness.ts). Optional so
   *  the editor renders identically without it. When present, non-neutral and
   *  not in exam mode, it layers SUBTLE accents on top of the question's fixed
   *  tier hue — a soft outer glow, the caret tint, and a footer completeness
   *  word — never a band name and never any colour under body text. */
  readiness?: ReadinessResult;
  /** The workspace-wide reading size. One setting drives the prompt, the
   *  writing surface and the exemplars — see Workspace. */
  syncedFontSize?: number;
  maxBand?: number; // Cap for color progression (1-6)
  /** The question's course band ceiling (see `Prompt.bandCeiling`). */
  bandCeiling?: number;
  /** The question's marks: at 6 or fewer it stops at Band 5 (see `getQuestionBandCeiling`). */
  totalMarks?: number;
  onHeaderResize?: (height: number) => void;
  minHeaderHeight?: number;
  minTotalHeight?: number;
  onFooterResize?: (height: number) => void;
  minFooterHeight?: number;
  writingMode?: WritingMode;
  /**
   * Code mode: the answer is set in monospace, Tab indents four spaces, Enter
   * keeps the line's indent, and spellcheck and autocorrect are off. See
   * utils/codeAnswer.ts for when a question starts in it.
   */
  codeMode?: boolean;
  /** Present when the student may switch code mode (the question involves code). */
  onCodeModeChange?: (on: boolean) => void;
  onWritingModeChange?: (mode: WritingMode) => void;
  /** Whether everything typed has reached storage. See the footer. */
  draftSaved?: boolean;
  /** Shown above the writing surface, e.g. the account's draft sync panel (#619). */
  draftNotices?: React.ReactNode;
  /** The storage layer has failed. The footer then says "Not saved" and never
   *  "Saved", whatever is on screen. */
  draftSaveFailed?: boolean;
  /** Refuse pasted (and dragged-in) text, with a note explaining why.
   *  Set for students: an HSC response is worth marking only if it is the
   *  student's own typing. Curators keep paste — they move sample answers and
   *  test material in and out of this surface as part of the job. */
  blockPaste?: boolean;
  /** The footer is three slots beside the words and the target, and how they
   *  fall depends on width (see the footer below). `footerCounter` is the free
   *  markings chip, `footerProgress` the readiness meter, and `footerAction`
   *  the primary action (Evaluate). Each is placed by the footer, so the
   *  caller hands over the pieces and not the layout. */
  footerCounter?: React.ReactNode;
  footerProgress?: React.ReactNode;
  footerAction?: React.ReactNode;
  /** The wait laid over the writing area while a request is in flight (see
   *  AiBusyOverlay). It covers the definition row, the well and the footer,
   *  never the header — see where it is mounted below. */
  busyOverlay?: React.ReactNode;
  /** The student's earlier attempts at this question, as the header shows them:
   *  the latest mark, the feedback history and Try again. Absent in Exam Mode
   *  and before the first marking. See AttemptChips. */
  attemptStatus?: AttemptStatus;
  /** The Try again guidance, laid beneath the header so the header stays level
   *  with the question card's. Renders nothing unless a retry is under way. */
  retryGuidance?: React.ReactNode;
  /** The question being answered, handed to the handwriting transcription as
   *  context so subject terms are read correctly. Never copied into the answer. */
  questionText?: string;
}

const MeshOverlay = ({
  opacity = 'opacity-[0.03]',
  color = '%23ffffff',
}: {
  opacity?: string;
  color?: string;
}) => (
  <div
    className={`absolute inset-0 ${opacity} light:opacity-[0.06] pointer-events-none mix-blend-overlay z-0 transition-all duration-700 ease-in-out`}
    style={{
      backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='10' viewBox='0 0 10 10' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 0v10M0 1h10' stroke='${color}' stroke-width='0.5' fill='none'/%3E%3C/svg%3E")`,
    }}
  />
);

/* ------------------------------------------------------------ write-in */

/**
 * The write-in, word by word. A hand does not wipe a line across the page: it
 * writes one word, lifts, and writes the next, so a line that wraps is written
 * after the first, in order. Each word here is its own element with its own
 * reveal and its own pen, timed from where the pen reaches it in the sentence.
 *
 * A word takes about 45ms a character (120ms at least, so "a" or "in" is not a
 * flicker), and the pen lifts for 60 to 109ms between words. The lift is varied
 * by word index rather than fixed, so the pen does not keep one beat. The timings
 * are ms from the first word and are handed to the stylesheet as `--t` (when the
 * word starts) and `--d` (how long it takes), which is what index.css reads.
 */
const WRITE_IN_MS_PER_CHAR = 45;
const WRITE_IN_MIN_WORD_MS = 120;

/**
 * A command verb in capitals, one or two words (DESCRIBE, CRITICALLY EVALUATE).
 * Capitals are the cue: the verb is the word the student must act on, and in
 * the serif italic a full-capitals verb shouts, so it is set in small capitals
 * instead (see `.editor-hint-verb`). The words keep their letters, so the
 * placeholder attribute and what assistive technology reads are unchanged.
 */
const WRITE_IN_VERB = /\b[A-Z]{2,}(?:\s+[A-Z]{2,})*\b/g;

interface WriteInPiece {
  text: string;
  /** Part of a capitalised command verb, so it is set in small capitals. */
  verb: boolean;
  /** A run of whitespace, kept as plain text so the line still wraps naturally. */
  space: boolean;
}

/** The invitation as words and the spaces between them, each marked if it is part of a verb. */
const splitWriteIn = (text: string): WriteInPiece[] => {
  const pieces: WriteInPiece[] = [];
  const push = (chunk: string, verb: boolean) => {
    for (const part of chunk.split(/(\s+)/)) {
      if (part === '') continue;
      pieces.push({ text: part, verb, space: /^\s+$/.test(part) });
    }
  };
  let last = 0;
  for (const match of text.matchAll(WRITE_IN_VERB)) {
    const start = match.index ?? 0;
    push(text.slice(last, start), false);
    push(match[0], true);
    last = start + match[0].length;
  }
  push(text.slice(last), false);
  return pieces;
};

/** When each word starts and how long the pen takes over it, in ms from the first word. */
const writeInTimings = (words: string[]): { delay: number; duration: number }[] => {
  let clock = 0;
  return words.map((word, i) => {
    const duration = Math.max(WRITE_IN_MIN_WORD_MS, word.length * WRITE_IN_MS_PER_CHAR);
    const timing = { delay: clock, duration };
    clock += duration + 60 + ((i * 37) % 50); // the pen lifting before the next word
    return timing;
  });
};

/** The nib's path, in a 10 by 10 box with its tip on the bottom edge. */
const NIB_PATH = 'M5 10 C3.2 7.6 1.5 5.7 1.5 3.6 A3.5 3.5 0 0 1 8.5 3.6 C8.5 5.7 6.8 7.6 5 10 Z';

/**
 * The invitation as the pen writes it: one slot per word, each with its own
 * reveal and its own nib, and a run of capitalised verb words in one
 * `.editor-hint-verb` so a two-word verb stays set together. Returns the nodes
 * for the `.editor-hint-words` wrapper, whose text content is the invitation
 * exactly as it was passed in.
 */
const renderWriteIn = (text: string, accent: string): React.ReactNode[] => {
  const pieces = splitWriteIn(text);
  const timings = writeInTimings(pieces.filter((p) => !p.space).map((p) => p.text));
  const nodes: React.ReactNode[] = [];
  let run: React.ReactNode[] = [];
  let runIsVerb = false;
  let wordIndex = 0;
  const flush = () => {
    if (run.length === 0) return;
    const key = `run-${nodes.length}`;
    nodes.push(
      runIsVerb ? (
        <span key={key} className="editor-hint-verb">
          {run}
        </span>
      ) : (
        <React.Fragment key={key}>{run}</React.Fragment>
      )
    );
    run = [];
  };
  pieces.forEach((piece, i) => {
    if (piece.verb !== runIsVerb) {
      flush();
      runIsVerb = piece.verb;
    }
    if (piece.space) {
      run.push(piece.text);
      return;
    }
    const timing = timings[wordIndex++];
    run.push(
      <span
        key={i}
        className="editor-hint-slot"
        style={{ '--t': `${timing.delay}ms`, '--d': `${timing.duration}ms` } as React.CSSProperties}
      >
        <span className="editor-hint-word">{piece.text}</span>
        {/* The pen's nib: it travels with the reveal edge across its word, then
            lifts off and fades in the pause before the next word (index.css). */}
        <svg
          className="editor-hint-word-nib"
          viewBox="0 0 10 10"
          width="10"
          height="10"
          style={{ color: accent }}
          aria-hidden="true"
          focusable="false"
        >
          <path d={NIB_PATH} fill="currentColor" />
        </svg>
      </span>
    );
  });
  flush();
  return nodes;
};

const ToolbarButton: React.FC<{
  onClick: () => void;
  icon: React.ReactNode;
  tooltip: string;
  active?: boolean;
  disabled?: boolean;
  /** Set when the button discloses further controls, for screen readers. */
  expanded?: boolean;
  /** Set when the button is an on/off switch, for screen readers. */
  pressed?: boolean;
}> = ({ onClick, icon, tooltip, active, disabled, expanded, pressed }) => (
  <button
    type="button"
    onClick={(e) => {
      e.preventDefault();
      onClick();
    }}
    disabled={disabled}
    title={tooltip}
    aria-label={tooltip}
    aria-expanded={expanded}
    aria-pressed={pressed}
    className={`
            inline-flex items-center justify-center p-1.5 sm:min-w-8 sm:min-h-8 max-sm:size-11 rounded-lg transition-all duration-200
            ${
              active
                ? 'bg-white/20 text-white shadow-sm'
                : 'text-white/60 hover:text-white hover:bg-white/10'
            }
            disabled:opacity-30 disabled:cursor-not-allowed active:scale-[0.98]
        `}
  >
    {icon}
  </button>
);

const Editor = forwardRef<
  { getText: () => string; setText: (text: string) => void; insertText: (text: string) => void },
  EditorProps
>(
  (
    {
      value,
      onChange,
      onEvaluate,
      onSave,
      disabled,
      placeholder,
      className = '',
      keywords,
      verb,
      promptId,
      isFocusMode,
      focusMinHeight,
      onToggleFocusMode,
      progress = 0,
      readiness,
      syncedFontSize,
      maxBand = 6,
      bandCeiling,
      totalMarks,
      onHeaderResize,
      minHeaderHeight,
      minTotalHeight,
      onFooterResize,
      minFooterHeight,
      writingMode = 'coach',
      onWritingModeChange,
      codeMode = false,
      onCodeModeChange,
      footerCounter,
      footerProgress,
      footerAction,
      blockPaste = false,
      draftSaved,
      draftNotices,
      draftSaveFailed,
      busyOverlay,
      attemptStatus,
      retryGuidance,
      questionText,
    },
    ref
  ) => {
    // Exam Mode strips every live-feedback affordance: no keyword/verb
    // highlighting, no band-progress, no "phase" cues — just a calm page.
    const isExamMode = writingMode === 'exam';
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const headerContentRef = useRef<HTMLDivElement>(null);
    const contentWrapRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const footerRef = useRef<HTMLDivElement>(null);
    const footerContentRef = useRef<HTMLDivElement>(null);
    // What the Copy button says after a press. A refused copy is said, not silent.
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
    const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const mounted = useRef(true);

    // The editor can go while its response has focus, and that sends no blur in every browser.
    useEffect(() => () => setWriting(false), []);

    useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        if (copyTimer.current) clearTimeout(copyTimer.current);
      };
    }, []);
    // Folded, like every panel around it, and quiet from the first frame. The
    // row used to have a LEADING state — amber wash, a lit tile, "Read this
    // first" — because the coaching matters most before the first sentence.
    // The blank writing surface now carries that brief (see the overlay in the
    // editor body), so the row is only ever the way BACK to it mid-draft. Two
    // loud things at word zero would have spent the page's attention twice.
    const [showStrategy, setShowStrategy] = useState(false);
    const strategyOpened = useOpenedOnce(showStrategy, verb);
    const toggleStrategy = useCallback(() => setShowStrategy((open) => !open), []);
    // Bold/italic, folded away by default — see the toolbar below.
    const [showFormatting, setShowFormatting] = useState(false);

    const wordCount = useMemo(() => value.trim().split(/\s+/).filter(Boolean).length, [value]);

    // The invitation on an empty page. One string, used twice: as the textarea's
    // placeholder attribute (so assistive technology and any test that looks the
    // field up by its prompt still find it) and as the handwritten line painted
    // on the first ruled line while the draft is empty. Exam Mode keeps its own
    // line, which says what the clock is doing.
    const hintText = isExamMode ? 'Begin your response. The clock is running…' : placeholder;

    const highlightedContent = useMemo(
      () => (isExamMode ? value : renderEditorHighlights(value, keywords, verb)),
      [value, keywords, verb, isExamMode]
    );

    // The reading size is owned by the workspace, not by this card. It used to
    // be mirrored into local state that stopped following the parent as soon as
    // the student touched these buttons — so the prompt's zoom silently went
    // dead and the two cards drifted apart.
    const internalFontSize = syncedFontSize || READING_SIZE_DEFAULT;

    const verbInfo = useMemo(
      () => getPromptTermInfo({ verb, bandCeiling, totalMarks }),
      [verb, bandCeiling, totalMarks]
    );
    const verbTier = verbInfo.tier;

    // Exam Mode has no strategy at all, so it must not be reported as a support
    // the student declined to open.
    //
    // The row, and only the row. This briefly also counted a `strategyBriefSeen`
    // — whether the old page-scale brief had been on the blank writing surface
    // — because back then a student could read the strategy exactly as intended
    // without ever touching the row, and reporting otherwise would have told
    // them something untrue at the moment they were looking at a lost mark.
    //
    // That brief is gone. What replaced it is the definition in the strategy
    // row's own header, and that is NOT the strategy: it is one sentence, it is
    // unmissable, and nobody chooses to read it. Opening the row is a choice a
    // student makes, which is the only thing worth reporting as one.
    useSupportResource(
      isExamMode || !verb ? undefined : promptId,
      'strategy',
      showStrategy || strategyOpened
    );

    // Live-feedback theme. The writing surface is painted in the question's
    // TIER colour (one fixed hue per question). Progress isn't shown by
    // cycling through unrelated hues — instead that one colour "fills in":
    // a dark veil sits over it and lifts as the response develops, so the
    // closer to a complete answer, the more vivid the surface glows.
    const chroma = useMemo(() => {
      // Exam Mode: a calm, neutral "exam booklet" header — no band colours, no
      // progress-driven glow, so nothing hints at how the response is scoring.
      if (isExamMode) {
        return {
          name: 'Exam',
          targetBand: 0,
          accent: '#94a3b8', // slate-400 caret
          background: 'linear-gradient(135deg, #334155 0%, #1e293b 55%, #0f172a 100%)',
          veil: 0,
          glow: 'shadow-slate-950/40',
          // The exam booklet edge, shared with the timer and the conditions placard.
          border: EXAM_BOOKLET_BORDER,
          mesh: '%23ffffff',
          energy: 'none',
          iconColor: 'text-white',
        };
      }

      const targetBand = Math.max(1, Math.min(6, maxBand));
      // Colour identity = the verb's TIER (red … purple), matching the picker,
      // prompt card and hierarchy ribbon — a Tier-1 question writes on a red
      // surface even though its target is "Band 2". The band NUMBER stays in
      // copy (footer, progress row) via targetBand/name below.
      const hue = Math.max(1, Math.min(6, verbTier));
      const targetHex = getBandHex(hue);
      const targetConfig = getBandConfig(hue);

      const p = Math.max(0, Math.min(1, progress));
      // Dark veil over the band colour: 60% opaque at a blank page, lifting to
      // fully transparent as the answer approaches the target length/coverage.
      const veil = (1 - p) * 0.6;
      // The tier glow lights up exactly when the meter says "Ready to submit", so
      // the surface and the word can never disagree. Without a readiness signal it
      // falls back to the raw progress threshold.
      const lit = readiness ? readiness.level === 6 : p > 0.85;

      return {
        name: getBandName(targetBand),
        targetBand,
        accent: targetHex,
        background: cardHeaderWash(hue),
        veil,
        glow: lit ? targetConfig.glow : 'shadow-none',
        border: targetConfig.border,
        mesh: '%23ffffff',
        energy: lit ? 'shadow-[0_0_30px_rgba(255,255,255,0.15)]' : 'none',
        iconColor: 'text-white',
      };
    }, [progress, maxBand, verbTier, isExamMode, readiness]);

    // Readiness accents, layered ON TOP of the tier-hue surface above. The base
    // hue stays the question's fixed tier identity (chroma) — readiness never
    // morphs it. It only drives a soft outer glow, the caret tint and the
    // footer completeness word: decorative surfaces that never sit under body
    // text. Null (no accent) whenever readiness is absent, neutral (an empty /
    // barely-started draft), or exam mode — so exam and the blank page stay
    // exactly as clean as before. Colour comes from getReadinessChroma keyed on
    // chromaLevel — the completeness level CAPPED at the question's target band,
    // so the glow/caret never climb past the best colour the question can be
    // awarded — reusing the canonical band palette (no new band hex).
    const readinessAccent = useMemo(() => {
      if (isExamMode || !readiness || readiness.isNeutral || readiness.chromaLevel === 0)
        return null;
      const { hex, config } = getReadinessChroma(readiness.chromaLevel);
      return { hex, glow: config.glow };
    }, [isExamMode, readiness]);

    // Header and footer height observation. Both cards measure their chrome
    // through the same hook, so the two can never disagree about what a header
    // of a given content is worth — see useChromeHeightReporter.
    useChromeHeightReporter(headerRef, headerContentRef, onHeaderResize);
    useChromeHeightReporter(footerRef, footerContentRef, onFooterResize);

    // A touch keyboard covers the bottom of the screen. While it is up the card
    // keeps the height the page had without it (so the writing area does not
    // shrink to the strip above the keyboard), and the window is moved so the
    // writing area starts just under the app's header: everything above the
    // keyboard is then writing, not the question. Desktop never reports one.
    const keyboard = useSoftKeyboard();
    useEffect(() => {
      if (!keyboard.open) return;
      const el = textareaRef.current;
      const body = bodyRef.current;
      if (!el || !body || document.activeElement !== el) return;
      const header = document.querySelector<HTMLElement>('[data-app-header]');
      const delta = keyboardAlignDelta(
        body.getBoundingClientRect().top,
        header?.getBoundingClientRect().bottom ?? 0
      );
      if (delta !== 0) window.scrollBy({ top: delta });
    }, [keyboard.open, keyboard.visualHeight]);

    const insertText = (textToInsert: string) => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const text = textarea.value;
      const prefix = start > 0 && text[start - 1] !== ' ' && text[start - 1] !== '\n' ? ' ' : '';
      const suffix =
        end < text.length &&
        text[end] !== ' ' &&
        text[end] !== '\n' &&
        text[end] !== '.' &&
        text[end] !== ','
          ? ' '
          : '';
      const finalInsert = prefix + textToInsert + suffix;
      const newText = text.substring(0, start) + finalInsert + text.substring(end);
      onChange(newText);
      const newCursorPos = start + finalInsert.length;
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(newCursorPos, newCursorPos);
        }
      });
    };

    // Keep the caret in view while writing.
    //
    // The textarea is stacked in a grid and sized to its own content
    // (`h-full` of a content-sized row) with `overflow-hidden`, so it never
    // scrolls itself — which means the browser never has a reason to reveal
    // the caret. The card around it is what scrolls, and it does not follow
    // the caret on its own: past roughly thirty lines a student was typing
    // below the fold, unable to see the words appearing.
    //
    // The layer that sets the writing area's height already holds the same text in
    // the same metrics, laid out for this frame, so the caret's line is read from it.
    // It used to be measured in a detached copy of the whole response, laid out again
    // twice for every letter: with an essay in the box that was most of the cost of a
    // keystroke on a slow laptop.
    const sizerRef = useRef<HTMLDivElement>(null);

    const scrollCaretIntoView = () => {
      const el = textareaRef.current;
      const body = bodyRef.current;
      if (!el || !body) return;
      // The whole response fits, so there is nothing to scroll and nothing to measure.
      if (body.scrollHeight <= body.clientHeight) return;

      // The sizer's text is the response plus one space, so there is always a character
      // at the caret, including on a fresh empty line and at the very end.
      const text = sizerRef.current?.firstChild;
      if (!(text instanceof Text)) return;
      const at = Math.min(el.selectionStart, text.length - 1);
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      const glyph = range.getBoundingClientRect();
      if (glyph.height === 0) return;

      const cs = getComputedStyle(el);
      const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.8;
      // The glyph's box is centred in its line, so the line is half a line height either
      // side of its middle. Measured from the top of the scrolled content.
      const viewTop = body.scrollTop;
      const middle =
        (glyph.top + glyph.bottom) / 2 -
        body.getBoundingClientRect().top -
        body.clientTop +
        viewTop;
      const caretBottom = middle + lineHeight / 2;
      const caretTop = middle - lineHeight / 2;

      // Breathing room so the caret never sits flush against either edge.
      const MARGIN = Math.round(lineHeight * 1.5);
      const viewBottom = viewTop + body.clientHeight;

      if (caretBottom > viewBottom - MARGIN) {
        body.scrollTop = caretBottom - body.clientHeight + MARGIN;
      } else if (caretTop < viewTop + MARGIN) {
        body.scrollTop = Math.max(0, caretTop - MARGIN);
      }
    };

    // Caret moves that change no text (arrows, Home/End, a click) can wait a
    // frame: the text is the same, so nothing has grown under the caret.
    const queueCaretScroll = () => requestAnimationFrame(scrollCaretIntoView);

    // Typing grows the textarea in the same commit that carries the new line,
    // so the scroll has to land before that frame paints. A scroll queued for
    // the next frame painted the grown text first: it jumped down and back up
    // a line each time a new line was started at the bottom of the card.
    const caretFollowRef = useRef(false);
    useLayoutEffect(() => {
      if (!caretFollowRef.current) return;
      caretFollowRef.current = false;
      scrollCaretIntoView();
    }, [value]);

    useImperativeHandle(ref, () => ({
      getText: () => value,
      setText: (text: string) => onChange(text),
      insertText: (text: string) => insertText(text),
    }));

    // Code mode's Tab and Enter write exactly what they are given at the caret:
    // `insertText` pads a word with spaces for prose, which would put a stray
    // space before a newline or inside an indent.
    const insertVerbatim = (textToInsert: string) => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const text = textarea.value;
      onChange(text.substring(0, start) + textToInsert + text.substring(end));
      const caret = start + textToInsert.length;
      requestAnimationFrame(() => {
        if (textareaRef.current) textareaRef.current.setSelectionRange(caret, caret);
      });
    };

    const insertTextRef = useRef(insertText);
    insertTextRef.current = insertText;

    useEffect(() => {
      const handleCustomInsert = (e: Event) => {
        const customEvent = e as CustomEvent;
        if (customEvent.detail) insertTextRef.current(customEvent.detail);
      };
      window.addEventListener('insert-text', handleCustomInsert);
      return () => window.removeEventListener('insert-text', handleCustomInsert);
    }, []);

    const handleKeyDown = (e: React.KeyboardEvent) => {
      const textarea = textareaRef.current;
      if (!textarea) return;

      // In prose a plain Tab moves focus, as it does in every other field, so a
      // keyboard user is never held in the writing box (WCAG 2.1.2). Code mode
      // keeps Tab as its indent: a code block is laid out with it.
      if (e.key === 'Tab' && codeMode && !e.shiftKey) {
        e.preventDefault();
        insertVerbatim(CODE_INDENT);
        return;
      }

      // Code mode: Enter keeps the line's indentation, and steps in after a
      // line that opens a block, as a code editor does.
      if (
        codeMode &&
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.nativeEvent.isComposing
      ) {
        e.preventDefault();
        insertVerbatim(codeNewline(textarea.value.slice(0, textarea.selectionStart)));
        return;
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          // An empty draft submits nothing, here as on the Evaluate button.
          if (!value.trim() || e.repeat || isOverlayOpen()) return;
          onSave?.();
          onEvaluate?.();
          return;
        }
      }
    };

    const handleFormat = (type: 'bold' | 'italic' | 'list') => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const text = textarea.value;
      const selection = text.substring(start, end);
      let newText = text;
      // Where the caret / selection should land after the edit, so the user can
      // keep typing inside the emphasis markers instead of losing their place.
      let selStart = start;
      let selEnd = end;
      if (type === 'bold') {
        newText = text.substring(0, start) + `**${selection}**` + text.substring(end);
        selStart = start + 2;
        selEnd = selStart + selection.length;
      } else if (type === 'italic') {
        newText = text.substring(0, start) + `*${selection}*` + text.substring(end);
        selStart = start + 1;
        selEnd = selStart + selection.length;
      } else if (type === 'list') {
        // Only add a leading newline when we aren't already at the start of a line.
        const atLineStart = start === 0 || text[start - 1] === '\n';
        const prefix = atLineStart ? '- ' : '\n- ';
        newText = text.substring(0, start) + prefix + selection + text.substring(end);
        selStart = start + prefix.length;
        selEnd = selStart + selection.length;
      }
      onChange(newText);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(selStart, selEnd);
        }
      });
    };

    // Paste refusal. The point is not that it cannot be worked around — a
    // determined student can retype anything — but that the ordinary,
    // thoughtless route (copy an answer, drop it in, press Evaluate) is closed,
    // and that the student is told why rather than left wondering why ⌘V did
    // nothing. Drops are refused too: dragging selected text in is the same
    // gesture with a different hand.
    const [pasteNotice, setPasteNotice] = useState(false);
    const pasteNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(
      () => () => {
        if (pasteNoticeTimer.current) clearTimeout(pasteNoticeTimer.current);
      },
      []
    );

    // A file dropped on the writing card is a photo or PDF of a handwritten
    // answer, not text, so it goes to the handwriting flow instead of being
    // refused. Text drops and pastes are refused exactly as before.
    const hasFiles = (e: React.DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const [handwritingRequest, setHandwritingRequest] = useState<{
      id: number;
      files: File[];
    } | null>(null);
    const handwritingSeq = useRef(0);
    const [fileDragging, setFileDragging] = useState(false);
    const fileDragDepth = useRef(0);

    const handwritingLocked = isFeatureLocked('handwritingUpload');

    const openHandwriting = (files: File[] = []) => {
      if (disabled) return;
      if (handwritingLocked) {
        requestUpgrade('handwritingUpload');
        return;
      }
      handwritingSeq.current += 1;
      setHandwritingRequest({ id: handwritingSeq.current, files });
    };

    const routeFileDrop = (e: React.DragEvent) => {
      e.preventDefault();
      fileDragDepth.current = 0;
      setFileDragging(false);
      openHandwriting(Array.from(e.dataTransfer.files));
    };

    const refuseTransfer = (e: React.ClipboardEvent | React.DragEvent) => {
      if ('dataTransfer' in e && hasFiles(e)) {
        e.stopPropagation(); // Handled here; the card's own drop handler would open it again.
        routeFileDrop(e);
        return;
      }
      // A photo pasted from the clipboard (a screenshot of a scanned page) goes
      // the same way. Pasted text is still refused below.
      if ('clipboardData' in e && e.clipboardData?.files?.length) {
        e.preventDefault();
        openHandwriting(Array.from(e.clipboardData.files));
        return;
      }
      if (!blockPaste) return;
      e.preventDefault();
      setPasteNotice(true);
      if (pasteNoticeTimer.current) clearTimeout(pasteNoticeTimer.current);
      pasteNoticeTimer.current = setTimeout(() => setPasteNotice(false), 6000);
    };

    const handleCopy = async () => {
      if (!value) return;
      let next: 'copied' | 'failed';
      try {
        await navigator.clipboard.writeText(value);
        next = 'copied';
      } catch {
        // Refused: no clipboard permission, an insecure page, or no clipboard at
        // all. Said on the button, rather than a press that did nothing.
        next = 'failed';
      }
      if (!mounted.current) return;
      setCopyState(next);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopyState('idle'), 2000);
    };

    // Read by the textarea's aria-describedby, and by nothing else.
    const tabHintId = useId();
    // Set once the writing surface has scrolled, to draw the shade under the strip.
    const [scrolledDown, setScrolledDown] = useState(false);

    // Styling for Grid Stacking (Auto-Grow).
    // The Evaluate action used to float over this surface, with bottom padding
    // here meant to keep clear of it. That only ever protected the END of the
    // draft: the padding scrolls with the text while the button is pinned to
    // the card, so any mid-document line long enough to reach the bottom-right
    // corner was simply hidden behind it. The action now has its own row.
    // No min-height: the writing surface fills whatever the card gives it (the
    // grid is `min-h-full`), and the card's height comes from the question
    // prompt. A fixed 300px floor here used to exceed the space available
    // under a short prompt, so an EMPTY editor rendered a scrollbar with
    // nothing to scroll to.
    //
    // No measure cap: the text runs the full width of the card. A 55ch cap
    // (about 75 letters a line) left a third of a wide card empty on a desktop
    // and in Focus Mode, which read as wasted space rather than as an easier
    // line. The three stacked layers share these classes, so the phantom that
    // sizes the height still wraps exactly as the textarea does. `sm:px-7`
    // starts the words on the verb row's left edge.
    //
    // Code mode swaps the serif for monospace on all three layers at once, so
    // the caret still lands on the letter the highlights layer draws.
    const gridStackItemStyles = `col-start-1 row-start-1 px-5 sm:px-7 pt-8 pb-8 ${codeMode ? 'font-mono [tab-size:4]' : 'font-serif'} leading-[1.8] whitespace-pre-wrap break-words overflow-hidden`;

    return (
      <div
        // `transition-all` here animated min/max-height, so on load — as the
        // prompt card was measured and the synced height arrived — both cards
        // visibly grew into place. Only the colour-and-shadow chrome animates.
        // Soft outer glow slot: readiness (when present, non-neutral, non-exam)
        // tints it in the readiness hue; otherwise the tier-progress glow that
        // only lit at high progress. Either way it is a gentle band-palette
        // shadow with light: variants, never colour under text. The wrapper's
        // existing box-shadow transition is already reduced-motion-safe.
        onDragEnter={(e) => {
          if (!hasFiles(e) || disabled) return;
          fileDragDepth.current += 1;
          setFileDragging(true);
        }}
        onDragLeave={(e) => {
          if (!hasFiles(e)) return;
          fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
          if (fileDragDepth.current === 0) setFileDragging(false);
        }}
        onDragOver={(e) => {
          // Always take a file drop here, so the browser never opens the file.
          if (hasFiles(e)) e.preventDefault();
        }}
        onDrop={(e) => {
          if (hasFiles(e)) routeFileDrop(e);
        }}
        className={`clip-stable relative flex flex-col w-full h-auto bg-[rgb(var(--color-bg-surface))] light:bg-white rounded-surface overflow-hidden frame-ring ${chroma.border} ${isExamMode ? '' : 'band-card-body'} shadow-lg ${readinessAccent ? readinessAccent.glow : chroma.glow} transition-[box-shadow,border-color,background-color] duration-700 ease-in-out ${className}`}
        // Pinned to the question prompt's height: min and max are the same
        // value, so the writing area matches the card beside it exactly and a
        // response longer than that scrolls inside it. The fallback applies
        // before the prompt has been measured, and whenever the cards are not
        // side by side (Focus Mode, one column), where nothing pins it to the
        // question. A long saved draft cannot stretch the page during the
        // first paint either way.
        style={{
          ...(focusMinHeight
            ? { minHeight: focusMinHeight, maxHeight: focusMinHeight }
            : {
                minHeight: minTotalHeight
                  ? cappedCardHeight(minTotalHeight)
                  : keyboard.heldHeight !== null
                    ? `${freeCardMinHeightAt(keyboard.heldHeight)}px`
                    : freeCardMinHeight,
                maxHeight: minTotalHeight
                  ? cappedCardHeight(minTotalHeight)
                  : keyboard.heldHeight !== null
                    ? `${freeCardMaxHeightAt(keyboard.heldHeight)}px`
                    : freeCardMaxHeight,
              }),
          ...({ '--band-rgb': getBandRgb(verbTier) } as React.CSSProperties),
        }}
      >
        <div ref={contentWrapRef} className="flex flex-col flex-1 min-h-0">
          {/* Header */}
          <div
            ref={headerRef}
            // Every class here comes from utils/cardChrome, shared with the
            // question card so the two headers are the same object twice.
            className={`${CARD_HEADER_BOX} ${isFocusMode ? FOCUS_SHORT_CLASSES.header : ''} transition-[background,box-shadow] duration-1000 ease-in-out`}
            style={{
              minHeight: minHeaderHeight ? `${minHeaderHeight}px` : 'auto',
              background: chroma.background,
            }}
          >
            {/* Progress veil: dims the target-band colour when the response is
              still thin, lifting to full vividness as it nears completion. */}
            <div
              className="absolute inset-0 pointer-events-none transition-opacity duration-1000 ease-out"
              style={{ opacity: chroma.veil }}
            >
              {/* Themed strength lives on the child, whose opacity multiplies
                  with the progress opacity above — see `.progress-veil`. */}
              <div className="progress-veil" />
            </div>

            {/* Half the question card's grid in the dark theme. The white
                lines lie under the meta line, and at 20% they lift the worst
                pixel of the yellow and green washes to 4.4:1 under it (see
                CARD_HEADER_META). The light theme's grid is set by the overlay
                itself and is unchanged. */}
            <MeshOverlay opacity="opacity-10" color="%23ffffff" />

            <div ref={headerContentRef} className={CARD_HEADER_ROW}>
              <div className={CARD_HEADER_IDENTITY}>
                <div className={CARD_HEADER_ICON}>
                  <PenTool
                    className={`w-5 h-5 group-hover:scale-110 transition-transform ${chroma.iconColor}`}
                  />
                </div>
                <div
                  className={`${CARD_HEADER_TITLE_BLOCK} ${isFocusMode ? FOCUS_SHORT_CLASSES.titleBlock : ''}`}
                >
                  <h3
                    className={`${CARD_HEADER_TITLE} ${isFocusMode ? FOCUS_SHORT_CLASSES.title : ''}`}
                  >
                    Written Response
                  </h3>
                  {isExamMode ? (
                    <div
                      className={`${CARD_HEADER_META_ROW} max-sm:col-start-2 max-sm:row-start-2 ${isFocusMode ? FOCUS_SHORT_CLASSES.metaInline : ''}`}
                    >
                      <span className="t-label leading-none bg-red-600 px-2 py-1 rounded-lg border border-white/20 flex items-center gap-1 shadow-sm">
                        <GraduationCap className="w-3 h-3" /> Exam
                      </span>
                      <p className={CARD_HEADER_META}>No assistance</p>
                    </div>
                  ) : (
                    <div
                      // In Focus Mode on a short window the band chip is hidden, so the
                      // header is one row (see FOCUS_SHORT_CLASSES). The attempt chips
                      // stay: Try again must be reachable in that mode too, and the
                      // line they sit on is the only one left.
                      // With attempts to show, the line takes the full width under the
                      // title on a phone. Two chips beside a 360px heading left the
                      // heading a sliver of its column, so the band and the attempts
                      // share a line of their own, and the tools move down a row.
                      className={`${CARD_HEADER_META_ROW} ${
                        attemptStatus
                          ? 'max-sm:col-span-full max-sm:row-start-2 max-sm:justify-start'
                          : 'max-sm:col-start-3 max-sm:row-start-1'
                      } ${isFocusMode && !attemptStatus ? FOCUS_SHORT_CLASSES.metaHidden : ''}`}
                    >
                      {/* The question's fixed goal, and nothing about the
                          draft.

                          A second readiness bar and its percentage used to sit
                          here. `WorkspaceRightPanel` passes
                          `progress={readiness.percent / 100}` and `readiness`
                          to this same component, so the number was rendered
                          twice on one card — and the copy up here was the
                          poorer one: white on the band gradient, with no
                          completeness WORD and no band hue, in the title block
                          where a reader is looking for what the card IS rather
                          than how far along it is.

                          The footer's `ReadinessMeter` keeps it, for the reason
                          the footer already records about the completeness word
                          it took back from the target-band pill: the meter's
                          copy is the one with something to explain, and it sits
                          where the decision is made, beside Evaluate. */}
                      <span
                        className={`t-label leading-none whitespace-nowrap bg-black/20 px-2 py-1 rounded-lg border border-white/15 light:border-white/60 shadow-sm backdrop-blur-sm ${isFocusMode ? FOCUS_SHORT_CLASSES.metaHidden : ''}`}
                      >
                        Band {chroma.targetBand}
                      </span>
                      {attemptStatus && <AttemptChips status={attemptStatus} />}
                    </div>
                  )}
                </div>
              </div>

              {/* The tools sit in the header's bottom-right corner, where the
                question card keeps its stat pills — same tray, same bar, same
                height. Beside the heading they read as part of the title; on
                the floor of the row they read as the pair of the pills across
                the gap, which is what they are. */}
              <div className={CARD_HEADER_TRAY}>
                {/* On a phone the bar is the toolbar's own full-width line: seven
                    plain 44px buttons with no box round them, and no hairline
                    separators, so all seven fit a 360px screen. (The stat bar on
                    the question card keeps its box; the writing tools do not need
                    one to read as a toolbar.) It still scrolls if Formatting opens
                    and the row runs past the card, and nothing says so, which is
                    why the focus-mode button at its end was once easily missed. */}
                <div
                  data-card-bar
                  className={`${CARD_HEADER_BAR} gap-0 sm:gap-0.5 max-sm:col-span-full max-sm:justify-between max-sm:px-0 max-sm:bg-transparent max-sm:border-0 max-sm:shadow-none max-sm:backdrop-blur-none ${
                    isExamMode || attemptStatus ? 'max-sm:row-start-3' : 'max-sm:row-start-2'
                  }`}
                >
                  {onWritingModeChange && (
                    <>
                      <div
                        className="flex items-center gap-0 sm:gap-0.5"
                        role="group"
                        aria-label="Writing mode"
                      >
                        <button
                          type="button"
                          onClick={() => onWritingModeChange('coach')}
                          aria-pressed={!isExamMode}
                          // The NAME is what you call the control; the sentence
                          // is what it does, and `title` is already carrying
                          // that. Without this the visible label is hidden below
                          // 2xl, the accessible name falls back to `title`, and
                          // a screen reader announces the button as "Coach Mode
                          // — live highlighting, draft checks and exemplars,
                          // button". A name that swallows a sentence also
                          // collides with everything: a locator for the draft
                          // check panel matched THIS button, because the words
                          // "draft checks" are inside its tooltip.
                          aria-label="Coach mode"
                          title="Coach Mode — live highlighting, draft checks and exemplars"
                          className={`t-label px-2.5 h-6 sm:h-8 max-sm:size-11 max-sm:px-0 max-sm:justify-center rounded-lg flex items-center gap-1.5 transition-all active:scale-[0.98] ${!isExamMode ? 'bg-white text-slate-900 shadow-sm' : 'text-white hover:bg-white/10'}`}
                        >
                          <Compass className="w-3.5 h-3.5" />
                          {/* From `2xl`, as the Exam label is. The tray has ~20px to
                              spare beside the title up to there: at 1280 and again
                              at 1400 the word pushed it onto a second line, which
                              grew both cards' headers. */}
                          <span className="hidden min-[1600px]:inline">Coach</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isFeatureLocked('examMode')) {
                              requestUpgrade('examMode');
                            } else {
                              onWritingModeChange('exam');
                            }
                          }}
                          aria-pressed={isExamMode}
                          aria-label="Exam mode"
                          title="Exam Mode — HSC exam simulation: no assistance, timed"
                          className={`relative t-label px-2.5 h-6 sm:h-8 max-sm:size-11 max-sm:px-0 max-sm:justify-center rounded-lg flex items-center gap-1.5 transition-all active:scale-[0.98] ${isExamMode ? 'bg-red-600 text-white shadow-sm' : 'text-white hover:bg-white/10'}`}
                        >
                          <GraduationCap className="w-3.5 h-3.5" />
                          <span className="hidden min-[1600px]:inline">Exam</span>
                          {/* A lock alone below 1600px, as the mode labels are.
                              The "Plus" chip was the widest thing in this bar,
                              and at 390px it pushed focus mode off the end of a
                              strip that scrolls with nothing to say it does. At
                              1280 its "Coming soon" was the loudest thing in the
                              writing card's header. */}
                          {isFeatureLocked('examMode') && (
                            <PlusLockChip
                              feature="examMode"
                              compactBelowWide
                              className="ml-0.5 max-sm:absolute max-sm:top-0 max-sm:right-0 max-sm:px-0"
                            />
                          )}
                        </button>
                      </div>
                      <div className="w-px h-4 bg-white/20 mx-0.5 max-sm:hidden" />
                    </>
                  )}
                  {/* Bold and italic sat open in the toolbar permanently, and an
                  HSC response is prose — they are pressed once in a session, if
                  ever, while the controls a student does reach for (reading
                  size, focus mode) had to share the row with them. They fold
                  behind one button, which stays put once opened. */}
                  {/* Offered only where the question involves code, and kept in
                    Exam Mode: it is the shape of the page, not assistance. */}
                  {onCodeModeChange && (
                    <>
                      <ToolbarButton
                        onClick={() => onCodeModeChange(!codeMode)}
                        icon={<CodeXml className="w-4 h-4" />}
                        tooltip={codeMode ? 'Code mode on' : 'Code mode'}
                        active={codeMode}
                        pressed={codeMode}
                        disabled={disabled}
                      />
                      <div className="w-px h-4 bg-white/20 mx-0.5 max-sm:hidden" />
                    </>
                  )}
                  {!isExamMode && (
                    <>
                      <ToolbarButton
                        onClick={() => setShowFormatting((v) => !v)}
                        icon={<Baseline className="w-4 h-4" />}
                        tooltip={showFormatting ? 'Hide formatting' : 'Formatting (bold, italic)'}
                        active={showFormatting}
                        disabled={disabled}
                        expanded={showFormatting}
                      />
                      {showFormatting && (
                        <div
                          className="flex items-center gap-1 animate-fade-in"
                          role="group"
                          aria-label="Text formatting"
                        >
                          <ToolbarButton
                            onClick={() => handleFormat('bold')}
                            icon={<Bold className="w-4 h-4" />}
                            tooltip="Bold"
                            disabled={disabled}
                          />
                          <ToolbarButton
                            onClick={() => handleFormat('italic')}
                            icon={<Italic className="w-4 h-4" />}
                            tooltip="Italic"
                            disabled={disabled}
                          />
                        </div>
                      )}
                      <div className="w-px h-4 bg-white/20 mx-0.5 max-sm:hidden" />
                    </>
                  )}
                  {!handwritingLocked && (
                    <HandwritingUploadButton onOpen={() => openHandwriting()} disabled={disabled} />
                  )}
                  <ToolbarButton
                    onClick={handleCopy}
                    icon={
                      copyState === 'copied' ? (
                        <Check className="w-4 h-4" />
                      ) : copyState === 'failed' ? (
                        <X className="w-4 h-4" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )
                    }
                    tooltip={copyState === 'failed' ? 'Copy failed' : 'Copy'}
                    disabled={!value}
                  />

                  {onToggleFocusMode && (
                    <button
                      onClick={onToggleFocusMode}
                      // Focus returns here when Focus Mode is left by keyboard (see Workspace).
                      data-focus-toggle=""
                      // One name, with the state in aria-pressed: a name that also
                      // flipped said the state twice, and "Exit focus mode" was
                      // already the pill's name above the cards.
                      aria-label="Focus mode"
                      aria-pressed={isFocusMode}
                      title={
                        isFocusMode
                          ? 'Exit focus mode (Esc)'
                          : 'Distraction-free writing (Ctrl / ⌘ + Shift + F)'
                      }
                      className={`t-label max-sm:ml-0 ml-1.5 px-2.5 max-sm:px-0 h-6 sm:h-8 max-sm:size-11 max-sm:justify-center rounded-lg transition-all flex items-center gap-1.5 ${isFocusMode ? 'bg-amber-500 text-slate-900 shadow-lg' : 'bg-white/10 text-white hover:bg-white/20'}`}
                    >
                      {isFocusMode ? (
                        <Minimize className="w-3.5 h-3.5" />
                      ) : (
                        <Maximize className="w-3.5 h-3.5" />
                      )}
                      <span className="hidden min-[1600px]:inline">Focus</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* The Try again guidance, when one is under way. It is laid here, in
              the card and under its header, and not above the card: a row above
              the card pushed this header below the question card's. */}
          {retryGuidance}

          {/* Everything under the header sits in this one box, so a wait laid
              over the writing area covers the definition row, the well and the
              footer, and stops at the header's edge. The header is not veiled:
              it is the card's identity, and nothing in it changes while a
              request is in flight. Laid over the whole card, the veil blurred
              the 2px border into a halo, washed the title to ghost-white, and
              centred the wait card on the full height rather than on the body
              the student is looking at. */}
          <div className="relative flex flex-col flex-1 min-h-0">
            {/* The verb, and what it wants — a glossary line above the page it
            applies to.

            A NESA command term IS a dictionary entry, so the row is set as
            one: the term in the app's own UI face, its meaning in Newsreader,
            the change of face doing the work a label like "Definition:" would
            otherwise have to do. It reads at a glance and it never moves.

            This row used to say `DESCRIBE strategy` and nothing else, because
            the meaning was carried by a brief drawn ON the blank writing
            surface below. That brief is gone (see `StrategyBrief`), and what
            it was doing has split in two: the definition — the one sentence a
            student most needs — is here, on screen for the whole draft rather
            than only until the first keystroke; and the METHOD is behind this
            disclosure, reachable at any point rather than only while the page
            is empty.

            So the definition is stated once on this surface and the panel
            below opens headless. Every surface in the app that shows a verb
            now names it exactly once. */}
            {/* The definition is CONTENT and the method is a control, so they
              are separate elements: see `HowToAnswer`. The row names the verb
              and its meaning; the card opens headless beneath it. */}
            {!isExamMode && verb && (
              <HowToAnswer
                compact={isFocusMode}
                verb={verb}
                bandCeiling={bandCeiling}
                totalMarks={totalMarks}
                open={showStrategy}
                onToggle={toggleStrategy}
                read={strategyOpened}
              />
            )}

            {draftNotices}

            {/* Editor Body with Grid Stacking for Auto-Height. The gutter is
              reserved up front (`scroll-stable`) so the first overflow does
              not re-wrap the text beside a scrollbar appearing. */}
            <div
              ref={bodyRef}
              onScroll={(e) => setScrolledDown(e.currentTarget.scrollTop > 0)}
              className="relative flex flex-col flex-grow w-full bg-[rgb(var(--color-bg-surface-inset))] overflow-y-auto custom-scrollbar scroll-stable min-h-0 focus-within:ring-2 focus-within:ring-inset focus-within:ring-[rgb(var(--color-accent))]/30"
            >
              {/* A soft shade under the strip above, so a line scrolled up under it
                  fades out rather than being cut flat. Sticky rather than absolute:
                  an absolute child would scroll away with the text. It takes no
                  height in the flow (-mb-3), so the ruled lines do not move, and it
                  shows only once the surface is scrolled. Same surface token as the
                  body it sits on, so it reads in both themes and in Exam Mode. */}
              <div
                aria-hidden="true"
                data-scrolled={scrolledDown}
                className={`sticky top-0 -mb-3 h-3 z-20 pointer-events-none transition-opacity duration-150 ${
                  scrolledDown ? 'opacity-100' : 'opacity-0'
                }`}
                style={{
                  background:
                    'linear-gradient(to bottom, rgb(var(--color-bg-surface-inset) / 0.9), rgb(var(--color-bg-surface-inset) / 0))',
                }}
              />
              {/* Progress-Aware Background Bloom */}
              <div
                className="absolute inset-0 opacity-10 light:opacity-5 transition-all duration-1000 ease-in-out pointer-events-none"
                style={{
                  background: `radial-gradient(circle at 50% 0%, ${chroma.accent}88, transparent 70%)`,
                  filter: 'blur(40px)',
                }}
              />

              <MeshOverlay opacity="opacity-[0.04]" color={chroma.mesh} />

              {/* Floated over the writing surface rather than placed in flow: a
              banner that takes up a row would shove the student's text down
              the moment they pressed ⌘V, which is its own small disruption. */}
              {pasteNotice && (
                <div
                  role="status"
                  className="absolute top-3 left-1/2 -translate-x-1/2 z-20 w-[min(28rem,calc(100%-2rem))] animate-fade-in"
                >
                  <div className="flex items-start gap-3 px-4 py-3 rounded-2xl border border-amber-400/40 bg-amber-50 light:bg-amber-50 dark:bg-amber-950/80 backdrop-blur-xl shadow-lg">
                    <PenTool className="w-4 h-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="min-w-0">
                      <p className="t-label text-amber-600 dark:text-amber-400">
                        Pasting is switched off
                      </p>
                      <p className="text-xs font-medium leading-relaxed text-amber-900 dark:text-amber-100/90 mt-1">
                        Type your response in your own words — that is the part the marker rewards,
                        and the feedback is only useful if the writing is yours.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPasteNotice(false)}
                      aria-label="Dismiss"
                      className="ml-auto -mr-1 -mt-1 p-1 rounded-lg text-amber-600/70 dark:text-amber-400/70 hover:text-amber-700 dark:hover:text-amber-300 hover:bg-amber-500/10 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* How Tab behaves here, for a keyboard user. Visually hidden; the
                  textarea points at it. */}
              <span id={tabHintId} className="sr-only">
                {codeMode
                  ? 'Code mode: Tab indents four spaces and Enter keeps the indent. Press Shift+Tab to leave the writing area.'
                  : 'Tab inserts spaces. Press Shift+Tab to leave the writing area.'}
              </span>

              {/* The ruling is painted by `.editor-ruling` in index.css, on a
                  pseudo-element behind the three layers below. It is a function
                  of the reading size, so it reads the size from `--editor-fs`
                  and re-rules the moment the student zooms. The margin colour
                  is Band 1's red, handed over as a value (the same red the
                  wait card's exam booklet uses) so the CSS never writes a
                  second copy of the palette.

                  `flex-auto shrink-0` in a column body, not `min-h-full`: the
                  card states a min and a max height but never a height, so a
                  percentage of it resolved to nothing and the grid was only as
                  tall as its text. An empty draft was then ruled for three lines
                  over a blank card. Growing as a flex item fills the body with no
                  definite height needed, and never shrinking below the text keeps
                  a long draft scrolling. */}
              <div
                className="editor-ruling grid w-full relative z-10 flex-auto shrink-0"
                style={
                  {
                    '--editor-fs': `${internalFontSize}px`,
                    '--editor-margin': getBandHex(1),
                  } as React.CSSProperties
                }
              >
                {/* Invisible phantom div to force height based on content. The caret's
                    line is read from it too (see scrollCaretIntoView), so it must stay
                    one text node with the textarea's metrics. */}
                <div
                  ref={sizerRef}
                  className={`${gridStackItemStyles} invisible`}
                  style={{ fontSize: `${internalFontSize}px` }}
                >
                  {value + ' '}
                </div>

                {/* Textarea for input */}
                <textarea
                  data-writing-response=""
                  ref={textareaRef}
                  value={value}
                  onChange={(e) => {
                    onChange(e.target.value);
                    caretFollowRef.current = true;
                  }}
                  onKeyDown={handleKeyDown}
                  // Arrow keys, Home/End and click-to-place move the caret
                  // without changing the text, so onChange never fires.
                  onKeyUp={queueCaretScroll}
                  onClick={queueCaretScroll}
                  onPaste={refuseTransfer}
                  onDrop={refuseTransfer}
                  onFocus={() => setWriting(true)}
                  onBlur={() => {
                    setWriting(false);
                    onSave?.();
                  }}
                  // A name for the field: the placeholder is painted transparent
                  // and is not one for assistive technology.
                  aria-label={codeMode ? 'Your response (code)' : 'Your response'}
                  aria-describedby={tabHintId}
                  // Code is not prose: no tablet turning `print` into `Print`.
                  autoCorrect={codeMode ? 'off' : undefined}
                  autoCapitalize={codeMode ? 'off' : undefined}
                  placeholder={hintText}
                  disabled={disabled}
                  // The focus indicator moves to the scroll region around it
                  // (focus-within, inset): a textarea always matches
                  // :focus-visible, and the global rule's outline was being
                  // clipped by the card down to a single bar across the page.
                  // The placeholder attribute stays, for assistive technology
                  // and for anything that looks an empty field up by its
                  // prompt, but it is painted transparent: the same words are
                  // written on the first ruled line by the highlights layer
                  // below (see `hintText`), so they can sit on the rule the way
                  // typed text does rather than in the native placeholder's
                  // own box. A caret that lands behind the first letterform is
                  // still possible, and is the lesser cost.
                  className={`${gridStackItemStyles} bg-transparent text-transparent caret-[currentColor] resize-none border-none outline-none focus-visible:outline-none placeholder:text-transparent focus:ring-0 selection:bg-[rgb(var(--color-accent))]/20 z-10 h-full`}
                  style={{
                    fontSize: `${internalFontSize}px`,
                    // The caret takes the readiness hue when a live signal is
                    // present (non-neutral, non-exam), reinforcing the "filling
                    // in" as the draft develops; otherwise it keeps the tier
                    // accent. A hairline caret, never a surface under text.
                    caretColor: readinessAccent ? readinessAccent.hex : chroma.accent,
                  }}
                  spellCheck="false"
                />

                {/* Highlights Overlay. When the draft is empty this layer carries
                    the write-in invitation instead of highlights: the words are
                    set in the same layer, font and line metrics as typed text, so
                    they sit on the first ruled line exactly where the first
                    typed line would. It is removed the moment a character
                    exists, and mounting it again (the draft cleared) replays the
                    write-in, because the animations belong to the elements.
                    The invitation is written one word at a time (see
                    `renderWriteIn`), so a line that wraps is written in order. */}
                <div
                  className={`${gridStackItemStyles} pointer-events-none text-[rgb(var(--color-text-primary))] light:text-slate-800 z-0`}
                  style={{ fontSize: `${internalFontSize}px` }}
                  aria-hidden="true"
                >
                  {value === '' && hintText ? (
                    <span className="editor-hint-run">
                      <span className="editor-hint-words italic text-[rgb(var(--color-text-dim))]">
                        {renderWriteIn(hintText, chroma.accent)}
                      </span>
                    </span>
                  ) : (
                    highlightedContent
                  )}
                </div>
              </div>
            </div>

            {/* Footer Metrics: three groups on one gap scale.
              LEFT is the draft's status: the word count, then whether it is saved.
              MIDDLE is the readiness meter, which takes the spare width.
              RIGHT is the free-markings chip, then Evaluate.

              Gaps: 12px inside a group (gap-3), 16px between groups (gap-x-4), 8px
              between rows where the footer wraps (gap-y-2).

              Below `md` the footer is two rows: status and the chip, then the meter
              and Evaluate. From `md` it is one row with the meter growing to fill.
              The chip's `order-1` and the second row's `order-2` give that order
              without moving anything in the DOM, so a screen reader hears words,
              saved, chip, readiness, Evaluate at every width. The second row is
              `md:contents`, which lets its two items join the single row. */}
            <div
              ref={footerRef}
              className={`${CARD_FOOTER_BOX} ${isFocusMode ? FOCUS_SHORT_CLASSES.footer : ''} flex items-center transition-[box-shadow,border-color] duration-700 ease-in-out ${chroma.energy}`}
              style={{ minHeight: minFooterHeight || 52 }}
            >
              {/* Inner wrapper carries the row layout so its height stays
                content-driven — the outer box is inflated by the synced
                minFooterHeight and cannot be measured. */}
              <div
                ref={footerContentRef}
                className="w-full flex flex-wrap md:flex-nowrap items-center gap-x-4 gap-y-2"
              >
                {/* LEFT: the words, in lower case, as the panels below the card say
                  them ("174 words of about 40"). Words, and not also characters: a
                  character count is a text-editor habit, and nothing in this
                  application is measured in characters. */}
                <div className="flex flex-col justify-center items-start gap-x-3 gap-y-0.5 text-sm font-semibold tabular-nums text-[rgb(var(--color-text-primary))] select-none whitespace-nowrap">
                  <span>
                    {wordCount} {wordCount === 1 ? 'word' : 'words'}
                  </span>
                  {/* The draft saves itself a second after typing stops. Saying so
                    is the point: a student who cannot see that their work is kept
                    has no reason to believe it. Only shown once there is something
                    to lose. */}
                  {draftSaveFailed && value.trim() !== '' ? (
                    // The storage layer has failed (see useSyllabusData), so "Saved"
                    // would describe a store that is not taking writes. The same
                    // warning red as the header's storage badge, with its light partner.
                    <span
                      role="status"
                      aria-label="Your draft is not saving on this device"
                      title="Your draft is not saving on this device"
                      className="t-label flex items-center gap-1.5 text-red-700 dark:text-red-300"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                      Not saved
                    </span>
                  ) : (
                    draftSaved !== undefined &&
                    value.trim() !== '' && (
                      <span
                        role="status"
                        className={`t-label flex items-center gap-1.5 transition-colors ${
                          draftSaved
                            ? 'text-emerald-300 light:text-emerald-700'
                            : 'text-[rgb(var(--color-text-dim))]'
                        }`}
                        title={
                          draftSaved ? 'Your draft is saved on this device' : 'Saving your draft…'
                        }
                      >
                        {draftSaved ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <BandSpinner size="sm" className="opacity-50" />
                        )}
                        {draftSaved ? 'Saved' : 'Saving'}
                      </span>
                    )
                  )}
                </div>

                {/* Exam Mode has no readiness meter, so the exam clock takes the middle
                  of the row. This is the copy the student sees from the writing card
                  (see ExamClockChip). Where the timer strip is on the same screen
                  (index.css, `exam-footer-clock`) the copy is hidden and the row
                  keeps its shape, so the action stays at the right. */}
                {isExamMode && (
                  <div className="exam-footer-clock flex items-center min-w-0 lg:flex-1">
                    <ExamClockChip />
                  </div>
                )}

                {/* RIGHT, first: the free-markings chip (see FreeEvalCounter). */}
                {footerCounter}

                {/* MIDDLE and RIGHT's action. The completeness word lives on the
                  ReadinessMeter, beside the bar and the figure it belongs to, and
                  nowhere else in the footer. The target band is stated once, in
                  the header chip above. */}
                <div className="order-2 w-full flex items-center gap-3 md:contents">
                  {/* Only while the response is empty, as the offer always was. It is
                      in the footer so the ruled lines stay clear for the first words. */}
                  {!value && !disabled && (
                    <HandwritingWellPrompt
                      locked={handwritingLocked}
                      onOpen={() => openHandwriting()}
                    />
                  )}
                  {footerProgress}
                  <div className="flex md:order-2 max-md:ml-auto">{footerAction}</div>
                </div>
              </div>
            </div>
            {busyOverlay}
          </div>
          {fileDragging && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-[2px] z-30 flex items-center justify-center p-6 bg-[rgb(var(--color-bg-surface))]/85 backdrop-blur-sm border-2 border-dashed border-[rgb(var(--color-accent))] rounded-surface-inner"
            >
              <p className="t-label text-[rgb(var(--color-text-primary))] text-center">
                Drop a photo or PDF of your handwritten answer
              </p>
            </div>
          )}
          {handwritingRequest && (
            <HandwritingUploadDialog
              key={handwritingRequest.id}
              files={handwritingRequest.files}
              value={value}
              codeMode={codeMode}
              questionText={questionText}
              onApply={(next) => onChange(next)}
              onClose={() => setHandwritingRequest(null)}
            />
          )}
        </div>
      </div>
    );
  }
);

Editor.displayName = 'Editor';

export default Editor;
