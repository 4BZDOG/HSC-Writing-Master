import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Prompt, SampleAnswer, UserRole } from '../types';
import { canCurateContent, canUseAiGeneration } from '../utils/permissions';
import { renderFormattedText, getBandConfig, cleanMarkdown } from '../utils/renderUtils';
import { getCommandTermInfo, getPromptTermInfo } from '../data/commandTerms';
import { promptBandForMark } from '../utils/guideBands';
import {
  ORIGIN_LABEL,
  ORIGIN_ORDER,
  describeOrigin,
  isOwnSample,
  originNote,
  originOf,
  type SampleOrigin,
} from '../utils/sampleAuthorship';
import { splitReadableSamples } from '../utils/readableSamples';
import {
  onText,
  prescribedTextsOf,
  rememberText,
  rememberedTextAmong,
} from '../utils/prescribedTextChoice';
import { AccordionSection } from './ReferenceMaterials';
import { LadderRowGutter, ladderBandVars } from './LadderRow';
import {
  LADDER_DISCLOSURE,
  LADDER_EDGE_OPEN,
  LADDER_EDGE_SHUT,
  LADDER_FILL,
  LADDER_NOTE,
  LADDER_NOTE_GLYPH,
  LADDER_NOTE_LABEL,
  LADDER_PANE,
  LADDER_ROW,
  LADDER_ROW_ACCENT_PHONE,
  LADDER_SOLID,
  LADDER_STACK,
} from '../utils/ladderChrome';
import {
  criterionForMark,
  parseMarkingCriteria,
  questionCeilingBand,
  type MarkingCriteriaItem,
} from '../utils/markingGuideParse';
import {
  announceLinkedExemplar,
  clearLinkedExemplar,
  nearestExemplarMark,
  requestOpenCriterion,
  useOpenExemplarRequest,
} from '../utils/ladderLink';
import {
  SAMPLE_ABOUT,
  SAMPLE_ACTION,
  SAMPLE_ACTION_DIVIDER,
  SAMPLE_ACTION_GROUP,
  SAMPLE_ACTION_PHONE_ICON,
  SAMPLE_ACTION_ICON,
  SAMPLE_ACTIONS,
  SAMPLE_AI_BUTTON,
  SAMPLE_ANSWER,
  SAMPLE_CRITERION_LINK_PHONE,
  SAMPLE_CAROUSEL,
  SAMPLE_CAROUSEL_BUTTON,
  SAMPLE_CAROUSEL_COUNT,
  SAMPLE_COMMENTARY,
  SAMPLE_COMMENTARY_HEAD,
  SAMPLE_CRITERION_LABEL_FULL,
  SAMPLE_CRITERION_LABEL_SHORT,
  SAMPLE_CRITERION_LINK,
  SAMPLE_DISCLOSURE_OPEN,
  SAMPLE_EMPTY,
  SAMPLE_LOCKED,
  SAMPLE_LOCKED_CTA,
  SAMPLE_NEXT,
  SAMPLE_NOTE_TEXT,
  SAMPLE_NOTE_TOGGLE,
  SAMPLE_PAGE,
  SAMPLE_PAGE_BAR,
  SAMPLE_PAGE_BAR_CHIP,
  SAMPLE_PAGE_FOOT,
  SAMPLE_PAGE_TEXT,
  SAMPLE_PICKER,
  SAMPLE_PICKER_MORE,
  SAMPLE_PICKER_ROW,
  SAMPLE_PICKER_TAB,
  SAMPLE_PICKER_TAB_IDLE,
  SAMPLE_ROW_FIGURE,
  SAMPLE_ROW_HEAD,
  SAMPLE_ROW_META,
  SAMPLE_ROW,
  SAMPLE_ROW_PREVIEW,
  SAMPLE_TOOLS,
  SAMPLE_ZONES,
  SAMPLE_ZOOM,
  SAMPLE_ZOOM_BUTTON,
  SAMPLE_ZOOM_VALUE,
  ZONE_FIGURE,
  ZONE_LABEL,
} from '../utils/sampleAnswerChrome';
import SampleAnswerRevisionModal from './SampleAnswerRevisionModal';
import SampleAnswerEditorModal from './SampleAnswerEditorModal';
import ConfirmationModal from './ConfirmationModal';
import { READING_SIZE_DEFAULT, canStepReadingSize, stepReadingSize } from '../utils/readingSize';
import {
  ChevronDown,
  FileText,
  Sparkles,
  Repeat,
  Trash2,
  Pencil,
  ChevronLeft,
  ChevronRight,
  User as UserIcon,
  BookOpen,
  Zap,
  ArrowUp,
  Copy,
  Check,
  X,
  Bookmark,
  ZoomIn,
  ZoomOut,
  Lightbulb,
  RefreshCw,
  Flag,
  Lock,
  ListChecks,
  MessageSquareQuote,
} from 'lucide-react';
import { useAnswerMetrics } from '../hooks/useAnswerMetrics';
import { usePhoneWidth } from '../hooks/usePhoneWidth';
import { usePromptSharing } from '../hooks/usePromptSharing';
import type { PromptSharing } from '../services/studentSharingService';
import { ownShareStatus, type OwnShareStatus } from '../utils/ownAnswerSharing';
import AnswerMetricsDisplay from './AnswerMetricsDisplay';
import { freeTierLimits } from '../services/planPolicy';
import {
  describeAccess,
  isFeatureLocked,
  isSampleAnswerLocked,
  planLabelForFeature,
  requestUpgrade,
} from '../services/entitlements';
import { PlusLockChip } from './UpgradeModal';
import type { SyllabusKeywordContext } from '../services/geminiService';
import { useViewer } from '../utils/viewerContext';
import { marksLabel } from '../utils/marksLabel';
import OwnAnswerSharing from './OwnAnswerSharing';
import BandSpinner from './BandSpinner';
import { lazyDialog } from './lazyDialog';

const FlagContentModal = lazyDialog(() => import('./FlagContentModal'));
const RecalibrateSamplesModal = lazyDialog(() => import('./RecalibrateSamplesModal'));
const SampleAnswerGeneratorModal = lazyDialog(() => import('./SampleAnswerGeneratorModal'));

/** Words in an exemplar, counted the way the live word guide counts a draft. */
const countWords = (text: string | undefined): number =>
  (text || '').trim().split(/\s+/).filter(Boolean).length;

interface GroupedSampleAnswers {
  mark: number;
  answers: SampleAnswer[];
  /** Band for this mark level, derived via the Verb Gate (promptBandForMark). */
  calculatedBand: number;
}

/** "1 word", "126 words". */
const wordsLabel = (text: string | undefined): string => {
  const words = countWords(text);
  return `${words} ${words === 1 ? 'word' : 'words'}`;
};

/** Exemplar chips shown at a mark level before the rest fold behind "+N more". */
const VISIBLE_VARIANTS = 4;

/** The panel's filter: every answer, the student's own, or one kind of author. */
type OriginFilter = 'all' | 'yours' | SampleOrigin;
// Spelt out rather than built from sampleAuthorship's lists at module load, which
// the eager-read check refuses (an import read at init can sit on a chunk cycle).
const ORIGIN_FILTERS: OriginFilter[] = ['all', 'yours', 'official', 'human', 'ai-human', 'ai'];
const filterLabel = (option: OriginFilter): string =>
  option === 'all' ? 'All' : option === 'yours' ? 'Yours' : ORIGIN_LABEL[option];

/** The filter's chips: a 44px target on a touch screen, the compact chip from `sm`. */
const SAMPLE_FILTER_CHIP =
  't-label inline-flex items-center gap-1.5 min-h-11 sm:min-h-8 px-3 rounded-full border transition-colors duration-200 touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))]/50';
const SAMPLE_FILTER_CHIP_ON =
  'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900';
const SAMPLE_FILTER_CHIP_OFF =
  'border-slate-400 bg-white/70 text-slate-800 can-hover:hover:border-slate-600 dark:border-white/20 dark:bg-white/5 dark:text-slate-200 dark:can-hover:hover:border-white/40';

/**
 * Provenance, in one word — the single thing that most distinguishes two
 * exemplars sitting at the same mark. Shared by the badge and the variant
 * picker so a sample cannot be called "Official" in one and "AI Model" in the
 * other.
 */
const sourceLabel = (
  sample: Pick<SampleAnswer, 'source' | 'derivedFromStudent' | 'authorship'>
): string => ORIGIN_LABEL[originOf(sample)];

/**
 * Reading order within one mark level: verified HSC exemplars first, then real
 * student work, then AI rewrites of student work, then clean-room AI. It is a
 * confidence ordering — the exemplar a student should read FIRST is the one
 * closest to a real marked HSC response — and it makes "1 of 5" mean something
 * predictable rather than reflecting the order they happened to be generated.
 */
const byTrustworthiness = (a: SampleAnswer, b: SampleAnswer): number => {
  const rank = (s: SampleAnswer) => ORIGIN_ORDER.indexOf(originOf(s));
  return rank(a) - rank(b) || (a.id > b.id ? 1 : a.id < b.id ? -1 : 0);
};

/** The shape every header chip shares. Their tone is theirs, below. */
const CHIP = 't-label inline-flex items-center gap-1 px-2 py-0.5 rounded-full border';

/**
 * The tone of each source. A source is not a band, so these name the palette
 * directly, and they stay with the one component that draws them. Every ink is
 * tuned for its own ground: the light ink is the deeper step, because the band wash
 * under the row is the lighter ground.
 */
const SOURCE_TONE: Record<SampleOrigin, string> = {
  human:
    'border-blue-600/40 bg-blue-500/10 text-blue-800 dark:border-blue-400/40 dark:text-blue-300',
  official:
    'border-amber-600/50 bg-amber-500/10 text-amber-800 dark:border-amber-400/40 dark:text-amber-300',
  'ai-human':
    'border-violet-600/40 bg-violet-500/10 text-violet-800 dark:border-violet-400/40 dark:text-violet-300',
  ai: 'border-slate-400 bg-white/70 text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-300',
};

/**
 * The upgrade's amber. Amber is the plan's colour throughout the app, and a lock is a
 * state of the exemplar and not a band, so it is drawn here, with the component
 * that shows the lock, and not in the neutral chrome. Each ink is the deeper step on
 * the light ground, as the source tones are.
 */
const AI_LOCKED =
  'flex items-center gap-2 min-h-11 sm:min-h-0 px-3 py-1.5 rounded-lg border border-amber-500/50 bg-amber-50 text-amber-800 shadow-sm dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-300 t-label transition-[box-shadow] duration-200 touch-manipulation active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-600/50 dark:focus-visible:ring-amber-300/60';

/** The upgrade button's fill, added to the chrome's shape on the locked card. */
const LOCK_CTA = 'bg-amber-400 hover:bg-amber-300';

/** The hover of the destructive action, "Delete": red, on a device that hovers, so a tap
 *  does not leave it red. Red is also Band 1's hue, which is why it is drawn here with
 *  the other semantic accents and not in the neutral chrome. */
const DANGER_HOVER = 'can-hover:hover:text-red-700 dark:can-hover:hover:text-red-400';

/** An exemplar's icon action while it is flagged for review: the flag's amber. */
const FLAG_ACTIVE =
  'flex items-center justify-center min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-2 sm:p-1.5 rounded-lg text-amber-800 bg-amber-500/10 dark:text-amber-300 dark:bg-amber-400/10 transition-colors duration-200 touch-manipulation active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60';

/** What the "Yours" chip adds about sharing. */
const OWN_CHIP: Record<OwnShareStatus, string> = {
  shared: 'shared',
  checking: 'being checked',
  declined: 'private',
  'can-share': 'not shared',
  older: 'private',
  'ai-wording': 'private',
  private: 'private',
};

/** Who wrote an exemplar: an official HSC answer, a student unaided ("Human
 *  written"), a student and the AI together ("AI + human": the AI's rewrite of a
 *  student's answer, or a student's answer built from that rewrite), or the AI
 *  alone. Each has its own tone. A sample saved from this student's own marking
 *  also says "Yours". */
const SourceBadge: React.FC<
  Pick<SampleAnswer, 'source' | 'derivedFromStudent' | 'authorship' | 'savedAt'> & {
    /** On the model answer's solid band head, where the tinted tones would sit on a
     *  colour of their own: a white pill with slate ink holds its contrast on all six. */
    onSolid?: boolean;
    /** Where the student's own answer stands with sharing, once it is known. */
    shareStatus?: OwnShareStatus | null;
  }
> = ({ onSolid = false, shareStatus, ...sample }) => {
  const origin = originOf(sample);
  const tone = SOURCE_TONE[origin];
  const label = ORIGIN_LABEL[origin];
  const own = isOwnSample(sample);

  return (
    <>
      <span
        title={describeOrigin(sample)}
        className={`${CHIP} ${onSolid ? SAMPLE_PAGE_BAR_CHIP : tone}`}
      >
        {origin === 'ai-human' ? (
          <span className="inline-flex items-center gap-0.5">
            <UserIcon className="w-2.5 h-2.5" aria-hidden="true" />
            <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
          </span>
        ) : origin === 'official' ? (
          <BookOpen className="w-2.5 h-2.5" aria-hidden="true" />
        ) : origin === 'human' ? (
          <UserIcon className="w-2.5 h-2.5" aria-hidden="true" />
        ) : (
          <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
        )}
        {label}
      </span>
      {/* Saved from this student's own marking or improving, so they can find their
          own work among the course's exemplars. */}
      {own && (
        <span
          title="Saved from your own marking"
          className={`${CHIP} ${onSolid ? SAMPLE_PAGE_BAR_CHIP : SOURCE_TONE.ai}`}
        >
          {shareStatus ? `Yours · ${OWN_CHIP[shareStatus]}` : 'Yours'}
        </span>
      )}
    </>
  );
};

/**
 * The prescribed text an exemplar writes on, beside its source, on a question each
 * student answers on their own text. Shut, a row previews one exemplar; this says
 * which text it is on, so "693 words" is not read as an answer on the student's.
 */
const TextBadge: React.FC<{ text?: string; onSolid?: boolean }> = ({ text, onSolid = false }) =>
  text ? (
    <span
      title={`Written on ${text}`}
      className={`${CHIP} ${
        onSolid
          ? SAMPLE_PAGE_BAR_CHIP
          : 'border-slate-300 bg-white/70 text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-200'
      }`}
    >
      <BookOpen className="w-2.5 h-2.5" aria-hidden="true" />
      {text}
    </span>
  ) : null;

/**
 * One mark level, drawn as a ladder row: the same gutter, edge and wash as the
 * Marking Guide's row for the same mark, so the two panels line up when they are
 * open side by side.
 *
 * Shut, the whole body is one disclosure button: the source, the length and the
 * opening of the exemplar. Open, the body is two labelled zones read top to bottom:
 * the answer on its paper with the exemplar selector above it (the paper's head is
 * the band's solid bar, with a jump to the criterion in the Marking Guide), and the
 * marker's commentary, which sits outside the paper on the desk.
 *
 * While a row is open it tells the Marking Guide so, and the guide lights the
 * criterion this mark answers to. The criterion itself is not repeated here.
 */
interface ExemplarRowProps {
  group: GroupedSampleAnswers;
  prompt: Prompt;
  isOpen: boolean;
  onToggle: () => void;
  /** Absent for a student — see the note on the button itself. */
  onUseSample?: (answer: string) => void;
  onRevise: (sample: SampleAnswer) => void;
  onEdit: (sample: SampleAnswer) => void;
  onDelete: (id: string) => void;
  onFlag: (sample: SampleAnswer) => void;
  canModify: boolean;
  fontSize: number;
  /** The guide's row for this level, when the guide has one. */
  criterion?: MarkingCriteriaItem;
  /** The mark of the level above this one, when there is one to compare with. */
  nextMark?: number;
  /** Opens another level and moves the reader to it. */
  onOpenLevel: (mark: number) => void;
  /** The student's sharing on this question, or null when nothing is known of it. */
  sharing: PromptSharing | null;
  onRefreshSharing: () => Promise<PromptSharing | null>;
}

const ExemplarRow: React.FC<ExemplarRowProps> = React.memo(
  ({
    group,
    prompt,
    isOpen,
    onToggle,
    onUseSample,
    onRevise,
    onEdit,
    onDelete,
    onFlag,
    canModify,
    fontSize,
    criterion,
    nextMark,
    onOpenLevel,
    sharing,
    onRefreshSharing,
  }) => {
    useViewer(); // The lock below reads the plan from storage: draw again when the account changes.
    const [currentIndex, setCurrentIndex] = useState(0);
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
    const [feedbackExpanded, setFeedbackExpanded] = useState(true);
    // A generated batch can leave a dozen exemplars at one mark. The picker
    // shows the first few — which, after the trustworthiness sort, are the ones
    // worth reading first — and keeps the rest one click away rather than
    // spending four rows of chips on near-identical AI variations.
    const [showAllVariants, setShowAllVariants] = useState(false);
    // The disclosure's body, the notes' body and the picker's ids: the disclosure
    // names the first by aria-controls, the picker's tabs and the paper name each other.
    const bodyId = useId();
    const notesId = useId();
    const pickerId = useId();
    const paperId = useId();
    const phone = usePhoneWidth();
    // The tabs by index, so the arrow keys can move focus with the selection.
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
    // The copy button's result, "Copied" or "Couldn't copy", and its timer. It is cleared when the row unmounts, so it
    // cannot set state on a row that has gone.
    const copiedTimer = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
    // Stepping past the fold with the header arrows opens the strip rather
    // than leaving the reader on an exemplar no chip is highlighting.
    const visibleVariants =
      showAllVariants || currentIndex >= VISIBLE_VARIANTS
        ? group.answers
        : group.answers.slice(0, VISIBLE_VARIANTS);

    // An open row is the exemplar the student is reading, so the Marking Guide is told
    // which mark that is and lights its criterion. The cleanup runs when the row shuts,
    // when the panel folds (the rows unmount) and when the question changes.
    const promptId = prompt.id;
    const groupMark = group.mark;
    useEffect(() => {
      if (!isOpen) return undefined;
      announceLinkedExemplar(promptId, groupMark);
      return () => clearLinkedExemplar(promptId, groupMark);
    }, [isOpen, promptId, groupMark]);

    useEffect(() => {
      if (currentIndex >= group.answers.length && group.answers.length > 0) {
        setCurrentIndex(group.answers.length - 1);
      }
    }, [group.answers.length, currentIndex]);

    const currentSample = group.answers[currentIndex];
    const safeAnswer = currentSample?.answer || '';
    // Band number AND colour both come from the Verb Gate (promptBandForMark) —
    // so a Band 5 is always blue, and this row mirrors the Marking Guide's row
    // for the same mark exactly.
    const displayBand = group.calculatedBand;
    // The server's word where it has one, the client's rule otherwise.
    //
    // `withheld` is set by the curriculum loader on the rows that came back
    // from `withheld_sample_answers()` — exemplars the policy refused to send,
    // so there is no prose here to reveal. `isSampleAnswerLocked` still runs
    // for the local library, which never went near a server and therefore has
    // nothing to withhold; it is the same rule, applied where it is the only
    // one available.
    const locked = Boolean(currentSample?.withheld) || isSampleAnswerLocked(displayBand);
    const bandConfig = useMemo(() => getBandConfig(displayBand), [displayBand]);
    const metrics = useAnswerMetrics(safeAnswer, prompt.keywords);
    // The opening of the exemplar, cleaned the way Use and Copy clean it, and
    // never drawn for a locked one.
    const preview = useMemo(
      () => (locked || !safeAnswer ? '' : cleanMarkdown(safeAnswer)),
      [locked, safeAnswer]
    );

    if (!currentSample) return null;

    // The carousel's buttons are siblings of the disclosure, not children of it, so
    // a press here never reaches the row's toggle and needs no `stopPropagation`.
    const handleNext = () => {
      setCurrentIndex((prev) => (prev + 1) % group.answers.length);
    };

    const handlePrev = () => {
      setCurrentIndex((prev) => (prev - 1 + group.answers.length) % group.answers.length);
    };

    const handleUseSample = () => {
      if (!onUseSample) return;
      onUseSample(cleanMarkdown(currentSample.answer));
    };

    const handleCopy = async () => {
      let result: 'copied' | 'failed' = 'copied';
      try {
        await navigator.clipboard.writeText(cleanMarkdown(currentSample.answer));
      } catch {
        // The browser refused the clipboard. Say so, or the press looks like it
        // worked. The text is still on the page to select by hand.
        result = 'failed';
      }
      setCopyState(result);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopyState('idle'), 2500);
    };

    // The selector is a tablist, so it takes the arrow keys, Home and End, and only the
    // selected tab sits in the tab order. Moving the selection moves focus with it.
    const handleTabKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
      const last = visibleVariants.length - 1;
      const next =
        event.key === 'ArrowRight'
          ? currentIndex >= last
            ? 0
            : currentIndex + 1
          : event.key === 'ArrowLeft'
            ? currentIndex <= 0
              ? last
              : currentIndex - 1
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? last
                : null;
      if (next === null) return;
      event.preventDefault();
      setCurrentIndex(next);
      tabRefs.current[next]?.focus();
    };

    const copyLabel =
      copyState === 'copied' ? 'Copied' : copyState === 'failed' ? "Couldn't copy" : 'Copy';
    const shareStatus = ownShareStatus(currentSample, prompt.sampleAnswers ?? [], sharing);
    const flagged = currentSample.contentFlag?.status === 'open';
    const hasPicker = group.answers.length > 1;
    const hiddenVariants = group.answers.length - visibleVariants.length;

    return (
      <div
        data-exemplar-row
        style={ladderBandVars(displayBand)}
        className={`${LADDER_ROW} ${isOpen ? `${LADDER_EDGE_OPEN} ${LADDER_ROW_ACCENT_PHONE}` : LADDER_EDGE_SHUT} ${LADDER_FILL} ${SAMPLE_ROW}`}
      >
        <LadderRowGutter
          band={displayBand}
          markLabel={String(group.mark)}
          total={prompt.totalMarks}
          edge={isOpen ? 'open' : 'shut'}
          phoneGutter={isOpen ? 'strip' : 'narrow'}
          alignTop={isOpen}
        />

        <div className="flex-1 min-w-0 flex flex-col">
          {/* The header line. The disclosure is the whole of it while the row is
              shut, and the carousel's arrows are its siblings while it is open,
              so no button is ever inside another. Open, the source, the length and
              the lock move to the paper, which is where the answer is labelled. */}
          <div className="flex items-stretch">
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={isOpen}
              aria-controls={bodyId}
              data-exemplar-mark={group.mark}
              className={isOpen ? SAMPLE_DISCLOSURE_OPEN : `${LADDER_DISCLOSURE} flex-1 min-w-0`}
            >
              {/* The mark is in the gutter, but a screen reader reads the row from
                  its disclosure, so the mark is named here as well. */}
              <span className="sr-only">
                {group.mark}/{marksLabel(prompt.totalMarks)},{' '}
              </span>
              <span className={SAMPLE_ROW_HEAD}>
                <span className={SAMPLE_ROW_META}>
                  {/* Open on a phone, the gutter is a bare strip, so the mark is shown
                      here. The line above already names it to a screen reader. */}
                  {isOpen && phone && (
                    <span aria-hidden="true" data-phone-mark className={SAMPLE_ROW_FIGURE}>
                      {group.mark}/{prompt.totalMarks}
                    </span>
                  )}
                  {/* The same line whether the row is open or shut: the source and the
                      text, the flag, the length and the exemplar count. The open row
                      does not restate its summary, because the gutter (or, on a
                      phone, the figure above) already gives the mark. */}
                  {locked ? (
                    <span
                      className={`${CHIP} border-slate-500 text-slate-700 dark:border-white/25 dark:text-slate-300`}
                    >
                      <Lock className="w-2.5 h-2.5" aria-hidden="true" /> Locked
                    </span>
                  ) : (
                    <>
                      <SourceBadge
                        source={currentSample.source}
                        derivedFromStudent={currentSample.derivedFromStudent}
                        authorship={currentSample.authorship}
                        savedAt={currentSample.savedAt}
                        shareStatus={shareStatus}
                      />
                      <TextBadge text={currentSample.prescribedText} />
                    </>
                  )}
                  {/* The flag stays in the header whether the row is open or shut, so it
                      is seen at a glance. */}
                  {flagged && (
                    <span
                      title={`Flagged for review: ${currentSample.contentFlag?.reason}`}
                      className={`${CHIP} border-amber-600/50 bg-amber-500/10 text-amber-800 dark:border-amber-400/40 dark:text-amber-300`}
                    >
                      <Flag className="w-2.5 h-2.5 fill-current" aria-hidden="true" /> Flagged
                    </span>
                  )}
                  {!locked && (
                    <span className={SAMPLE_ROW_FIGURE}>{wordsLabel(currentSample.answer)}</span>
                  )}
                  {hasPicker && (
                    <span className={SAMPLE_ROW_FIGURE}>{group.answers.length} answers</span>
                  )}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={`mt-0.5 w-4 h-4 shrink-0 text-slate-600 dark:text-slate-300 transition-transform duration-500 ${isOpen ? 'rotate-180' : ''}`}
                />
              </span>
              {!isOpen && preview && <span className={SAMPLE_ROW_PREVIEW}>{preview}</span>}
            </button>

            {isOpen && phone && criterion && (
              <button
                type="button"
                onClick={() => requestOpenCriterion(prompt.id, group.mark)}
                aria-label={`View marking criterion for ${group.mark} ${group.mark === 1 ? 'mark' : 'marks'}`}
                className={SAMPLE_CRITERION_LINK_PHONE}
              >
                <ListChecks className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Criterion
              </button>
            )}
            {isOpen && hasPicker && (
              <div className={SAMPLE_CAROUSEL}>
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label="Previous sample"
                  className={SAMPLE_CAROUSEL_BUTTON}
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                {/* "2 of 3", not a bare "2": the position is meaningless
                    without the total, and a batch of exemplars now arrives
                    several at a time. */}
                <span className={SAMPLE_CAROUSEL_COUNT} aria-live="polite">
                  {currentIndex + 1}/{group.answers.length}
                </span>
                <button
                  type="button"
                  onClick={handleNext}
                  aria-label="Next sample"
                  className={SAMPLE_CAROUSEL_BUTTON}
                >
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {/* The open part. `inert` while shut, so nothing in it is reachable
              from the keyboard or read out while the row is closed. */}
          <div
            id={bodyId}
            inert={!isOpen}
            className={`grid transition-[grid-template-rows,opacity] duration-500 ease-in-out ${isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
          >
            <div className="overflow-hidden min-h-0">
              <div className={isOpen ? `${LADDER_PANE} max-sm:px-0 max-sm:pt-0` : LADDER_PANE}>
                <div className={SAMPLE_ZONES}>
                  {/* Zone one: the answer. The selector sits above the paper because it
                      chooses which paper is shown, and the paper is the centre of the
                      row. The paper is headed by the band's solid bar, and its foot holds
                      the metrics and the actions, so they belong to the answer. */}
                  <div role="group" aria-label="Sample answer" className={SAMPLE_ANSWER}>
                    {hasPicker && (
                      <div className={SAMPLE_PICKER_ROW}>
                        <div
                          role="tablist"
                          aria-label="Answers at this mark"
                          className={SAMPLE_PICKER}
                          onKeyDown={handleTabKey}
                        >
                          {visibleVariants.map((sample, i) => {
                            const isCurrent = i === currentIndex;
                            return (
                              <button
                                key={sample.id}
                                ref={(el) => {
                                  tabRefs.current[i] = el;
                                }}
                                id={`${pickerId}-tab-${i}`}
                                type="button"
                                role="tab"
                                aria-selected={isCurrent}
                                tabIndex={isCurrent ? 0 : -1}
                                onClick={() => setCurrentIndex(i)}
                                className={`${SAMPLE_PICKER_TAB} ${
                                  isCurrent
                                    ? `${LADDER_SOLID} border-transparent shadow-sm`
                                    : SAMPLE_PICKER_TAB_IDLE
                                }`}
                              >
                                {sample.prescribedText ?? sourceLabel(sample)}{' '}
                                <span className="font-normal tabular-nums">
                                  {isOwnSample(sample) ? '· yours ' : ''}·{' '}
                                  {countWords(sample.answer)}w
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {hiddenVariants > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowAllVariants(true)}
                            className={SAMPLE_PICKER_MORE}
                          >
                            +{hiddenVariants} more
                          </button>
                        )}
                      </div>
                    )}

                    <div
                      id={paperId}
                      role={hasPicker ? 'tabpanel' : undefined}
                      aria-labelledby={hasPicker ? `${pickerId}-tab-${currentIndex}` : undefined}
                      className={SAMPLE_PAGE}
                    >
                      {/* The paper's head: the band's solid bar, the same bold heading the
                          criterion used to carry. The length, the source and the lock are
                          named once: in the header while the row is shut, and here while it
                          is open. The open body stays mounted through its collapse, so this
                          bar would otherwise repeat the header's figures. The jump to the
                          criterion is drawn only when the guide has a row for this level. */}
                      {!phone && (
                        <div className={`${SAMPLE_PAGE_BAR} ${LADDER_SOLID}`}>
                          <span className="flex items-center gap-2 max-sm:hidden">
                            <span className={ZONE_LABEL}>Sample answer</span>
                            <span className={ZONE_FIGURE} aria-hidden="true">
                              ·
                            </span>
                            <span className={ZONE_FIGURE}>
                              {group.mark}/{prompt.totalMarks}
                            </span>
                          </span>
                          {criterion && (
                            <button
                              type="button"
                              onClick={() => requestOpenCriterion(prompt.id, group.mark)}
                              aria-label={`View marking criterion for ${group.mark} ${group.mark === 1 ? 'mark' : 'marks'}`}
                              title="Open this level in the Marking Guide"
                              className={SAMPLE_CRITERION_LINK}
                            >
                              <ListChecks className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              {/* Both labels are in the DOM; the head's width picks one. The
                                aria-label above names the full jump at every width. */}
                              <span className={SAMPLE_CRITERION_LABEL_FULL}>
                                View marking criterion
                              </span>
                              <span className={SAMPLE_CRITERION_LABEL_SHORT} aria-hidden="true">
                                Criterion
                              </span>
                            </button>
                          )}
                        </div>
                      )}

                      {locked ? (
                        // A locked exemplar is a locked exemplar, not a blurred one.
                        // schema.sql §25 stops sending the prose, so there is nothing
                        // here to blur: the card says which band it is, that it exists,
                        // and what covers it.
                        <div className="p-3 sm:p-4">
                          <div className={SAMPLE_LOCKED}>
                            <div className="w-10 h-10 rounded-tile flex items-center justify-center border border-amber-500/40 bg-amber-400/15">
                              <Lock
                                className="w-5 h-5 text-amber-700 dark:text-amber-400"
                                aria-hidden="true"
                              />
                            </div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-white">
                              A Band {displayBand} answer at {group.mark}/{prompt.totalMarks}
                            </p>
                            <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 max-w-xl">
                              This answer is ready to read. Your plan covers sample answers up to
                              Band {freeTierLimits().maxSampleBand}.{' '}
                              {describeAccess('sampleAnswers').explanation}
                            </p>
                            <button
                              onClick={() => requestUpgrade('sampleAnswers')}
                              className={`${SAMPLE_LOCKED_CTA} ${LOCK_CTA}`}
                            >
                              {describeAccess('sampleAnswers').ctaLabel}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Who wrote it, in a sentence. The badge above has the same
                              words as a tooltip, which a touch screen never shows. */}
                          <p className={SAMPLE_ABOUT}>{originNote(currentSample)}</p>
                          {/* The exemplar, in the reading face at the shared size. */}
                          <div className={SAMPLE_PAGE_TEXT} style={{ fontSize: `${fontSize}px` }}>
                            {renderFormattedText(
                              currentSample.answer,
                              prompt.keywords,
                              prompt.verb
                            )}
                          </div>

                          <div className={SAMPLE_PAGE_FOOT}>
                            <div className={SAMPLE_ACTIONS}>
                              {/* The word count is in the paper's bar, so the metrics show
                                  the keywords only. */}
                              <AnswerMetricsDisplay
                                metrics={metrics}
                                showLabel={false}
                                showWords={false}
                              />

                              <div className={SAMPLE_ACTION_GROUP}>
                                {/* "Use" writes the exemplar straight into the student's
                                    draft, which is the one thing the writing surface refuses
                                    to let a student do by hand: paste is blocked there so a
                                    response is the student's own writing. It is handed down
                                    only to a curator, who moves exemplars through the editor
                                    as part of the job — for a student the exemplar stays
                                    something to read and compare against. */}
                                {onUseSample && (
                                  <button
                                    type="button"
                                    onClick={handleUseSample}
                                    title="Load this exemplar into the writing surface"
                                    aria-label="Use"
                                    className={`${SAMPLE_ACTION} ${SAMPLE_ACTION_PHONE_ICON}`}
                                  >
                                    <Copy className="w-3 h-3" aria-hidden="true" />
                                    <span className="max-sm:hidden">Use</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={handleCopy}
                                  aria-label={copyLabel}
                                  className={`${SAMPLE_ACTION} ${SAMPLE_ACTION_PHONE_ICON}`}
                                >
                                  {copyState === 'copied' ? (
                                    <Check className="w-3 h-3" aria-hidden="true" />
                                  ) : copyState === 'failed' ? (
                                    <X className="w-3 h-3" aria-hidden="true" />
                                  ) : (
                                    <FileText className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span className="max-sm:hidden">{copyLabel}</span>
                                </button>
                                <span role="status" className="sr-only">
                                  {copyState === 'copied'
                                    ? 'Answer copied'
                                    : copyState === 'failed'
                                      ? "Couldn't copy. Select the text and copy it instead."
                                      : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onFlag(currentSample)}
                                  className={flagged ? FLAG_ACTIVE : SAMPLE_ACTION_ICON}
                                  title={
                                    flagged
                                      ? 'This answer is flagged for review. Open the flag.'
                                      : 'Does something look wrong? Flag this answer for review'
                                  }
                                >
                                  <Flag
                                    className={`w-3.5 h-3.5 ${flagged ? 'fill-current' : ''}`}
                                    aria-hidden="true"
                                  />
                                </button>
                                {canModify && (
                                  <>
                                    <span className={SAMPLE_ACTION_DIVIDER} aria-hidden="true" />
                                    <button
                                      type="button"
                                      onClick={() => onRevise(currentSample)}
                                      className={SAMPLE_ACTION_ICON}
                                      title="Revise with AI"
                                    >
                                      <Repeat className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onEdit(currentSample)}
                                      className={SAMPLE_ACTION_ICON}
                                      title="Edit manually"
                                    >
                                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onDelete(currentSample.id)}
                                      className={`${SAMPLE_ACTION_ICON} ${DANGER_HOVER}`}
                                      title="Delete"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* The student's own answer says who else can read it, and can be shared. */}
                  {sharing && shareStatus && (
                    <OwnAnswerSharing
                      key={currentSample.id}
                      promptId={prompt.id}
                      sample={currentSample}
                      status={shareStatus}
                      sharing={sharing}
                      onRefresh={onRefreshSharing}
                    />
                  )}

                  {/* Zone two: the marker's commentary. It sits outside the paper, on the
                      desk, with a solid band bar down its edge. Its one label is the head
                      below: the feedback is the commentary, so it carries no label of its
                      own, and only the Coach's Tip, which is a different thing, is named.
                      The notes fold away from the reader's own toggle. A locked exemplar
                      shows no notes: the lock covers the commentary as much as the text. */}
                  {!locked && (currentSample.quickTip || currentSample.feedback) && (
                    <div
                      role="group"
                      aria-label="Marker's commentary"
                      className={`${SAMPLE_COMMENTARY} ${LADDER_EDGE_OPEN}`}
                    >
                      <div className={SAMPLE_COMMENTARY_HEAD}>
                        <span
                          className={`flex items-center gap-2 whitespace-nowrap max-sm:tracking-normal ${ZONE_LABEL}`}
                        >
                          <MessageSquareQuote className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          Marker's commentary
                        </span>
                        <button
                          type="button"
                          onClick={() => setFeedbackExpanded((prev) => !prev)}
                          aria-expanded={feedbackExpanded}
                          aria-controls={notesId}
                          className={SAMPLE_NOTE_TOGGLE}
                        >
                          <ChevronDown
                            aria-hidden="true"
                            className={`w-3 h-3 transition-transform duration-200 ${feedbackExpanded ? '' : '-rotate-90'}`}
                          />
                          {feedbackExpanded ? 'Hide feedback' : 'Show feedback'}
                        </button>
                      </div>
                      <div
                        id={notesId}
                        inert={!feedbackExpanded}
                        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-in-out ${feedbackExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
                      >
                        <div className="overflow-hidden min-h-0">
                          <div className="flex flex-col gap-3 pb-1">
                            {currentSample.feedback && (
                              <div data-note="feedback" className={SAMPLE_NOTE_TEXT}>
                                {renderFormattedText(
                                  currentSample.feedback,
                                  prompt.keywords,
                                  prompt.verb
                                )}
                              </div>
                            )}
                            {currentSample.quickTip && (
                              <div data-note="tip" className={LADDER_NOTE}>
                                <Lightbulb className={LADDER_NOTE_GLYPH} aria-hidden="true" />
                                <div className="min-w-0">
                                  <p className={LADDER_NOTE_LABEL}>Coach's Tip</p>
                                  <div className={`mt-1 ${SAMPLE_NOTE_TEXT}`}>
                                    {renderFormattedText(
                                      currentSample.quickTip,
                                      prompt.keywords,
                                      prompt.verb
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* The point of a ladder is the difference between two rungs, so the
                      row ends with a way up to the next one. */}
                  {nextMark !== undefined && (
                    <div className={SAMPLE_NEXT}>
                      <button
                        type="button"
                        onClick={() => onOpenLevel(nextMark)}
                        className={SAMPLE_ACTION}
                      >
                        <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                        Compare with the {nextMark}/{prompt.totalMarks} answer
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
);

const SampleAnswersAccordion: React.FC<SampleAnswersAccordionProps> = ({
  prompt,
  syllabus,
  onSampleAnswerGenerated,
  onUseSampleAnswer,
  onDeleteSampleAnswer,
  onUpdateSampleAnswer,
  userRole,
  onRecalibrate,
  defaultCollapsed = true,
  fontSize: fontSizeProp,
  onFontSizeChange,
}) => {
  const [openGroupMark, setOpenGroupMark] = useState<number | null>(null);
  // Bumped to open the panel from outside it: a guide row's "Sample answer", or a
  // batch of exemplars that has just been generated. AccordionSection opens on a
  // change to this number, so the panel never has to own its own open state here.
  const [openSignal, setOpenSignal] = useState(0);
  // The level a cross-link asked for, which the next render focuses and brings into
  // view. A ref and not state: it is a one-shot instruction, not something to draw.
  const pendingFocusMark = useRef<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [isGeneratorOpen, setIsGeneratorOpen] = useState(false);
  const [revisionTarget, setRevisionTarget] = useState<SampleAnswer | null>(null);
  const [editorTarget, setEditorTarget] = useState<SampleAnswer | null>(null);
  // Deleting an exemplar is destructive and single-click — route it through
  // the shared ConfirmationModal like every other delete in the app.
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [flagTarget, setFlagTarget] = useState<SampleAnswer | null>(null);
  // Reading size is a workspace-wide setting when the parent supplies one, so
  // zooming the question also zooms the exemplars. The local state is only the
  // fallback for any standalone use of this card.
  const [localFontSize, setLocalFontSize] = useState(READING_SIZE_DEFAULT);
  const fontSize = fontSizeProp ?? localFontSize;
  const setFontSize = onFontSizeChange ?? setLocalFontSize;
  const [isRecalibrating, setIsRecalibrating] = useState(false);
  const [isRecalibratePickerOpen, setIsRecalibratePickerOpen] = useState(false);

  const canCurate = canCurateContent(userRole);
  // AI generation (draft/recalibrate) is a separate capability from manual
  // curation so the role sets can diverge — see utils/permissions.ts.
  const canGenerate = canUseAiGeneration(userRole);
  useViewer(); // The locks read the plan from storage: draw again when the account changes.
  const studioLocked = isFeatureLocked('aiContentStudio');
  const commandTermInfo = useMemo(
    () => getPromptTermInfo(prompt),
    [prompt.verb, prompt.bandCeiling, prompt.totalMarks]
  );
  const tier = commandTermInfo.tier;

  // The question's own ceiling, as the Marking Guide and Syllabus Terms have it:
  // the header is drawn in this band, so the three reference headers agree.
  const ceilingBand = useMemo(
    () => questionCeilingBand(prompt.totalMarks, prompt.verb, prompt.bandCeiling),
    [prompt.totalMarks, prompt.verb]
  );

  // An answer with no usable mark or no text has no place on the ladder: it drew a
  // blank page or a row marked "undefined". It is left off, and a curator is told.
  const { readable, unreadable } = useMemo(
    () => splitReadableSamples(prompt.sampleAnswers, prompt.totalMarks),
    [prompt.sampleAnswers, prompt.totalMarks]
  );

  const groupedAnswers = useMemo(() => {
    const groups: Record<number, GroupedSampleAnswers> = {};
    readable.forEach((sa) => {
      if (!groups[sa.mark]) {
        groups[sa.mark] = {
          mark: sa.mark,
          answers: [],
          calculatedBand: promptBandForMark(prompt, sa.mark),
        };
      }
      groups[sa.mark].answers.push(sa);
    });
    Object.values(groups).forEach((g) => g.answers.sort(byTrustworthiness));
    return Object.values(groups).sort((a, b) => b.mark - a.mark);
  }, [prompt, readable]);

  // The marks already on the question, for the revision dialog. A fresh array per
  // render would hand that dialog a new prop every time the panel re-renders.
  const existingMarks = useMemo(() => groupedAnswers.map((g) => g.mark), [groupedAnswers]);

  // The guide's rows, read with the same parser the Marking Guide draws them with,
  // so the criterion a row names is the criterion the guide shows at that level.
  const guideRows = useMemo(
    () => parseMarkingCriteria(prompt.markingCriteria ?? '', prompt.totalMarks, tier),
    [prompt.markingCriteria, prompt.totalMarks, tier]
  );

  const totalSamples = groupedAnswers.reduce((sum, g) => sum + g.answers.length, 0);
  const ownCount = readable.filter(isOwnSample).length;
  // Read again when a new answer is saved and when a level opens, because marking shares
  // in the background and the check takes a few seconds.
  const { sharing, refresh: refreshSharing } = usePromptSharing(
    prompt.id,
    ownCount > 0,
    `${ownCount}:${openGroupMark ?? ''}`
  );

  /**
   * The header's second line: the question's marks, then the exemplar TOTAL and the
   * level count, the same way the Marking Guide's line states its band. Eleven models
   * over three levels and three models over three levels are very different things
   * to walk into, and the marks say which ladder they are on.
   */
  // A question answered on the student's own text holds a ladder for every text.
  // The reader picks theirs once; every level then shows the answers on it.
  const prescribedTexts = useMemo(() => prescribedTextsOf(readable), [readable]);
  const [chosenText, setChosenText] = useState<string | null>(() =>
    rememberedTextAmong(prescribedTexts)
  );
  useEffect(() => {
    setChosenText(rememberedTextAmong(prescribedTexts));
  }, [prompt.id, prescribedTexts]);
  // Who wrote them, as a filter over every level: a student looking for their own
  // answers, or for the ones written without AI, finds them without opening each
  // level and stepping through its strip.
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  // Another question is another ladder: neither the filter nor the open level carries over.
  useEffect(() => {
    setOriginFilter('all');
    setOpenGroupMark(null);
  }, [prompt.id]);
  const onChosenText = useMemo(
    () => groupedAnswers.map((g) => ({ ...g, answers: onText(g.answers, chosenText) })),
    [groupedAnswers, chosenText]
  );
  const originCounts = useMemo(() => {
    const counts: Record<OriginFilter, number> = {
      all: 0,
      yours: 0,
      official: 0,
      human: 0,
      'ai-human': 0,
      ai: 0,
    };
    for (const g of onChosenText)
      for (const sa of g.answers) {
        counts.all += 1;
        counts[originOf(sa)] += 1;
        if (isOwnSample(sa)) counts.yours += 1;
      }
    return counts;
  }, [onChosenText]);
  // A filter whose answers have all gone (deleted, or a text chosen) falls back to all.
  const activeFilter = originCounts[originFilter] > 0 ? originFilter : 'all';
  const shownGroups = useMemo(
    () =>
      activeFilter === 'all'
        ? onChosenText
        : onChosenText
            .map((g) => ({
              ...g,
              answers: g.answers.filter((sa) =>
                activeFilter === 'yours' ? isOwnSample(sa) : originOf(sa) === activeFilter
              ),
            }))
            .filter((g) => g.answers.length > 0),
    [onChosenText, activeFilter]
  );
  const filterOptions = ORIGIN_FILTERS.filter(
    (option) => option === 'all' || originCounts[option] > 0
  );
  // Worth a row only when it can narrow something: two kinds of answer, or some of yours.
  const kinds = ORIGIN_ORDER.filter((origin) => originCounts[origin] > 0).length;
  const showOriginFilter =
    kinds > 1 || (originCounts.yours > 0 && originCounts.yours < originCounts.all);

  const subtitle =
    groupedAnswers.length > 0
      ? `${marksLabel(prompt.totalMarks)} · ${totalSamples} answer${totalSamples === 1 ? '' : 's'} · ${groupedAnswers.length} level${groupedAnswers.length === 1 ? '' : 's'}${ownCount > 0 ? ` · ${ownCount} yours` : ''}`
      : `${marksLabel(prompt.totalMarks)} · No answers yet`;

  /** Opens the panel, then the row at `mark`. The one way both an outside request
   *  and a freshly generated exemplar open the panel, so they cannot drift. */
  const openLevel = (mark: number) => {
    // A filter can be hiding the level that was asked for. Without this the panel
    // opened on nothing and the link looked broken.
    if (!shownGroups.some((g) => g.mark === mark)) setOriginFilter('all');
    setOpenSignal((n) => n + 1);
    setOpenGroupMark(mark);
  };

  /** Opens a level and, once it is drawn, brings it into view with the focus on it. */
  const goToLevel = (mark: number) => {
    pendingFocusMark.current = mark;
    openLevel(mark);
  };

  // A guide row's "Sample answer" asks for its level. The nearest level stands in
  // when the mark does not match one exactly, so the panel opens somewhere sensible.
  useOpenExemplarRequest(prompt.id, (requested) => {
    const target = nearestExemplarMark(
      groupedAnswers.map((g) => g.mark),
      requested
    );
    if (target !== undefined) goToLevel(target);
  });

  // After a cross-link has opened its level, bring that row into view and move
  // focus to its disclosure. It runs after every render, but acts only on the one
  // request in the ref, and clears it on the first attempt, so a later render
  // cannot steal focus from wherever the student has gone since.
  useEffect(() => {
    const mark = pendingFocusMark.current;
    if (mark === null) return;
    pendingFocusMark.current = null;
    const disclosure = bodyRef.current?.querySelector<HTMLButtonElement>(
      `[data-exemplar-mark="${mark}"]`
    );
    if (!disclosure) return;
    const row = disclosure.closest<HTMLElement>('[data-exemplar-row]') ?? disclosure;
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    disclosure.focus({ preventScroll: true });
  });

  const handleRecalibrate = async (
    sampleIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => {
    if (!onRecalibrate) return;
    setIsRecalibrating(true);
    try {
      await onRecalibrate(sampleIds, onProgress);
    } finally {
      // Always release the spinner — a failed AI call must not leave the
      // button stuck in its "recalibrating" state.
      setIsRecalibrating(false);
    }
  };

  const body = (
    <div ref={bodyRef} className="flex flex-col gap-3">
      {/* The tools: reading size for everybody, and the AI actions for staff only,
          in the Marking Guide's slim row so the two bodies open the same way. */}
      {/* One toolbar line, as the other panels open with: the line of intro on the left,
          the reading size and the AI actions on the right. The size used to sit alone on
          a row of its own above the exemplars. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="t-label text-slate-600 dark:text-slate-400">
          Read an answer at each mark, compare it with yours, then see what the next mark adds.
        </p>
        <div className={SAMPLE_TOOLS}>
          <div className={SAMPLE_ZOOM}>
            <button
              type="button"
              onClick={() => setFontSize(stepReadingSize(fontSize, -1))}
              disabled={!canStepReadingSize(fontSize, -1)}
              className={SAMPLE_ZOOM_BUTTON}
              title="Decrease text size"
              aria-label="Decrease text size"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <span className={SAMPLE_ZOOM_VALUE}>{fontSize}</span>
            <button
              type="button"
              onClick={() => setFontSize(stepReadingSize(fontSize, 1))}
              disabled={!canStepReadingSize(fontSize, 1)}
              className={SAMPLE_ZOOM_BUTTON}
              title="Increase text size"
              aria-label="Increase text size"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {canGenerate && (
            <>
              {onRecalibrate && (
                <button
                  type="button"
                  onClick={() => setIsRecalibratePickerOpen(true)}
                  disabled={isRecalibrating || !prompt.sampleAnswers?.length}
                  className={`${SAMPLE_AI_BUTTON} sm:px-2.5 sm:h-[30px]`}
                  aria-label="Recalibrate samples with AI"
                  aria-busy={isRecalibrating || undefined}
                  title="Mark the sample answers again with AI. You choose which ones."
                >
                  {isRecalibrating ? (
                    <BandSpinner size="sm" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={
                  studioLocked
                    ? () => requestUpgrade('aiContentStudio')
                    : () => setIsGeneratorOpen(true)
                }
                title={
                  studioLocked
                    ? describeAccess('aiContentStudio').explanation
                    : 'Add a sample answer with AI'
                }
                aria-label="Generate a sample answer"
                className={studioLocked ? AI_LOCKED : `${SAMPLE_AI_BUTTON} sm:px-3`}
              >
                <Zap
                  className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Generate</span>
                {studioLocked && <PlusLockChip feature="aiContentStudio" />}
              </button>
            </>
          )}
        </div>
      </div>

      {prescribedTexts.length > 1 && (
        <label className="flex flex-wrap items-center gap-2 mb-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
          <span>Show answers on</span>
          <select
            value={chosenText ?? ''}
            onChange={(e) => {
              const text = e.target.value || null;
              setChosenText(text);
              if (text) rememberText(text);
            }}
            className="min-h-9 px-3 py-1.5 rounded-xl bg-white dark:bg-[rgb(var(--color-bg-surface))] border border-slate-500 dark:border-white/15 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[rgb(var(--color-accent))]/40"
          >
            <option value="">All {prescribedTexts.length} prescribed texts</option>
            {prescribedTexts.map((text) => (
              <option key={text} value={text}>
                {text}
              </option>
            ))}
          </select>
        </label>
      )}
      {showOriginFilter && (
        <div
          role="group"
          aria-label="Show sample answers written by"
          className="flex flex-wrap items-center gap-1.5 mb-3"
        >
          <span className="t-label mr-1 text-slate-700 dark:text-slate-300">Show</span>
          {filterOptions.map((option) => {
            const pressed = activeFilter === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={pressed}
                onClick={() => setOriginFilter(option)}
                className={`${SAMPLE_FILTER_CHIP} ${pressed ? SAMPLE_FILTER_CHIP_ON : SAMPLE_FILTER_CHIP_OFF}`}
              >
                {filterLabel(option)}
                <span className="font-normal tabular-nums">{originCounts[option]}</span>
              </button>
            );
          })}
        </div>
      )}
      {canCurate && unreadable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-600/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:border-amber-400/40 dark:text-amber-200">
          <span>
            {unreadable.length === 1
              ? '1 sample answer is hidden because its mark or text is missing or wrong.'
              : `${unreadable.length} sample answers are hidden because their marks or text are missing or wrong.`}
          </span>
          {unreadable.map((sa, i) => (
            <button
              key={sa.id ?? i}
              type="button"
              onClick={() => setEditorTarget(sa)}
              className={SAMPLE_ACTION}
            >
              {unreadable.length === 1 ? 'Fix it' : `Fix answer ${i + 1}`}
            </button>
          ))}
        </div>
      )}
      {groupedAnswers.length > 0 ? (
        <div className={LADDER_STACK}>
          {shownGroups.map((group, index) => (
            <ExemplarRow
              // Keyed by the text and the filter too: a row's place in its strip of
              // exemplars means nothing once the strip holds different ones.
              key={`${group.mark}:${chosenText ?? ''}:${activeFilter}`}
              group={group}
              prompt={prompt}
              isOpen={openGroupMark === group.mark}
              onToggle={() => setOpenGroupMark((prev) => (prev === group.mark ? null : group.mark))}
              onUseSample={onUseSampleAnswer}
              onRevise={(sa) => setRevisionTarget(sa)}
              onEdit={(sa) => setEditorTarget(sa)}
              onDelete={(id) => setDeleteTargetId(id)}
              onFlag={(sa) => setFlagTarget(sa)}
              canModify={canCurate}
              fontSize={fontSize}
              criterion={criterionForMark(guideRows, group.mark, group.calculatedBand)}
              // The groups run from the highest mark down, so the one before is the next up.
              nextMark={shownGroups[index - 1]?.mark}
              onOpenLevel={goToLevel}
              sharing={sharing}
              onRefreshSharing={refreshSharing}
            />
          ))}
        </div>
      ) : (
        <div className={SAMPLE_EMPTY}>
          <FileText
            className="w-8 h-8 mb-2 text-slate-600 dark:text-slate-300"
            aria-hidden="true"
          />
          <p className="t-label text-slate-700 dark:text-slate-300">
            No sample answers for this question yet.
          </p>
          <p className="t-label text-slate-700 dark:text-slate-300">
            {canGenerate
              ? 'Use Generate to write the first one.'
              : 'The marking guide shows what each mark needs.'}
          </p>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Lazy: a folded panel mounts none of its rows, so the text metrics each
          row runs happen only while the panel is on screen. */}
      <AccordionSection
        title="Sample answers"
        subtitle={subtitle}
        icon={<Bookmark />}
        band={ceilingBand}
        hero
        phoneFlush
        defaultOpen={!defaultCollapsed}
        resetKey={prompt.id}
        supportId="sampleAnswers"
        forceOpenSignal={openSignal}
        lazy
      >
        {body}
      </AccordionSection>

      <SampleAnswerGeneratorModal
        isOpen={isGeneratorOpen}
        onClose={() => setIsGeneratorOpen(false)}
        prompt={prompt}
        syllabus={syllabus}
        onSampleAnswerGenerated={(answer) => {
          // Open the panel behind the modal as the batch lands. A teacher who
          // just generated five exemplars into a folded card had nothing to
          // show for it but a toast, and the panel defaults to folded.
          // Its author may not be the kind the filter is showing, so the filter goes too.
          setOriginFilter('all');
          openLevel(answer.mark);
          onSampleAnswerGenerated(answer);
        }}
      />

      {onRecalibrate && (
        <RecalibrateSamplesModal
          isOpen={isRecalibratePickerOpen}
          onClose={() => setIsRecalibratePickerOpen(false)}
          prompt={prompt}
          onRecalibrate={handleRecalibrate}
        />
      )}

      {revisionTarget && (
        <SampleAnswerRevisionModal
          isOpen={!!revisionTarget}
          onClose={() => setRevisionTarget(null)}
          prompt={prompt}
          syllabus={syllabus}
          sampleToRevise={revisionTarget}
          existingMarks={existingMarks}
          onRevisionComplete={(sa) => {
            onSampleAnswerGenerated(sa);
            setRevisionTarget(null);
          }}
        />
      )}

      {editorTarget && (
        <SampleAnswerEditorModal
          isOpen={!!editorTarget}
          onClose={() => setEditorTarget(null)}
          prompt={prompt}
          sampleToEdit={editorTarget}
          onSave={(updated) => {
            onUpdateSampleAnswer(updated);
            setEditorTarget(null);
          }}
        />
      )}

      {flagTarget && (
        <FlagContentModal
          isOpen={!!flagTarget}
          onClose={() => setFlagTarget(null)}
          itemLabel="sample answer"
          existingFlag={flagTarget.contentFlag}
          onFlag={(reason) =>
            onUpdateSampleAnswer({
              ...flagTarget,
              contentFlag: { reason, flaggedAt: Date.now(), status: 'open' },
            })
          }
          onResolve={() =>
            onUpdateSampleAnswer(
              flagTarget.contentFlag
                ? {
                    ...flagTarget,
                    contentFlag: { ...flagTarget.contentFlag, status: 'resolved' },
                  }
                : flagTarget
            )
          }
        />
      )}

      <ConfirmationModal
        isOpen={!!deleteTargetId}
        onClose={() => setDeleteTargetId(null)}
        onConfirm={() => {
          if (deleteTargetId) onDeleteSampleAnswer(deleteTargetId);
        }}
        title="Delete this sample answer?"
        message="The answer will be removed from this question. This cannot be undone."
        confirmButtonText="Delete"
        isDestructive
      />
    </>
  );
};

interface SampleAnswersAccordionProps {
  prompt: Prompt;
  /** The syllabus this question sits under, so a generated or revised exemplar
   *  is written on the terms that syllabus and the question actually name. */
  syllabus?: SyllabusKeywordContext;
  onSampleAnswerGenerated: (answer: SampleAnswer) => void;
  /** Load an exemplar into the writing surface. Supplied for a curator only:
   *  a student's draft has to be a student's own writing (see Editor's paste
   *  guard), and this button is the same act in one click. */
  onUseSampleAnswer?: (text: string) => void;
  onDeleteSampleAnswer: (id: string) => void;
  onUpdateSampleAnswer: (answer: SampleAnswer) => void;
  userRole: UserRole;
  /** Re-mark the chosen exemplars against the rubric. */
  onRecalibrate?: (
    sampleIds: string[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<void>;
  /** Start folded. Defaults to true, matching the rail's other panels. */
  defaultCollapsed?: boolean;
  /** Shared workspace reading size. Omit to keep a private size. */
  fontSize?: number;
  onFontSizeChange?: (size: number) => void;
}

// Memoised: Workspace renders on every keystroke in the response, and the exemplars do not
// change with it. Workspace keeps the callbacks stable for this.
export default React.memo(SampleAnswersAccordion);
