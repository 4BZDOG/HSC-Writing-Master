import React, {
  useCallback,
  useMemo,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  useId,
} from 'react';
import type { ShowToast } from '../hooks/useToast';
import {
  Course,
  StatePath,
  EvaluationResult,
  Prompt,
  SampleAnswer,
  UserRole,
  Topic,
  SubTopic,
  DotPoint,
  WritingMode,
  SyllabusCrumb,
} from '../types';
import PromptDisplay from './PromptDisplay';
import ReferenceMaterials, { MarkingGuidePanel, SyllabusTermsPanel } from './ReferenceMaterials';
import ExamConditionsPlacard from './ExamConditionsPlacard';
import { Lock } from 'lucide-react';
import Breadcrumb from './Breadcrumb';
import { getCommandTermInfo, getTargetBand, getPromptTermInfo } from '../data/commandTerms';
import { findAndUpdateItem } from '../utils/stateUtils';
import { getBandRgb } from '../utils/renderUtils';
import { splitQuestionStem } from '../utils/questionStem';
import {
  EXAM_CARD_FIXED_RESERVE,
  EXAM_ROW_ESTIMATE,
  MIN_CARD_HEIGHT,
  isTwoColumnWidth,
  isMeaningfulHeightChange,
} from '../utils/layoutConstants';
import { canCurateContent } from '../utils/permissions';
import { outcomesForYear, yearOfTopic } from '../utils/syllabusYear';
import WorkspaceRightPanel from './WorkspaceRightPanel';
import SampleAnswersAccordion from './SampleAnswersAccordion';
import { isCurriculumRemote } from '../services/curriculumService';
import { isOverlayOpen } from '../hooks/useEscapeKey';
import {
  describeAccess,
  isQuestionTierLocked,
  planLabelForFeature,
  requestUpgrade,
} from '../services/entitlements';
import { freeTierLimits } from '../services/planPolicy';
import type { WorkspaceSyllabusHandlers } from '../hooks/useSyllabusData';
import type { AppGeminiHandlers, AppModalHandlers } from '../hooks/appHandlerTypes';
import { READING_SIZE_DEFAULT } from '../utils/readingSize';
import FocusSplitter from './FocusSplitter';
import { buildAssignmentLink } from '../utils/assignmentLink';
import { useFocusArrangement } from '../hooks/useFocusArrangement';
import { lazyDialog } from './lazyDialog';
import {
  FOCUS_FILL_MIN_WIDTH,
  FOCUS_SIDE_CARD_HEIGHT,
  FOCUS_SIDE_PERCENT_DEFAULT,
  FOCUS_SIDE_PERCENT_MAX,
  FOCUS_SIDE_PERCENT_MIN,
  clampFocusSidePercent,
  effectiveFocusArrangement,
  readFocusSidePercent,
  writeFocusSidePercent,
  FOCUS_PROMPT_MAX_CSS,
  FOCUS_PROMPT_MIN,
  FOCUS_STACKED_COLUMN,
  focusWritingCardMinHeight,
  maxFocusPromptHeight,
  focusEntryNeedsScroll,
  readFocusPromptHeight,
  whenAncestorsSettle,
  writeFocusPromptHeight,
} from '../utils/focusLayout';

const CommandTermGuideModal = lazyDialog(() => import('./CommandTermGuideModal'));

/** Hands a syllabus term to the writing surface, which listens for it. */
const insertWord = (word: string) =>
  window.dispatchEvent(new CustomEvent('insert-text', { detail: word }));

/** The question card opens its own outcome brief, so the workspace has nothing to add. */
const ignoreOutcomeClick = () => {};

const useKeyboardShortcuts = (shortcuts: { [key: string]: (e: KeyboardEvent) => void }) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;

      // Focus-mode toggle is strictly the Ctrl/⌘ + Shift + F chord — a bare
      // Shift+F must never hijack the keyboard, in or out of an input.
      if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey) && e.shiftKey) {
        e.preventDefault();
        shortcuts['F']?.(e);
        return;
      }
      // The Enter handler checks Ctrl/⌘ itself; Escape must always reach the
      // focus-mode exit, even while the student is typing.
      if (
        e.key === 'Enter' &&
        (e.ctrlKey || e.metaKey) &&
        !isInput &&
        !e.defaultPrevented &&
        !e.repeat &&
        !isOverlayOpen()
      ) {
        shortcuts['Enter']?.(e);
        return;
      }
      if (e.key === 'Escape') shortcuts['Escape']?.(e);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [shortcuts]);
};

/**
 * What a free-tier student sees where a Band 4–6 question would be.
 *
 * Deliberately not a blur over a working workspace: the question stem is shown
 * (there is nothing to protect in the wording, and knowing what you are being
 * offered is the point of a paywall) while the marking, the exemplars and the
 * writing surface are simply absent.
 */
const LockedQuestionNotice: React.FC<{ verb: string; marks: number; question: string }> = ({
  verb,
  marks,
  question,
}) => {
  // A structured stem keeps its first line as the heading; its list or table is
  // drawn beneath as body text, so its line breaks survive (see PromptDisplay).
  const stem = splitQuestionStem(question);
  return (
    <div className="flex flex-col items-center justify-center min-h-[50vh] animate-fade-in px-4">
      <div className="clip-stable max-w-xl w-full text-center p-10 rounded-surface bg-surface-elevated dark:bg-[rgb(var(--color-bg-surface))]/60 border border-amber-400/30 shadow-lg">
        <div className="w-14 h-14 mx-auto mb-6 rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center">
          <Lock className="w-7 h-7 text-amber-500" />
        </div>
        {/* amber-500 is 2.2:1 on the light card; the light step clears 4.5:1. */}
        <p className="t-label text-amber-700 dark:text-amber-500 mb-3">
          {verb} · {marks} {marks === 1 ? 'mark' : 'marks'} ·{' '}
          {planLabelForFeature('advancedQuestions')}
        </p>
        <h3 className="text-lg font-serif leading-relaxed text-slate-800 dark:text-slate-200 mb-6 whitespace-pre-line">
          {stem.head ?? ''}
        </h3>
        {stem.body !== null && (
          <div className="text-base font-serif font-normal leading-relaxed text-slate-800 dark:text-slate-200 mb-6 whitespace-pre-line break-words text-left">
            {stem.body}
          </div>
        )}
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mb-6">
          {describeAccess('advancedQuestions').explanation} Analyse, Evaluate and Discuss are the
          higher-order questions. Your free plan covers every question up to tier{' '}
          {freeTierLimits().maxQuestionTier}.
        </p>
        <button
          onClick={() => requestUpgrade('advancedQuestions')}
          className="t-label px-6 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-900 active:scale-[0.98] transition-all"
        >
          {describeAccess('advancedQuestions').ctaLabel}
        </button>
      </div>
    </div>
  );
};

interface WorkspaceProps {
  courses: Course[];
  statePath: StatePath;
  currentSelection: {
    currentCourse?: Course;
    currentTopic?: Topic;
    currentSubTopic?: SubTopic;
    currentDotPoint?: DotPoint;
    currentPrompt?: Prompt;
  };
  userAnswer: string;
  debouncedUserAnswer: string;
  setUserAnswer: (val: string) => void;
  resultSave?: import('../hooks/useResultSave').ResultSave;
  evaluationResult: EvaluationResult | null;
  isEvaluating: boolean;
  evaluationError: string | null;
  isEnriching: boolean;
  enrichError: string | null;
  isImproving: boolean;
  improveAnswerError: string | null;
  evaluatedAnswer: string;
  handleEvaluate: () => void;
  onSignInForMarking?: () => void;
  sampleAnswersFailed?: boolean;
  onRetrySampleAnswers?: () => void;
  /** Says above the writing card that marking this course needs an unlock. */
  courseLockNotice?: React.ReactNode;
  geminiHandlers: AppGeminiHandlers;
  modalHandlers: AppModalHandlers;
  syllabusHandlers: WorkspaceSyllabusHandlers;
  userRole: UserRole;
  isFocusMode: boolean;
  onToggleFocusMode: () => void;
  writingMode: WritingMode;
  onWritingModeChange: (mode: WritingMode) => void;
  showBreadcrumb?: boolean;
  /**
   * Course → Topic → Sub-Topic → Dot Point, built once in `App.tsx`. The
   * workspace used to build its own copy, which is how the two breadcrumbs
   * came to print different names for the same course.
   */
  crumbs: SyllabusCrumb[];
  showToast?: ShowToast;
  /** The storage layer has failed (App's storage status is 'Error'), so nothing
   *  typed is reaching the device. The footer must say so, not say "Saved". */
  draftSaved?: boolean;
  /** The account's draft sync panel for this question (#619), shown above the writing surface. */
  draftNotices?: React.ReactNode;
  draftSaveFailed?: boolean;
}

/**
 * A height reported by one of the two cards, held steady against zoom jitter.
 *
 * The cards size each other, so every reported height is also an input to the
 * next measurement. At fractional browser zoom the same box measures a hair
 * taller or shorter frame to frame, and without a dead-band those roundings
 * chase each other: the pair visibly flickers while the window is being zoomed
 * or dragged, sometimes settling only when the pointer stops. Movement smaller
 * than the tolerance is not a layout change and is dropped here, at the one
 * place every measurement passes through.
 */
const useSteadyHeight = (initial = 0): [number, (height: number) => void] => {
  const [height, setHeight] = useState(initial);
  const report = useCallback((next: number) => {
    setHeight((prev) => (isMeaningfulHeightChange(prev, next) ? Math.round(next) : prev));
  }, []);
  return [height, report];
};

const Workspace: React.FC<WorkspaceProps> = ({
  courses,
  statePath,
  currentSelection,
  userAnswer,
  debouncedUserAnswer,
  setUserAnswer,
  resultSave,
  evaluationResult,
  isEvaluating,
  evaluationError,
  isEnriching,
  enrichError,
  isImproving,
  improveAnswerError,
  evaluatedAnswer,
  handleEvaluate,
  onSignInForMarking,
  sampleAnswersFailed,
  onRetrySampleAnswers,
  courseLockNotice,
  geminiHandlers,
  modalHandlers,
  syllabusHandlers,
  userRole,
  isFocusMode,
  onToggleFocusMode,
  writingMode,
  onWritingModeChange,
  showBreadcrumb = true,
  crumbs,
  showToast,
  draftSaved,
  draftSaveFailed,
  draftNotices,
}) => {
  const { currentCourse, currentTopic, currentSubTopic, currentDotPoint, currentPrompt } =
    currentSelection;
  // The question's own link, printed on its sheet as a QR code for live marking.
  const liveLink = buildAssignmentLink(statePath) ?? undefined;

  // The syllabus this question sits under, in the shape the term classifier
  // reads. Memoised because it is a dependency of the live metrics: rebuilt
  // every render, it would re-derive the must-use split on every keystroke's
  // worth of re-render rather than when the question actually changes.
  const syllabusPlacement = useMemo(
    () => ({
      topicName: currentTopic?.name,
      subTopicName: currentSubTopic?.name,
      dotPointText: currentDotPoint?.description,
    }),
    [currentTopic?.name, currentSubTopic?.name, currentDotPoint?.description]
  );

  // In Exam Mode the reference materials (syllabus terms, marking guide) are put
  // away — a student sitting an exam can't see the marking key. The rail's place
  // holds an explanation instead (see ExamConditionsPlacard), and the prompt keeps
  // its Coach width so the two headers line up in both modes.
  const isExamMode = writingMode === 'exam';

  // Focus Mode is for writing, and for a teacher or admin too: the creation and
  // curation tools (generate or edit a scenario, regenerate terms, edit the marking
  // guide, generate, recalibrate or load a sample answer, the provenance editor)
  // are put away exactly as they are for a student. The role the PANELS see is the
  // student's here; `userRole` itself still decides permissions, so nothing about
  // what the person may do changes, only what is laid out in front of them.
  const panelRole: UserRole = isFocusMode && canCurateContent(userRole) ? 'user' : userRole;

  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isSuggestingOutcomes, setIsSuggestingOutcomes] = useState(false);
  // ONE reading size for the whole workspace — question, writing surface and
  // exemplars. Every zoom control in the workspace writes to this value, so
  // there is a single setting rather than three that drift apart.
  const [promptFontSize, setPromptFontSize] = useState(READING_SIZE_DEFAULT);

  // Focus Mode layout. The question card's height is the student's choice (the
  // splitter), or `null` to fit its content. Remembered per browser, and only
  // read in Focus Mode on a wide window: on a phone the page just scrolls.
  const [focusPromptHeight, setFocusPromptHeight] = useState<number | null>(() =>
    readFocusPromptHeight()
  );
  const [focusPromptPx, setFocusPromptPx] = useState(0);
  const [windowWidth, setWindowWidth] = useState(() =>
    typeof window === 'undefined' ? FOCUS_FILL_MIN_WIDTH : window.innerWidth
  );
  const [windowHeight, setWindowHeight] = useState(() =>
    typeof window === 'undefined' ? 0 : window.innerHeight
  );
  // The conditions row under the cards in Exam Mode, measured as it wraps.
  const [examRowHeight, setExamRowHeight] = useState(EXAM_ROW_ESTIMATE);
  const examRowObserver = useRef<ResizeObserver | null>(null);
  const examRowRef = useCallback((el: HTMLDivElement | null) => {
    examRowObserver.current?.disconnect();
    examRowObserver.current = null;
    if (!el) return;
    const measure = () => setExamRowHeight(el.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    examRowObserver.current = observer;
  }, []);
  const isWideWindow = windowWidth >= FOCUS_FILL_MIN_WIDTH;
  // The arrangement the student chose beside the exit pill, and the one this
  // window can actually show: side by side needs room for two readable columns.
  const [chosenArrangement] = useFocusArrangement();
  const focusArrangement = effectiveFocusArrangement(chosenArrangement, windowWidth);
  const focusSide = isFocusMode && focusArrangement === 'side';
  const focusColumnClass = focusArrangement === 'stacked' ? FOCUS_STACKED_COLUMN : 'w-full min-w-0';
  // The question column's share of the row, side by side. Remembered per browser.
  const [focusSidePercent, setFocusSidePercent] = useState(() => readFocusSidePercent());
  useEffect(() => {
    writeFocusSidePercent(focusSidePercent);
  }, [focusSidePercent]);
  const focusPromptRegionId = useId();
  const focusPromptRef = useRef<HTMLDivElement>(null);
  const writingColumnRef = useRef<HTMLDivElement>(null);
  // The Focus layout as a whole: question card, splitter and writing card.
  const focusLayoutRef = useRef<HTMLDivElement>(null);
  // The stack sizes its two cards against each other with the horizontal
  // splitter. Side by side they are simply both the height of the window.
  const focusFills = isFocusMode && isWideWindow && !focusSide;

  useEffect(() => {
    writeFocusPromptHeight(focusPromptHeight);
  }, [focusPromptHeight]);

  useEffect(() => {
    const update = () => {
      setWindowWidth(window.innerWidth);
      setWindowHeight(window.innerHeight);
    };
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // The splitter's value when the question is left to fit its own content: the
  // card's rendered height, so the handle starts where the card actually is.
  useEffect(() => {
    const el = focusPromptRef.current;
    if (!focusFills || !el) return;
    const measure = () => setFocusPromptPx(el.offsetHeight);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [focusFills]);

  // Entering Focus Mode from a scrolled page would open it with the student out
  // of view. The question card comes first on every width (on a phone the writing
  // card sits below it), so the TOP of the layout is what must be on screen. Bring
  // it to the top of the screen unless it is there already. Scrolling to the
  // writing card instead put the question above the fold on a phone.
  // The page's padding eases for 500ms as Focus opens, so the position is read
  // only once that has settled (see whenAncestorsSettle).
  useEffect(() => {
    if (!isFocusMode) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      const layout = focusLayoutRef.current;
      if (!layout) return;
      void whenAncestorsSettle(layout).then(() => {
        if (cancelled) return;
        if (!focusEntryNeedsScroll(layout.getBoundingClientRect().top, window.innerHeight)) return;
        layout.scrollIntoView({ block: 'start' });
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [isFocusMode]);

  // Layout Sync State. Headers and footers are matched in both directions so
  // the chrome lines up, but the CARD height is one-way: the question prompt
  // sets it and the writing area follows. The prompt grows to fit its question
  // and scenario, so most of the time it reads without scrolling; only when it
  // outruns the viewport cap does it scroll too. The response has no natural
  // limit, so the writing area scrolls whenever it overflows.
  const [promptHeaderHeight, setPromptHeaderHeight] = useSteadyHeight();
  const [editorHeaderHeight, setEditorHeaderHeight] = useSteadyHeight();
  const [syncedHeaderHeight, setSyncedHeaderHeight] = useState(0);
  const [promptTotalHeight, setPromptTotalHeight] = useSteadyHeight();
  // Seeded at the floor rather than 0. Measuring happens in effects after the
  // first commit, so starting from "unknown" meant the writing area painted at
  // its own natural height — around 430px — and then snapped to the prompt's
  // 620px a frame or two later, which read as the pair resizing on load. Both
  // cards are floored at MIN_CARD_HEIGHT anyway, so starting there is the
  // answer for every prompt that does not exceed it, and a much smaller step
  // for the ones that do.
  const [syncedTotalHeight, setSyncedTotalHeight] = useState(MIN_CARD_HEIGHT);
  const [promptFooterHeight, setPromptFooterHeight] = useSteadyHeight();
  const [editorFooterHeight, setEditorFooterHeight] = useSteadyHeight();
  const [syncedFooterHeight, setSyncedFooterHeight] = useState(0);

  useEffect(() => {
    const max = Math.max(promptHeaderHeight, editorHeaderHeight);
    if (max > 0) setSyncedHeaderHeight(max);
  }, [promptHeaderHeight, editorHeaderHeight]);

  // Whether the two cards are actually side by side. Below `xl` the grid stacks
  // them, and in Focus Mode there is only ever one column, so in both cases the
  // cross-card sync has nothing to align and is suppressed entirely.
  const [isSideBySide, setIsSideBySide] = useState(() =>
    typeof window === 'undefined' ? true : isTwoColumnWidth(window.innerWidth)
  );
  useEffect(() => {
    const update = () => setIsSideBySide(isTwoColumnWidth(window.innerWidth));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const syncChrome = isSideBySide && !isFocusMode;
  // One column, full workspace: the question, the writing area and the
  // reference material all run down the page in a single stack.
  const isSingleColumn = !isSideBySide && !isFocusMode;
  // `undefined` rather than 0 so each card falls back to its own natural
  // sizing: content-height chrome, and a writing area free to grow to its cap.
  // Keep the last paired header measurements while the cards are stacked so a
  // taller stacked header cannot set the desktop minimum on return.
  const syncedHeader = syncChrome ? syncedHeaderHeight : undefined;
  const syncedFooter = syncChrome ? syncedFooterHeight : undefined;
  const syncedTotal = syncChrome ? syncedTotalHeight : undefined;
  // Exam Mode, side by side: nothing is put away beside the writing card, so the
  // two main cards take the window down to the conditions row, and both stand at
  // the same height. The writing area is then the height of the screen, not a
  // strip above empty space. Floored at the card minimum for a short window.
  const examFillsWindow = isExamMode && syncChrome;
  const cardTotal = examFillsWindow
    ? Math.max(MIN_CARD_HEIGHT, windowHeight - EXAM_CARD_FIXED_RESERVE - examRowHeight)
    : syncedTotal;

  // The prompt's own content height, floored so a one-line question still
  // leaves somewhere to write. The viewport cap that makes a very long
  // scenario scroll inside its card is applied by each card in CSS
  // (`cappedCardHeight`), so it follows a window drag in the same frame.
  // Nothing the student types feeds back into this.
  useEffect(() => {
    if (promptTotalHeight > 0) {
      setSyncedTotalHeight(Math.max(MIN_CARD_HEIGHT, promptTotalHeight));
    }
  }, [promptTotalHeight]);

  useEffect(() => {
    const max = Math.max(promptFooterHeight, editorFooterHeight);
    if (max > 0) setSyncedFooterHeight(max);
  }, [promptFooterHeight, editorFooterHeight]);

  // Focus Mode swaps the full prompt card for the condensed one, which reports
  // neither a total nor a footer height. Its observers disconnect on unmount,
  // so these stale readings are cleared; the synced values themselves are
  // suppressed by `syncChrome` below rather than zeroed, so returning to the
  // two-column view restores the last good sizing instead of flashing through
  // the fallback.
  useEffect(() => {
    if (isFocusMode) {
      setPromptTotalHeight(0);
      setPromptFooterHeight(0);
    }
  }, [isFocusMode]);

  /**
   * The outcomes this question may be linked TO.
   *
   * Read off the topic rather than the navigator's year: this is the year the
   * question is actually in, which is also what a question opened from a shared
   * link needs before the picker has caught up. Lenient — a course that has
   * never labelled its outcomes offers all of them, as it always did.
   */
  const linkableOutcomes = useMemo(
    () => outcomesForYear(currentCourse, yearOfTopic(currentTopic)),
    [currentCourse, currentTopic]
  );

  /**
   * …plus any outcome the question is ALREADY linked to.
   *
   * The panels below resolve `linkedOutcomes` against this list to display
   * them, so an outcome missing from it does not read as "not linked" — it
   * silently disappears. A link made before the years were split, or one made
   * across them, is content someone can see and fix; a blank space is not.
   * Narrowing belongs where new links are made, not where old ones are shown.
   */
  const courseOutcomes = useMemo(() => {
    const linked = currentPrompt?.linkedOutcomes ?? [];
    if (!linked.length) return linkableOutcomes;
    const shown = new Set(linkableOutcomes.map((o) => o.code));
    const strays = (currentCourse?.outcomes ?? []).filter(
      (o) => linked.includes(o.code) && !shown.has(o.code)
    );
    return strays.length ? [...linkableOutcomes, ...strays] : linkableOutcomes;
  }, [linkableOutcomes, currentCourse, currentPrompt?.linkedOutcomes]);

  // The question card and the reference panels are memoised, because this component renders on every
  // keystroke in the response and only the terms panel reads it. The callbacks they are given are
  // built here, on the question they write to. Each is rebuilt when `statePath` changes and never
  // reads a later one, so an AI result that lands after the student has moved to another question
  // is still filed under the question it was asked for.
  const { updateCourses } = syllabusHandlers;
  const { suggestOutcomesForPrompt, recalibrateSamples, setEnrichError } = geminiHandlers;
  const updateQuestion = useCallback(
    (edit: (question: any) => void) =>
      updateCourses((draft: any) => {
        findAndUpdateItem(draft, statePath, edit);
      }),
    [updateCourses, statePath]
  );
  const handleUpdatePrompt = useCallback(
    (updates: Partial<Prompt>) => updateQuestion((p) => Object.assign(p, updates)),
    [updateQuestion]
  );
  const handleKeywordsChange = useCallback(
    (keywords: string[]) =>
      updateQuestion((p) => {
        p.keywords = keywords;
      }),
    [updateQuestion]
  );
  const handleMarkingCriteriaChange = useCallback(
    (criteria: string) =>
      updateQuestion((p) => {
        p.markingCriteria = criteria;
      }),
    [updateQuestion]
  );
  const openGuide = useCallback(() => setIsGuideOpen(true), []);
  const dismissEnrichError = useCallback(() => setEnrichError(null), [setEnrichError]);
  const crumbLabels = useMemo(() => crumbs.map((c) => c.label), [crumbs]);
  const sampleSyllabus = useMemo(
    () => ({
      topicName: syllabusPlacement.topicName,
      subTopicName: syllabusPlacement.subTopicName,
      dotPoint: syllabusPlacement.dotPointText,
    }),
    [syllabusPlacement]
  );
  const {
    handleSampleAnswerGenerated,
    handleDeleteSampleAnswer,
    handleUpdateSampleAnswer,
    handleContributeSampleAnswer,
  } = syllabusHandlers;
  const sampleAnswerActions = useMemo(
    () => ({
      onSampleAnswerGenerated: (answer: SampleAnswer) =>
        handleSampleAnswerGenerated(statePath, answer),
      onDeleteSampleAnswer: (id: string) => handleDeleteSampleAnswer(statePath, id),
      onUpdateSampleAnswer: (answer: SampleAnswer) => handleUpdateSampleAnswer(statePath, answer),
    }),
    [handleSampleAnswerGenerated, handleDeleteSampleAnswer, handleUpdateSampleAnswer, statePath]
  );
  const contributeSampleAnswer = useCallback(
    (answer: SampleAnswer) => handleContributeSampleAnswer(statePath, answer),
    [handleContributeSampleAnswer, statePath]
  );
  const recalibrate = useCallback(
    async (ids: string[], onProgress?: (done: number, total: number) => void) => {
      if (currentPrompt) await recalibrateSamples(currentPrompt, ids, onProgress);
    },
    [recalibrateSamples, currentPrompt]
  );

  const handleSaveDraft = () => {
    // The same ownership rule as flushDraft below. A blur in the render gap after
    // a question switch must not file the previous question's words under this one.
    if (!currentPrompt || answerBelongsTo.current !== currentPrompt.id) return;
    if (userAnswer !== currentPrompt.userDraft) {
      syllabusHandlers.updateCourses((draft: any) => {
        findAndUpdateItem(draft, statePath, (p: any) => {
          p.userDraft = userAnswer;
        });
      });
    }
  };

  /**
   * Which question the text in the writing surface belongs to.
   *
   * Switching questions replaces `userAnswer` in an effect, so for one render the
   * new question is selected while the previous question's words are still in
   * state. Autosaving in that window would write one student's answer onto
   * another question, so every autosave checks this first.
   *
   * Deliberately NOT set when the question changes — that would trust the
   * switch rather than the text. It is set when the answer on screen is
   * demonstrably the one belonging to the selected question (it matches that
   * question's stored draft), and cleared the moment the selection moves.
   */
  const answerBelongsTo = useRef<string | undefined>(undefined);

  /**
   * Everything a save needs, captured together every render.
   *
   * A save must never mix a path from one render with an answer from another —
   * that is precisely how a student's words end up filed under someone else's
   * question. The three travel as one snapshot, so whichever moment a flush
   * fires in, it writes an answer to the question that answer came from.
   */
  /**
   * Time spent on the draft, as the clock last reported it.
   *
   * A ref rather than state, on purpose: the clock ticks once a second, and
   * putting that in state would re-render the whole workspace every second to
   * move a number the workspace does not draw. It rides along with the answer
   * on the next flush instead.
   */
  const elapsedSeconds = useRef(currentPrompt?.draftElapsedSeconds ?? 0);
  const handleElapsedChange = useCallback((seconds: number) => {
    elapsedSeconds.current = seconds;
  }, []);

  // The clock belongs to the question it was counting. Without this, switching
  // question carries the previous question's total into the next flush — the
  // same mistake as filing an answer under the wrong question, which is what
  // `answerBelongsTo` below exists to stop. A layout effect, like the load of the
  // answer itself, so the two always change question together.
  useLayoutEffect(() => {
    elapsedSeconds.current = currentPrompt?.draftElapsedSeconds ?? 0;
  }, [currentPrompt?.id, currentPrompt?.draftElapsedSeconds]);

  const latestDraft = useRef({
    promptId: currentPrompt?.id,
    path: statePath,
    answer: userAnswer,
    stored: currentPrompt?.userDraft,
    storedElapsed: currentPrompt?.draftElapsedSeconds ?? 0,
    draftSaved,
  });
  latestDraft.current = {
    promptId: currentPrompt?.id,
    path: statePath,
    answer: userAnswer,
    stored: currentPrompt?.userDraft,
    storedElapsed: currentPrompt?.draftElapsedSeconds ?? 0,
    draftSaved,
  };

  const flushDraft = useCallback(
    ({ final = false }: { final?: boolean } = {}) => {
      const { promptId, path, answer, stored, storedElapsed, draftSaved } = latestDraft.current;
      if (!promptId || answerBelongsTo.current !== promptId) return;

      const answerChanged = answer !== (stored ?? '');
      // Whole minutes, DURING a session. The clock reports every second and a
      // flush fires on every pause in typing, so writing on any change would
      // put a storage round-trip behind each tick to record a number nobody
      // reads at that resolution.
      //
      // The last flush is not during a session, and the throttle has nothing to
      // save there — it is one write, and skipping it would throw away whatever
      // part-minute had accrued since the last one.
      //
      // It is a backstop rather than the main path. Because the answer and the
      // clock are written together, a flush that saves any typing carries the
      // clock with it, so the debounce covers nearly everything; this matters
      // for the cases the debounce misses, like switching apps on a phone
      // mid-sentence. Reload drift measured against the real app afterwards:
      // one second over 74 seconds of writing.
      const elapsed = elapsedSeconds.current;
      const elapsedChanged = final
        ? elapsed !== storedElapsed
        : Math.floor(elapsed / 60) !== Math.floor(storedElapsed / 60);
      const needsFinalWrite = final && (answerChanged || draftSaved === false);
      if (needsFinalWrite) {
        // The library can already hold the text while its IndexedDB save is still queued.
        syllabusHandlers.stashPendingDraft({
          promptId,
          text: answer,
          elapsed: Math.max(elapsed, storedElapsed),
        });
      }
      if (!answerChanged && !elapsedChanged) {
        if (needsFinalWrite) void syllabusHandlers.persistNow();
        return;
      }

      const recipe = (draft: any) => {
        findAndUpdateItem(draft, path, (p: any) => {
          p.userDraft = answer;
          // Never backwards. A flush can fire from `pagehide` after the clock
          // has been reset for a different question, and a saved total that
          // went down would read as time a student never got back.
          p.draftElapsedSeconds = Math.max(elapsed, storedElapsed);
        });
      };
      // On the way out the write starts at once (persistNow): a timer-based save
      // is the one thing a closing page does not wait for. Otherwise it is the
      // ordinary state update that the autosave timer then writes.
      if (final) void syllabusHandlers.persistNow(recipe);
      else syllabusHandlers.updateCourses(recipe);
    },
    [syllabusHandlers]
  );

  /** The way out: the last chance to record, so nothing is held back. */
  const flushDraftFinal = useCallback(() => flushDraft({ final: true }), [flushDraft]);

  /**
   * Autosave.
   *
   * The draft used to be written only when the writing surface lost focus (or
   * on Evaluate). A student who typed for twenty minutes and closed the tab,
   * or whose browser crashed, or who was signed out by the school's idle
   * timeout, lost the lot — the one thing this app must never do. It now saves
   * a second after typing stops, which is also what makes the "saved" state in
   * the footer honest.
   */
  useEffect(() => {
    flushDraft();
  }, [debouncedUserAnswer, flushDraft]);

  /**
   * …and once more on the way out.
   *
   * `pagehide` is what actually fires when a tab is closed or the page enters
   * the back/forward cache; `visibilitychange` covers switching apps on a
   * phone, which is how most sessions on a phone end. Unmounting counts too —
   * leaving the workspace must not cost the words typed since the last idle
   * save.
   */
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flushDraftFinal();
    };
    // Wrapped rather than passed straight in: an event listener is handed the
    // Event as its first argument, which is not the options object this now
    // takes.
    const onPageHide = () => flushDraftFinal();
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onHidden);
      flushDraftFinal();
    };
  }, [flushDraftFinal]);

  const handleSuggestOutcomes = useCallback(async () => {
    if (!currentPrompt || !currentCourse || isSuggestingOutcomes) return;
    setIsSuggestingOutcomes(true);
    try {
      const outcomes = await suggestOutcomesForPrompt(
        currentPrompt.question,
        // New links come from this question's own year only.
        linkableOutcomes,
        currentPrompt.totalMarks
      );
      if (outcomes) {
        updateQuestion((p) => {
          p.linkedOutcomes = outcomes;
        });
      }
    } finally {
      setIsSuggestingOutcomes(false);
    }
  }, [
    currentPrompt,
    currentCourse,
    isSuggestingOutcomes,
    suggestOutcomesForPrompt,
    linkableOutcomes,
    updateQuestion,
  ]);

  const onInternalEvaluate = () => {
    handleSaveDraft();
    handleEvaluate();
  };

  useKeyboardShortcuts({
    Enter: (e: KeyboardEvent) => {
      if (!isEvaluating && userAnswer.trim() && (e.ctrlKey || e.metaKey)) onInternalEvaluate();
    },
    // The chord yields to an open dialog for the same reason Escape does below:
    // toggling Focus Mode remounts the question card, which would unmount a flag
    // dialog and lose what was typed in it.
    F: () => {
      if (!isOverlayOpen()) onToggleFocusMode();
    },
    // Pressing Escape while in Focus Mode returns to the full workspace — the
    // universal "exit fullscreen" gesture. It yields to anything layered above
    // it: with the outcome brief open, one press used to close the brief AND
    // drop the student out of Focus Mode, because both handlers sit on
    // `window` and neither can stop the other.
    Escape: () => {
      if (isFocusMode && !isOverlayOpen()) onToggleFocusMode();
    },
  });

  // Leaving Focus Mode unmounts whatever held the keyboard (the exit pill, or the
  // writing card on Escape), and focus then falls to <body>, so the next Tab
  // starts again at the top of the page. Hand it to the Focus button instead.
  // Only when focus has actually been lost: a student typing in the response
  // keeps the caret where it is. Entering Focus Mode never moves focus.
  const wasFocusMode = useRef(isFocusMode);
  useEffect(() => {
    const leftFocusMode = wasFocusMode.current && !isFocusMode;
    wasFocusMode.current = isFocusMode;
    if (!leftFocusMode) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    document.querySelector<HTMLElement>('[data-focus-toggle]')?.focus();
  }, [isFocusMode]);

  const { showQualityCheck } = modalHandlers;
  const handleRunQualityCheck = useCallback(
    (content: string, type: 'question' | 'code') => {
      showQualityCheck({
        content,
        type,
        onUpdate: (newContent: string) => {
          updateQuestion((p) => {
            if (type === 'question') p.question = newContent;
          });
        },
      });
    },
    [showQualityCheck, updateQuestion]
  );

  // Layout effects, both of these: the new question and its own text reach the screen
  // together, before the browser can deliver a keystroke. As ordinary effects they left
  // a gap. A key pressed in it replaced the text being loaded, so the box never matched
  // the stored draft, the words never belonged to the question, and nothing written
  // there was saved until the student moved on, which lost it.
  useLayoutEffect(() => {
    // The selection has moved: nothing in the writing surface belongs to it
    // until the load below has actually landed.
    answerBelongsTo.current = undefined;
    setUserAnswer(currentPrompt?.userDraft || '');
  }, [currentPrompt?.id, setUserAnswer]);

  // …and it has landed once what is on screen is what was stored. From then on
  // the student's own edits keep the ownership, which is what makes autosaving
  // them safe.
  useLayoutEffect(() => {
    if (!currentPrompt) return;
    if (userAnswer === (currentPrompt.userDraft ?? '')) {
      answerBelongsTo.current = currentPrompt.id;
    }
  }, [userAnswer, currentPrompt?.id, currentPrompt?.userDraft]);

  if (!currentPrompt) return null;

  // The question picker disables locked tiers, but it is not the only way into
  // a question: a teacher's assignment link sets the path directly, and so
  // does a restored session from when the student still held Plus. The gate
  // belongs on the workspace itself, where every route ends up.
  if (isQuestionTierLocked(getPromptTermInfo(currentPrompt).tier)) {
    return (
      <LockedQuestionNotice
        verb={getPromptTermInfo(currentPrompt).term}
        marks={currentPrompt.totalMarks}
        question={currentPrompt.question}
      />
    );
  }

  // The same panel as the reference rail's. Focus Mode has no rail, so it is
  // built here from the shared `MarkingGuidePanel` and cannot drift from it.
  const markingGuideCard = (
    <MarkingGuidePanel
      prompt={currentPrompt}
      userRole={panelRole}
      onMarkingCriteriaChange={handleMarkingCriteriaChange}
      courseOutcomes={courseOutcomes}
    />
  );

  // Focus Mode's copy of the Syllabus Terms panel, ahead of the Marking Guide so
  // the order matches the one-column page: terms, guide, sample answers. Without
  // it a phone in Focus Mode had no list of terms at all.
  const syllabusTermsCard = (
    <SyllabusTermsPanel
      prompt={currentPrompt}
      topic={currentTopic}
      dotPointText={currentDotPoint?.description}
      subTopicName={currentSubTopic?.name}
      userRole={panelRole}
      onKeywordsChange={handleKeywordsChange}
      isEnriching={isEnriching}
      onRegenerateKeywords={geminiHandlers.handleRegenerateKeywords}
      isRegeneratingKeywords={geminiHandlers.isRegeneratingKeywords}
      regenerateError={geminiHandlers.regenerateKeywordsError}
      onSuggestKeywords={geminiHandlers.handleSuggestKeywords}
      isSuggestingKeywords={geminiHandlers.isSuggestingKeywords}
      suggestError={geminiHandlers.suggestKeywordsError}
      userAnswer={userAnswer}
      onAddWord={insertWord}
      courseOutcomes={courseOutcomes}
      breadcrumb={crumbLabels}
    />
  );

  const sampleAnswersCard = currentPrompt.pendingSampleAnswersId ? (
    <div className="rounded-surface border border-white/10 p-4 text-sm">
      <p role="status">
        {sampleAnswersFailed ? 'Sample answers could not be loaded.' : 'Loading sample answers…'}
      </p>
      {sampleAnswersFailed && (
        <button
          type="button"
          className="mt-2 rounded-lg bg-indigo-600 px-3 py-2 font-semibold text-white"
          onClick={onRetrySampleAnswers}
        >
          Retry sample answers
        </button>
      )}
    </div>
  ) : (
    <SampleAnswersAccordion
      prompt={currentPrompt}
      // The syllabus above this question, so an exemplar is written on the
      // terms the question and its dot point actually name — the same terms
      // the Syllabus Terms panel tells the student to weave in.
      syllabus={sampleSyllabus}
      {...sampleAnswerActions}
      // Handed down for a curator only. The writing surface refuses pasted
      // text from a student so a response is the student's own writing, and
      // "Use" is that same act in one click — the button is not rendered
      // without this handler, and a student's workspace never supplies it.
      onUseSampleAnswer={canCurateContent(panelRole) ? setUserAnswer : undefined}
      onContributeSampleAnswer={
        isCurriculumRemote() && panelRole !== 'guest' ? contributeSampleAnswer : undefined
      }
      userRole={panelRole}
      onRecalibrate={recalibrate}
      fontSize={promptFontSize}
      onFontSizeChange={setPromptFontSize}
    />
  );

  // Where the exemplars sit.
  //
  // Side by side, they belong directly beneath the writing card: a student
  // compares a model answer with the one they have just written, and the two
  // read down one vertical line. Stacked into a single column that logic
  // inverts — the exemplars landed mid-page, between the student's own writing
  // and the syllabus terms and marking guide, so a fully written answer was
  // separated from its reference material by a stack of finished answers. In
  // one column (and in Focus Mode, where they already fall last) they go to the
  // very bottom, past everything a student reads while writing.
  const exemplarsAtBottom = isSingleColumn;
  const editorReferenceSlot =
    isExamMode || exemplarsAtBottom ? undefined : (
      <>
        {/* Focus Mode has no left rail, so the Marking Guide — the other
          placard a student reaches for mid-answer — rides here, folded shut. */}
        {isFocusMode && syllabusTermsCard}
        {isFocusMode && markingGuideCard}
        {sampleAnswersCard}
      </>
    );

  // The question's tier, for the light theme's band-hued surfaces (`.band-surface` in
  // index.css): the breadcrumb, both cards and the panels under them read `--band-rgb`
  // from here. The feedback modal is portalled, so it sets its own.
  const workspaceBandRgb = currentPrompt
    ? getBandRgb(getCommandTermInfo(currentPrompt.verb).tier)
    : undefined;

  return (
    <div
      className={`flex flex-col ${isFocusMode ? 'flex-1 min-h-0' : 'h-full gap-4'}`}
      style={
        workspaceBandRgb ? ({ '--band-rgb': workspaceBandRgb } as React.CSSProperties) : undefined
      }
    >
      {!isFocusMode && showBreadcrumb && (
        <div className="w-full flex-shrink-0">
          <Breadcrumb items={crumbs} />
        </div>
      )}
      {/* Focus Mode has no row across both cards, so there it stays over the writing card. */}
      {!isFocusMode && courseLockNotice}

      {/* Two explicit rows on lg so the right panel spans beside both the
          prompt (row 1) and the reference material (row 2). On mobile the DOM
          order follows the student's journey — question → writing area →
          reference material — instead of burying the editor beneath the
          reference accordions. */}
      <div
        ref={focusLayoutRef}
        // No transition on this grid: `grid-template-columns` cannot interpolate
        // between `none` and a 12-column track list, so `transition-all` animated
        // nothing useful here — it only kept the composited cards in motion while
        // Focus Mode added or removed whole columns, leaving stale paint behind.
        style={
          focusSide
            ? {
                gridTemplateColumns: `minmax(0, ${focusSidePercent}fr) 1.5rem minmax(0, ${100 - focusSidePercent}fr)`,
              }
            : undefined
        }
        className={
          focusSide
            ? 'grid w-full flex-1 min-h-0 items-start'
            : isFocusMode
              ? 'flex flex-col w-full flex-1 min-h-0'
              : 'grid grid-cols-1 xl:grid-cols-12 xl:grid-rows-[auto,1fr] gap-6 flex-1 min-h-0'
        }
      >
        {!isFocusMode && (
          <div className="xl:col-span-5 min-[1880px]:col-span-6 xl:col-start-1 xl:row-start-1">
            <PromptDisplay
              prompt={currentPrompt}
              liveLink={liveLink}
              syllabus={syllabusPlacement}
              isEnriching={isEnriching}
              enrichError={enrichError}
              onVerbClick={openGuide}
              onGenerateScenario={geminiHandlers.handleGenerateScenario}
              onUpdatePrompt={handleUpdatePrompt}
              isGeneratingScenario={geminiHandlers.isGeneratingScenario}
              generateScenarioError={geminiHandlers.generateScenarioError}
              courseOutcomes={courseOutcomes}
              onOutcomeClick={ignoreOutcomeClick}
              userRole={userRole}
              onDismissEnrichError={dismissEnrichError}
              onRunQualityCheck={handleRunQualityCheck}
              onSuggestOutcomes={handleSuggestOutcomes}
              isSuggestingOutcomes={isSuggestingOutcomes}
              fontSize={promptFontSize}
              onFontSizeChange={setPromptFontSize}
              onHeaderResize={syncChrome ? setPromptHeaderHeight : undefined}
              minHeaderHeight={syncedHeader}
              onTotalHeightChange={setPromptTotalHeight}
              onFooterResize={setPromptFooterHeight}
              minFooterHeight={syncedFooter}
              minTotalHeight={cardTotal}
              breadcrumb={crumbLabels}
              courseYear={crumbs[0]?.badge}
              examMode={isExamMode}
              showToast={showToast}
            />
          </div>
        )}

        {isFocusMode && (
          <div
            ref={focusPromptRef}
            id={focusPromptRegionId}
            className={
              focusSide
                ? // Pinned while the page scrolls on to the reference panels under
                  // the writing card, so the question is still there to read from.
                  'animate-fade-in min-w-0 sticky top-4 self-start'
                : `animate-fade-in flex-none ${focusColumnClass} mb-6 sm:mb-0`
            }
          >
            <PromptDisplay
              prompt={currentPrompt}
              liveLink={liveLink}
              syllabus={syllabusPlacement}
              isEnriching={isEnriching}
              enrichError={enrichError}
              onVerbClick={openGuide}
              onGenerateScenario={geminiHandlers.handleGenerateScenario}
              onUpdatePrompt={handleUpdatePrompt}
              isGeneratingScenario={geminiHandlers.isGeneratingScenario}
              generateScenarioError={geminiHandlers.generateScenarioError}
              courseOutcomes={courseOutcomes}
              onOutcomeClick={ignoreOutcomeClick}
              userRole={panelRole}
              onDismissEnrichError={dismissEnrichError}
              onRunQualityCheck={handleRunQualityCheck}
              onSuggestOutcomes={handleSuggestOutcomes}
              isSuggestingOutcomes={isSuggestingOutcomes}
              fontSize={promptFontSize}
              onFontSizeChange={setPromptFontSize}
              condensed
              alignedInset={focusFills}
              scenarioAlwaysOpen={focusSide}
              focusFrame={
                focusSide
                  ? { height: FOCUS_SIDE_CARD_HEIGHT, maxHeight: FOCUS_SIDE_CARD_HEIGHT }
                  : focusFills
                    ? {
                        height:
                          focusPromptHeight === null
                            ? undefined
                            : `min(${focusPromptHeight}px, ${FOCUS_PROMPT_MAX_CSS})`,
                        maxHeight: FOCUS_PROMPT_MAX_CSS,
                      }
                    : undefined
              }
              breadcrumb={crumbLabels}
              courseYear={crumbs[0]?.badge}
              examMode={isExamMode}
              showToast={showToast}
            />
          </div>
        )}

        {focusFills && (
          <FocusSplitter
            valueNow={focusPromptPx}
            min={FOCUS_PROMPT_MIN}
            max={maxFocusPromptHeight(window.innerHeight)}
            controlsId={focusPromptRegionId}
            onResize={setFocusPromptHeight}
            onReset={() => setFocusPromptHeight(null)}
            className={focusColumnClass}
          />
        )}

        {focusSide && (
          <FocusSplitter
            orientation="vertical"
            valueNow={focusSidePercent}
            min={FOCUS_SIDE_PERCENT_MIN}
            max={FOCUS_SIDE_PERCENT_MAX}
            controlsId={focusPromptRegionId}
            containerRef={focusLayoutRef}
            onResize={(percent) => setFocusSidePercent(clampFocusSidePercent(percent))}
            onReset={() => setFocusSidePercent(FOCUS_SIDE_PERCENT_DEFAULT)}
          />
        )}

        <WorkspaceRightPanel
          courseLockNotice={isFocusMode ? courseLockNotice : undefined}
          onOpenProgressReport={() => modalHandlers.openModal('progressReport')}
          isFocusMode={isFocusMode}
          focusMinHeight={
            focusSide
              ? FOCUS_SIDE_CARD_HEIGHT
              : focusFills
                ? focusWritingCardMinHeight(focusPromptPx)
                : undefined
          }
          focusColumnClass={focusColumnClass}
          columnRef={writingColumnRef}
          showToast={showToast}
          userAnswer={userAnswer}
          setUserAnswer={setUserAnswer}
          debouncedUserAnswer={debouncedUserAnswer}
          currentPrompt={currentPrompt}
          syllabus={syllabusPlacement}
          isEvaluating={isEvaluating}
          resultSave={resultSave}
          evaluationResult={evaluationResult}
          evaluationError={evaluationError}
          onSignInForMarking={onSignInForMarking}
          onEvaluate={onInternalEvaluate}
          onSaveDraft={handleSaveDraft}
          isImproving={isImproving}
          improveAnswerError={improveAnswerError}
          evaluatedAnswer={evaluatedAnswer}
          geminiHandlers={geminiHandlers}
          syllabusHandlers={syllabusHandlers}
          statePath={statePath}
          breadcrumbItems={crumbs}
          handleRunQualityCheck={handleRunQualityCheck}
          onToggleFocusMode={onToggleFocusMode}
          promptFontSize={promptFontSize}
          onHeaderResize={syncChrome ? setEditorHeaderHeight : undefined}
          minHeaderHeight={syncedHeader}
          minEditorHeight={cardTotal}
          onFooterResize={setEditorFooterHeight}
          minFooterHeight={syncedFooter}
          writingMode={writingMode}
          onWritingModeChange={onWritingModeChange}
          referenceSlot={editorReferenceSlot}
          // A response is only worth marking — and the feedback only worth
          // reading — if the student wrote it. Curators keep paste: moving
          // sample answers in and out of this surface is part of the job.
          // Exam Mode is the exception to the exception: it simulates sitting
          // the paper, and nobody pastes into an exam booklet.
          blockPaste={isExamMode || !canCurateContent(userRole)}
          draftSaved={draftSaved}
          draftSaveFailed={draftSaveFailed}
          draftNotices={draftNotices}
          draftElapsedSeconds={currentPrompt.draftElapsedSeconds}
          onElapsedChange={handleElapsedChange}
        />

        {!isFocusMode && (
          <div
            ref={examRowRef}
            className="xl:col-span-5 min-[1880px]:col-span-6 xl:col-start-1 xl:row-start-2 self-start"
          >
            {isExamMode ? (
              <ExamConditionsPlacard onBackToCoach={() => onWritingModeChange('coach')} />
            ) : (
              <ReferenceMaterials
                prompt={currentPrompt}
                topic={currentTopic}
                dotPointText={currentDotPoint?.description}
                subTopicName={currentSubTopic?.name}
                userRole={userRole}
                onKeywordsChange={handleKeywordsChange}
                onMarkingCriteriaChange={handleMarkingCriteriaChange}
                isEnriching={isEnriching}
                onRegenerateKeywords={geminiHandlers.handleRegenerateKeywords}
                isRegeneratingKeywords={geminiHandlers.isRegeneratingKeywords}
                regenerateError={geminiHandlers.regenerateKeywordsError}
                onSuggestKeywords={geminiHandlers.handleSuggestKeywords}
                isSuggestingKeywords={geminiHandlers.isSuggestingKeywords}
                suggestError={geminiHandlers.suggestKeywordsError}
                userAnswer={userAnswer}
                onAddWord={insertWord}
                courseOutcomes={courseOutcomes}
                breadcrumb={crumbLabels}
              />
            )}
          </div>
        )}

        {/* Last in the stack, and only there: at `xl` the exemplars are back
          under the writing card (see `exemplarsAtBottom`), and `xl:hidden`
          covers the frame between a resize past the breakpoint and the state
          catching up, so the pair can never both render. */}
        {exemplarsAtBottom && !isExamMode && <div className="xl:hidden">{sampleAnswersCard}</div>}

        <CommandTermGuideModal
          isOpen={isGuideOpen}
          onClose={() => setIsGuideOpen(false)}
          termInfo={getPromptTermInfo(currentPrompt)}
          marks={currentPrompt.totalMarks}
          band={getTargetBand(currentPrompt.totalMarks, getPromptTermInfo(currentPrompt).tier)}
        />
      </div>
    </div>
  );
};

// Memoised so that opening or closing a modal — which re-renders App but leaves
// every Workspace prop referentially unchanged (see the useMemo'd handler bags
// in App.tsx) — no longer re-renders the entire writing area. This is what makes
// heavy modals feel instant to close.
export default React.memo(Workspace);
