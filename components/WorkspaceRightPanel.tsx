import React, { useEffect, useRef, useMemo, useState, useId, useSyncExternalStore } from 'react';
import { Prompt, EvaluationResult, HierarchyContext, WritingMode, StatePath } from '../types';
import Editor from './Editor';
import DraftCheck from './DraftCheck';
import { insertIntoDraft } from '../utils/insertIntoDraft';
import WritingMetricsDashboard from './WritingMetricsDashboard';
import TryAgainBrief from './TryAgainBrief';
import { markDraftAdoptedAi } from '../utils/attemptProgress';
import EvaluationProgressBar from './EvaluationProgressBar';
import { StudentSharingAfterMarking } from './StudentSharingQuestion';
import { AlertTriangle, LogIn, Sparkles } from 'lucide-react';
import { SECONDARY_ACTION } from './feedback/feedbackChrome';
import { getCommandTermInfo, getTargetBand, getPromptTermInfo } from '../data/commandTerms';
import { useWritingMetrics } from '../hooks/useWritingMetrics';
import type { SyllabusPlacement } from '../utils/syllabusTermSource';
import { FOCUS_STACKED_COLUMN } from '../utils/focusLayout';
import { getReadinessChroma } from '../utils/draftReadiness';
import { getBandRgb } from '../utils/renderUtils';
import { rewriteTarget } from './feedback/rewriteText';
import ReadinessMeter from './ReadinessMeter';
import {
  freeEvalsRemaining,
  isFeatureLocked,
  isFeedbackLocked,
  subscribeEvalCount,
} from '../services/entitlements';
import FreeEvalCounter from './FreeEvalCounter';
import type { WorkspaceSyllabusHandlers } from '../hooks/useSyllabusData';
import type { AppGeminiHandlers } from '../hooks/appHandlerTypes';
import { MARKING_TOAST_SLOT, type ShowToast } from '../hooks/useToast';
import { expectsCodeAnswer, promptInvolvesCode } from '../utils/codeAnswer';
import BandSpinner from './BandSpinner';
import { lazyDialog } from './lazyDialog';

const AttemptHistoryModal = lazyDialog(() => import('./AttemptHistoryModal'));
const ImprovementReviewModal = lazyDialog(() => import('./ImprovementReviewModal'));
const EvaluationResultModal = lazyDialog(() => import('./EvaluationResultModal'));

/** Apple keyboards say ⌘; everything else says Ctrl. Read once — it cannot
 *  change while the page is open. */
const IS_APPLE =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const SUBMIT_SHORTCUT = IS_APPLE ? '⌘ ↵' : 'Ctrl ↵';

/** How the Evaluate button is painted: its fill, its lift, its edge, and, for a
 *  band fill, the band whose `--band-rgb` the fill is drawn from. */
interface EvaluateSurface {
  surface: string;
  shadow: string;
  border: string;
  text?: string;
  bandRgb?: string;
}

interface WorkspaceRightPanelProps {
  isFocusMode: boolean;
  /** Focus Mode on a wide window: the writing card's floor, so it takes the
   *  height the question leaves (see `focusWritingCardMinHeight`). */
  focusMinHeight?: string;
  /** Focus Mode: the column's width classes. The reading-width column unless the
   *  student has chosen a wider arrangement (see utils/focusLayout). */
  focusColumnClass?: string;
  /** The column's root, so the workspace can bring the writing card into view. */
  columnRef?: React.Ref<HTMLDivElement>;
  userAnswer: string;
  setUserAnswer: (val: string) => void;
  debouncedUserAnswer: string;
  currentPrompt: Prompt;
  /** The syllabus above this question. Weights the live nudges and the
   *  readiness meter toward the terms the question itself names. */
  syllabus?: SyllabusPlacement;
  isEvaluating: boolean;
  resultSave?: import('../hooks/useResultSave').ResultSave;
  evaluationResult: EvaluationResult | null;
  evaluationError: string | null;
  /** Set for a guest, who has to sign in before a response can be marked. */
  onSignInForMarking?: () => void;
  onEvaluate: () => void;
  onSaveDraft: () => void;
  isImproving: boolean;
  improveAnswerError: string | null;
  evaluatedAnswer: string;
  geminiHandlers: AppGeminiHandlers;
  syllabusHandlers: WorkspaceSyllabusHandlers;
  statePath: StatePath;
  breadcrumbItems: { label: string }[];
  handleRunQualityCheck: (content: string, type: 'question' | 'code') => void;
  onToggleFocusMode: () => void;
  promptFontSize: number;
  onHeaderResize?: (height: number) => void;
  minHeaderHeight?: number;
  minEditorHeight?: number;
  onFooterResize?: (height: number) => void;
  minFooterHeight?: number;
  writingMode: WritingMode;
  onWritingModeChange: (mode: WritingMode) => void;
  /** Marking Guide + Sample Answers — see the Workspace for where they land. */
  referenceSlot?: React.ReactNode;
  /** Students type their own answers; paste is refused. See Editor. */
  blockPaste?: boolean;
  /** Whether everything typed has reached storage. */
  draftSaved?: boolean;
  draftNotices?: React.ReactNode;
  /** The storage layer has failed; the footer must not say "Saved". */
  draftSaveFailed?: boolean;
  /** Time already spent on this question's draft, and where to report it. */
  draftElapsedSeconds?: number;
  onElapsedChange?: (seconds: number) => void;
  /** For the undo offered after a rewrite replaces the draft. */
  showToast?: ShowToast;
  /** Opens the progress report, where the student's answers are listed. */
  onOpenProgressReport?: () => void;
  /** Says above the writing card that marking this course needs an unlock. Focus Mode
   *  only: with both cards on show the Workspace draws it across the pair. */
  courseLockNotice?: React.ReactNode;
}

const WorkspaceRightPanel: React.FC<WorkspaceRightPanelProps> = ({
  courseLockNotice,
  isFocusMode,
  focusMinHeight,
  focusColumnClass = FOCUS_STACKED_COLUMN,
  columnRef,
  userAnswer,
  setUserAnswer,
  debouncedUserAnswer,
  currentPrompt,
  syllabus,
  isEvaluating,
  resultSave,
  evaluationResult,
  evaluationError,
  onSignInForMarking,
  onEvaluate,
  onSaveDraft,
  isImproving,
  improveAnswerError,
  evaluatedAnswer,
  geminiHandlers,
  syllabusHandlers,
  statePath,
  breadcrumbItems,
  onToggleFocusMode,
  promptFontSize,
  onHeaderResize,
  minHeaderHeight,
  minEditorHeight,
  onFooterResize,
  minFooterHeight,
  writingMode,
  onWritingModeChange,
  referenceSlot,
  blockPaste,
  draftSaved,
  draftNotices,
  draftSaveFailed,
  draftElapsedSeconds,
  onElapsedChange,
  showToast,
  onOpenProgressReport,
}) => {
  const isExamMode = writingMode === 'exam';
  // The rewrite, the diff review and the PDF's change list are one feature.
  const upgradesLocked = isFeatureLocked('answerUpgrades');
  const editorRef = useRef<{
    getText: () => string;
    setText: (text: string) => void;
    insertText: (text: string) => void;
  }>(null);

  const commandTermInfo = useMemo(
    () => getPromptTermInfo(currentPrompt),
    [currentPrompt.verb, currentPrompt.bandCeiling, currentPrompt.totalMarks]
  );

  // Code mode for the writing card (see utils/codeAnswer.ts). A question starts
  // in it when its full-mark answer is code; the student's switch holds for that
  // question only, so moving on returns to the question's own default.
  const involvesCode = useMemo(() => promptInvolvesCode(currentPrompt), [currentPrompt]);
  const [codeModeChoice, setCodeModeChoice] = useState<{ promptId: string; on: boolean } | null>(
    null
  );
  const codeMode =
    codeModeChoice?.promptId === currentPrompt.id
      ? codeModeChoice.on
      : involvesCode && expectsCodeAnswer(currentPrompt);

  // The band this prompt actually works toward — the verb's tier is the sole
  // ceiling (NESA-aligned), so a 3-mark Evaluate still targets Band 6.
  const maxBand = useMemo(
    () => getTargetBand(currentPrompt.totalMarks, commandTermInfo.tier),
    [currentPrompt.totalMarks, commandTermInfo.tier]
  );

  // Live analysis of the draft, shared with the metrics dashboard below so the
  // two panels can never describe the same text differently. `readiness` is the
  // single provisional completeness signal (see utils/draftReadiness.ts) — it
  // feeds both the editor's progress meter and the Evaluate button's accent, so
  // the two can never tell a student two different stories about the same draft.
  // `debouncedUserAnswer` settles a second after typing stops, so for that second
  // after a question switch it still holds the previous question's words, and the
  // meter and the Evaluate accent would describe the wrong draft. Until the
  // debounced text has caught up with the answer on screen, for THIS question,
  // read the live answer. `settled` is the question the debounced text last caught
  // up on; it moves only once the two agree, so a stale value never claims a question.
  const [settled, setSettled] = useState({
    promptId: currentPrompt.id,
    text: debouncedUserAnswer,
  });
  if (
    debouncedUserAnswer === userAnswer &&
    (settled.promptId !== currentPrompt.id || settled.text !== debouncedUserAnswer)
  ) {
    setSettled({ promptId: currentPrompt.id, text: debouncedUserAnswer });
  }
  const readinessText = settled.promptId === currentPrompt.id ? debouncedUserAnswer : userAnswer;

  const { insights, readiness, wordCount, keywordStats } = useWritingMetrics(
    readinessText,
    currentPrompt,
    syllabus
  );

  // The Evaluate button's accent tracks draft READINESS, never a predicted band.
  //
  // It once predicted a band from word count and keyword hits and painted itself
  // accordingly, which told a student who had padded their response with syllabus
  // terms that they were on a Band 6 before the AI had read a word. That
  // anti-pattern must never return: the colour here comes from
  // `getReadinessChroma(readiness.chromaLevel)` — the same canonical palette the
  // readiness meter beside it uses, capped at the question's target band so the
  // accent never climbs above the best colour the question can be awarded — and
  // it is honest because it is never colour
  // alone. It only ever signals mechanical completeness (length, structure,
  // keyword coverage, sentence variety — see utils/draftReadiness.ts), and it is
  // always reinforced at the point of submission by the adjacent ReadinessMeter's
  // number + completeness word AND by the button's own aria-label, which speaks
  // the same readiness label and percentage. No surface reads out a band.
  //
  // The accent stays NEUTRAL — the calm indigo below — while there is nothing
  // real to evaluate (`readiness.isNeutral`, i.e. an empty or barely-started
  // draft) and IN EXAM MODE, where nothing may ever hint at scoring. The
  // disabled and evaluating states are painted by the button's own JSX branches
  // and never consume this config, so they stay neutral too. Palette colour is
  // earned only once there is substance to mark.
  //
  // Whatever the accent, the button has to read as the one thing on the bar you
  // press. It sits in a footer of muted grey metrics, so its edge is drawn
  // explicitly: a solid border in the accent hue, and a coloured drop shadow (the
  // band's own `glow`, or indigo's inset-highlighted shadow) that lifts it off
  // the bar rather than the flat `shadow-lg` that vanished against a dark footer.
  const buttonConfig = useMemo((): EvaluateSurface => {
    // The calm indigo default — the button's resting accent, and what it keeps
    // in every neutral/exam/disabled case so colour is never mistaken for a mark.
    // White on `indigo-600` is 6.3:1; the lighter `indigo-500` end it used to
    // run to was 4.47:1, under the 4.5:1 floor, so the gradient stops at `indigo-600`.
    const neutralConfig: EvaluateSurface = {
      surface: 'bg-gradient-to-r from-indigo-700 to-indigo-600',
      shadow:
        'shadow-[0_4px_16px_-4px_rgba(79,70,229,0.65),inset_0_1px_0_0_rgba(255,255,255,0.25)] hover:shadow-[0_8px_24px_-4px_rgba(79,70,229,0.85),inset_0_1px_0_0_rgba(255,255,255,0.3)]',
      border: 'border-indigo-400/70 light:border-indigo-500',
      text: 'text-white',
    };

    // Neutral while the draft is empty (or barely started) and always in Exam
    // Mode. Otherwise it takes the colour the draft has earned so far: the level's
    // calibrated ceiling below "Ready to submit", the question's top colour at it
    // (see `chromaLevel`).
    if (readiness.isNeutral || readiness.chromaLevel === 0 || isExamMode) return neutralConfig;

    // Substance to evaluate, coach mode: the band's own fill, drawn flat from
    // `--band-rgb` as `band-solid`. That class carries its ink, which clears AA
    // on all six hues, where the white this button used to set did not (3.1:1
    // on red in the dark theme). Its `glow` becomes the raised coloured drop
    // shadow so the button keeps the same pressable lift.
    const { config } = getReadinessChroma(readiness.chromaLevel);
    return {
      surface: 'band-solid',
      shadow: `shadow-lg ${config.glow} hover:shadow-xl motion-reduce:transition-none`,
      border: config.border,
      bandRgb: getBandRgb(readiness.chromaLevel),
    };
  }, [readiness.isNeutral, readiness.chromaLevel, isExamMode]);

  /**
   * Put a rewrite in the draft — and keep the way back.
   *
   * Both "Use this version" buttons overwrite the editor with the marker's
   * text. The editor's own undo does not survive a programmatic replacement,
   * so without this the student's draft was gone the moment they pressed it:
   * the copy saved to the sample answers is the evaluated one, not whatever
   * they had typed since.
   */
  const applyRevision = (text: string) => {
    const previous = userAnswer;
    setUserAnswer(text);
    // The next mark on this draft is an AI-assisted one, however much the student
    // edits it afterwards: the journal lowers its bar for calling it assisted.
    markDraftAdoptedAi(currentPrompt.id);
    if (previous.trim() && previous !== text) {
      showToast?.(
        'Your draft now holds the improved version.',
        'success',
        { label: 'Undo', onClick: () => setUserAnswer(previous) },
        MARKING_TOAST_SLOT
      );
    }
  };

  const [historyOpen, setHistoryOpen] = useState(false);
  // Older callers (and test fixtures) pass handlers without the journal; read it
  // defensively so the workspace still renders without one.
  const questionAttempts = (geminiHandlers.attemptHistory ?? []).filter(
    (a) => a.promptId === currentPrompt.id
  );
  // Asked only when there is feedback to show, as the rest of the panel does.
  const feedbackLocked = questionAttempts.length > 0 && isFeedbackLocked();

  // The attempts, as the Written Response header shows them. Not in Exam Mode,
  // where a student writes under exam conditions with nothing beside the page.
  const latestAttempt = questionAttempts[questionAttempts.length - 1];
  const retryUnderWay =
    !!geminiHandlers.tryAgain && geminiHandlers.tryAgain.promptId === currentPrompt.id;
  const attemptStatus =
    !isExamMode && latestAttempt
      ? {
          attemptNumber: latestAttempt.attemptNumber,
          mark: latestAttempt.result.overallMark,
          totalMarks: currentPrompt.totalMarks,
          attemptCount: questionAttempts.length,
          canTryAgain: latestAttempt.result.overallMark < currentPrompt.totalMarks,
          tryingAgain: retryUnderWay,
          onOpenHistory: () => setHistoryOpen(true),
          onToggleTryAgain: retryUnderWay
            ? geminiHandlers.endTryAgain
            : () => geminiHandlers.startTryAgain(),
        }
      : undefined;

  /** Clear the draft for a rewrite from nothing, keeping the way back. */
  const startBlank = () => {
    const previous = userAnswer;
    if (!previous.trim()) return;
    setUserAnswer('');
    showToast?.(
      'Blank page. Your earlier answer is kept with its feedback.',
      'info',
      { label: 'Undo', onClick: () => setUserAnswer(previous) },
      MARKING_TOAST_SLOT
    );
  };

  const handleSaveUserResponse = () => {
    if (!currentPrompt || !evaluationResult || !userAnswer) return;
    const newSample = {
      id: `sa-${Date.now()}`,
      answer: userAnswer,
      band: evaluationResult.overallBand,
      mark: evaluationResult.overallMark,
      source: 'USER' as const,
      feedback: evaluationResult.overallFeedback,
      quickTip: evaluationResult.quickTip,
    };
    syllabusHandlers.handleSampleAnswerGenerated(statePath, newSample);
  };

  /**
   * What the diff review compares, from whichever source produced a rewrite.
   *
   * Two paths produce one: pressing "Improve my answer" (which returns its own
   * target mark and band), and ordinary marking — `evaluateAnswer` is briefed
   * to return the student's answer lifted one mark, and that arrives inside the
   * evaluation result. Only the first used to be reviewable, which meant the
   * comparison was missing from the path almost every student actually takes.
   * The marking rewrite carries no target of its own, so it is derived the same
   * way the model was briefed: one mark up, via the Verb Gate.
   */
  const reviewSubject = useMemo(() => {
    // The server withholds the rewrite for a plan that does not include answer
    // upgrades, so this is defence in depth rather than the gate itself — but
    // it keeps the intent legible at the call site, and stops a stale cached
    // result from re-opening the review after a downgrade.
    if (upgradesLocked) return null;
    // Full marks have no next mark to lift to. The marker hands back the answer
    // the student already wrote, so there is nothing to compare and no "Compare"
    // to offer on the feedback. The same gate stops marking from opening it
    // (`useGemini`).
    if (evaluationResult && evaluationResult.overallMark >= currentPrompt.totalMarks) return null;
    // The improve path carries its own change list (`useGemini.improveAnswer`).
    if (geminiHandlers.improvement) return geminiHandlers.improvement;
    if (!evaluationResult?.revisedAnswer) return null;

    const raw = evaluationResult.revisedAnswer;
    const text = typeof raw === 'string' ? raw : (raw.text ?? '');
    if (!text.trim()) return null;

    // The same mark and band the report and the saved exemplar show: the header
    // must not name a band the report does not give.
    const target = rewriteTarget(
      raw,
      evaluationResult.overallMark,
      currentPrompt.totalMarks,
      commandTermInfo.tier,
      currentPrompt.markingCriteria
    );
    return {
      text,
      mark: target.mark,
      band: target.band,
      originalAnswer: evaluatedAnswer,
      originalMark: evaluationResult.overallMark,
      // What the marker says it changed and why, when the rewrite came with a
      // list. The improve path has none, so the margin simply omits the block.
      keyChanges: typeof raw === 'object' && Array.isArray(raw.keyChanges) ? raw.keyChanges : [],
    };
  }, [
    upgradesLocked,
    geminiHandlers.improvement,
    evaluationResult,
    evaluatedAnswer,
    currentPrompt.totalMarks,
    commandTermInfo.tier,
  ]);

  /**
   * Whether the comparison is actually on screen.
   *
   * `showImprovementReview` alone is not enough to hide the feedback behind:
   * marking sets it as soon as the result carries a rewrite, but there is no
   * modal to show when the plan withheld that rewrite (`reviewSubject` is
   * null). Reading both means a student on the free tier goes straight to their
   * marks instead of watching a blank overlay that never arrives.
   */
  const reviewOpen = !!reviewSubject && !!geminiHandlers.showImprovementReview;

  const hierarchyContext: HierarchyContext = useMemo(
    () => ({
      course: breadcrumbItems[0]?.label || 'Course',
      topic: breadcrumbItems[1]?.label || 'Topic',
      subTopic: breadcrumbItems[2]?.label || 'Sub-topic',
      dotPoint: breadcrumbItems[3]?.label || 'Syllabus Dot Point',
    }),
    [breadcrumbItems]
  );

  /**
   * The same figure the counter chip shows, folded into the button's tooltip
   * for a pointer user who is already hovering it. `useSyncExternalStore`
   * rather than a `useMemo` over a render-triggering prop: the count lives in
   * localStorage and moves for reasons this component cannot see — the sign-in
   * reconciliation, and the server correcting us on a refusal. Keyed on
   * `evaluationResult`, it went stale exactly when it had just been corrected.
   */
  const remainingEvals = useSyncExternalStore(subscribeEvalCount, freeEvalsRemaining, () =>
    freeEvalsRemaining()
  );

  const shortcutName = IS_APPLE ? '⌘ + Enter' : 'Ctrl + Enter';
  const evalCounterTitle =
    remainingEvals === Infinity
      ? ''
      : remainingEvals > 0
        ? ` — ${remainingEvals} free evaluation${remainingEvals === 1 ? '' : 's'} remaining today`
        : ' — daily free limit reached';

  // Footer-sized, not hero-sized. At 20px of padding and text-xl it was a
  // slab that pushed the writing surface down; the keyboard shortcut and the
  // remaining-evaluations count move into the title so the control itself
  // stays the height of the footer it sits in.
  // The footer is laid out by Editor, which places these three pieces: the
  // free-markings count, the readiness meter and this button. They are handed
  // over separately because they sit in different rows on a phone.
  //
  // The free tier's remaining markings, VISIBLE rather than in a tooltip — see
  // the note in FreeEvalCounter. Renders nothing for anyone who isn't metered.
  // `order-1`: the footer places the chip after the meter from `md`, and first on
  // the phone's status row (see the footer in Editor).
  // `max-md:ml-auto`: on the wrapped layout it sits at the right of its row, above
  // Evaluate, rather than trailing the status text.
  const checkTrigger = useRef<HTMLButtonElement>(null);
  const evaluationErrorRef = useRef<HTMLDivElement>(null);
  // The failure is announced by its role, but on a screen this tall it sits
  // below the fold, under the writing card. Bring it into view so a sighted
  // student who has been waiting sees what happened without hunting for it.
  useEffect(() => {
    if (!evaluationError) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    evaluationErrorRef.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: reduce ? 'auto' : 'smooth',
    });
  }, [evaluationError]);
  // Not for a guest who has to sign in first: a count of markings they cannot use
  // contradicts the notice beside it.
  const footerCounter = onSignInForMarking ? null : (
    <FreeEvalCounter className="order-1 max-md:ml-auto" />
  );

  // The draft-readiness meter, which the button's accent is read against. Hidden
  // in Exam Mode exactly as Live Insights is, so nothing hints at scoring there.
  //
  // Keep the readiness label above the track at all widths and offer the
  // detailed checks only once there is a draft for them to assess.
  const footerProgress = isExamMode ? undefined : (
    <ReadinessMeter
      readiness={readiness}
      onOpenChecks={
        wordCount > 0
          ? () => {
              const button = checkTrigger.current;
              if (!button || button.disabled) return;
              if (button.getAttribute('aria-expanded') === 'false') button.click();
              button.focus({ preventScroll: true });
              button.scrollIntoView?.({ block: 'start' });
            }
          : undefined
      }
      className="flex-1 min-w-0"
      barClassName="flex-1 min-w-[2rem] max-w-xs"
    />
  );

  // An empty draft is `aria-disabled`, not `disabled`. A disabled button takes no
  // focus and no hover, so the reason in its title was out of reach of a keyboard,
  // a screen reader and a touch screen alike. Now it stays focusable and the reason
  // is read with it. The click handler does nothing for an empty draft, which is
  // the same guard `handleEvaluate` in App applies to Ctrl + Enter.
  const draftEmpty = !userAnswer.trim();
  const emptyHintId = useId();

  const evaluateButton = onSignInForMarking ? (
    <button
      type="button"
      onClick={onSignInForMarking}
      className={`${SECONDARY_ACTION} ml-auto shrink-0`}
    >
      <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
      Sign in for AI marking
    </button>
  ) : (
    <>
      {/* The reason the button is muted, for a screen reader and for the
          button's aria-describedby. Not drawn: on a desktop it took ~200px of the
          footer's one row and left the readiness bar 32px wide, while the meter
          beside it already says "Start writing" for an empty draft. */}
      {!isEvaluating && draftEmpty && (
        <span id={emptyHintId} className="sr-only">
          Write a response first, then evaluate
        </span>
      )}
      <button
        onClick={() => {
          // Refused while marking, as well as for an empty draft. It is aria-disabled
          // rather than `disabled` for the marking too: a disabled button drops focus
          // to the body the moment marking starts, so when the feedback closes there
          // is no control left to hand focus back to (WCAG 2.4.3).
          if (draftEmpty || isEvaluating) return;
          onEvaluate();
        }}
        aria-disabled={isEvaluating || draftEmpty ? true : undefined}
        aria-describedby={!isEvaluating && draftEmpty ? emptyHintId : undefined}
        // The accent hue is honest only when the readiness label + percentage
        // ride with it. When the button is coloured (substance to mark, coach
        // mode), the accessible name speaks that same readiness; otherwise it
        // falls back to the visible "Evaluate"/"Evaluating" text.
        aria-label={
          !isEvaluating && userAnswer.trim() && !readiness.isNeutral && !isExamMode
            ? `Evaluate — draft readiness: ${readiness.label}, ${readiness.percent}%`
            : undefined
        }
        title={
          isEvaluating
            ? 'Evaluating your response…'
            : !userAnswer.trim()
              ? 'Write a response first, then evaluate'
              : `Evaluate your response (${shortcutName})${evalCounterTitle}`
        }
        // 44px tall on a phone, the touch target a thumb needs; the footer it sits
        // in is the height of this button, so it grows with it and no further.
        style={
          buttonConfig.bandRgb
            ? ({ '--band-rgb': buttonConfig.bandRgb } as React.CSSProperties)
            : undefined
        }
        className={`
          group px-4 py-2 sm:px-5 sm:py-2.5 min-h-11 sm:min-h-0 rounded-xl font-black text-xs sm:text-sm tracking-tight
          max-lg:ml-auto max-lg:min-w-[7.5rem] max-lg:justify-center
          transition-all duration-300 flex items-center gap-2 flex-shrink-0 border
          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400
          focus-visible:ring-offset-2 focus-visible:ring-offset-[rgb(var(--color-bg-surface))]
          ${
            isEvaluating
              ? 'bg-slate-800 light:bg-slate-200 text-slate-400 cursor-wait border-white/15 light:border-slate-300 shadow-inner'
              : !userAnswer.trim()
                ? 'bg-slate-800/60 light:bg-slate-200/80 text-slate-500 cursor-not-allowed border-white/10 light:border-slate-400 opacity-50'
                : `${buttonConfig.surface} ${buttonConfig.text ?? ''} ${buttonConfig.shadow} hover:scale-[1.03] active:scale-[0.98] ${buttonConfig.border}`
          }
        `}
      >
        {isEvaluating ? (
          <>
            <BandSpinner size="sm" tone="current" />
            <span className="text-slate-400">Evaluating</span>
          </>
        ) : (
          <>
            <Sparkles
              className={`w-4 h-4 transition-transform duration-300 ${
                userAnswer.trim() ? 'group-hover:rotate-12 group-hover:scale-110' : 'opacity-40'
              }`}
            />
            {/* The label's colour is the fill's own: white on the indigo default,
              and the band's ink on the band fill (`band-solid`), so it is unset
              there. Applied unconditionally, the white painted the DISABLED label
              too — legible against the dark footer, invisible against the light
              theme's pale grey one. Unset, the label inherits the button's colour. */}
            <span className={userAnswer.trim() ? buttonConfig.text : undefined}>Evaluate</span>
            {/* The platform's own key. It always read ⌘↵ — a Mac key, on the
                Windows and ChromeOS machines most NSW schools issue, where
                the shortcut is Ctrl + Enter — and at 9px the glyph blurred
                into a smudge. Full strength on an enabled button: dimmed to
                60%, the band ink fell to 3.3:1 on the red fill. */}
            <kbd
              className={`hidden md:inline text-[10px] font-bold border rounded-lg px-1.5 py-0.5 tracking-normal whitespace-nowrap transition-opacity ${
                userAnswer.trim()
                  ? 'bg-white/15 border-white/10'
                  : 'bg-black/5 border-current/20 opacity-50'
              }`}
            >
              {SUBMIT_SHORTCUT}
            </kbd>
          </>
        )}
      </button>
    </>
  );

  return (
    <div
      ref={columnRef}
      className={`${
        isFocusMode
          ? `col-span-1 ${focusColumnClass}`
          : // The same columns in every mode: Exam Mode swaps the rail for its
            // conditions placard rather than widening this card, so the headers
            // of the two cards stay level.
            'xl:col-span-7 xl:col-start-6 min-[1880px]:col-span-6 min-[1880px]:col-start-7 xl:row-start-1 xl:row-span-2'
      } flex flex-col gap-6 pt-0 self-start`}
    >
      {/* `self-start` on the column and no flex-1 here: this panel shares a
          grid row-span with the reference rail, and stretching to match a rail
          that is now much taller opened a void between the writing card and
          everything below it. */}
      {courseLockNotice}
      <div className="relative group flex flex-col">
        <div className="flex flex-col relative shadow-lg rounded-surface">
          <Editor
            ref={editorRef}
            value={userAnswer}
            onChange={setUserAnswer}
            onEvaluate={onEvaluate}
            onSave={onSaveDraft}
            disabled={isEvaluating}
            placeholder={`Write your ${commandTermInfo.term} answer here.`}
            className="flex-grow"
            focusMinHeight={focusMinHeight}
            keywords={currentPrompt.keywords}
            verb={currentPrompt.verb}
            bandCeiling={currentPrompt.bandCeiling}
            totalMarks={currentPrompt.totalMarks}
            promptId={currentPrompt.id}
            isFocusMode={isFocusMode}
            onToggleFocusMode={onToggleFocusMode}
            // The editor's progress prop is a 0..1 completeness ratio; readiness
            // is 0..100, so it is scaled down. Same signal the Evaluate button
            // and the ReadinessMeter read, so the three never disagree.
            progress={readiness.percent / 100}
            readiness={readiness}
            syncedFontSize={promptFontSize}
            maxBand={maxBand}
            onHeaderResize={onHeaderResize}
            minHeaderHeight={minHeaderHeight}
            minTotalHeight={minEditorHeight}
            onFooterResize={onFooterResize}
            minFooterHeight={minFooterHeight}
            writingMode={writingMode}
            onWritingModeChange={onWritingModeChange}
            codeMode={codeMode}
            onCodeModeChange={
              involvesCode
                ? (on) => setCodeModeChoice({ promptId: currentPrompt.id, on })
                : undefined
            }
            footerCounter={footerCounter}
            footerProgress={footerProgress}
            footerAction={evaluateButton}
            attemptStatus={attemptStatus}
            retryGuidance={
              attemptStatus && retryUnderWay ? (
                <TryAgainBrief
                  prompt={currentPrompt}
                  attempts={questionAttempts}
                  tryAgain={geminiHandlers.tryAgain}
                  feedbackLocked={feedbackLocked}
                  onEndTryAgain={geminiHandlers.endTryAgain}
                  onOpenHistory={() => setHistoryOpen(true)}
                  onStartBlank={userAnswer.trim() ? startBlank : undefined}
                />
              ) : undefined
            }
            // The marking wait is laid inside the card, under its header,
            // rather than over the whole box. See Editor for why the header
            // stays uncovered and the border never sits under the veil.
            busyOverlay={
              isEvaluating ? (
                <EvaluationProgressBar
                  verb={currentPrompt.verb}
                  totalMarks={currentPrompt.totalMarks}
                />
              ) : undefined
            }
            blockPaste={blockPaste}
            questionText={currentPrompt.question}
            draftSaved={draftSaved}
            draftNotices={draftNotices}
            draftSaveFailed={draftSaveFailed}
          />
        </div>
      </div>

      {/* Evaluation failure belongs beside the button that caused it. Rendered
          at the foot of the column it landed ~1000px below the Evaluate
          control — a student waited fifteen seconds and saw nothing happen. */}
      {evaluationError && (
        <div
          ref={evaluationErrorRef}
          role="alert"
          className="bg-red-500/10 light:bg-red-50 border border-red-500/20 light:border-red-200 text-red-400 light:text-red-700 p-8 rounded-panel animate-fade-in flex items-start gap-5 shadow-lg shadow-red-900/10 backdrop-blur-xl"
        >
          <div className="p-3 rounded-2xl bg-red-500/20">
            <AlertTriangle className="w-6 h-6 shrink-0" />
          </div>
          <div>
            <h4 className="t-label mb-2">
              {/timed? ?out/i.test(evaluationError)
                ? 'Evaluation Timed Out'
                : /quota|limit|429/i.test(evaluationError)
                  ? 'Marking limit reached'
                  : /key|denied|permission/i.test(evaluationError)
                    ? 'Marking unavailable'
                    : 'Evaluation Failed'}
            </h4>
            <p className="text-sm leading-relaxed">{evaluationError}</p>
            {/timed? ?out/i.test(evaluationError) ? (
              <p className="text-xs mt-2 opacity-70">
                Tip: long answers on a busy connection can time out. Try again in a moment, or
                shorten your response and re-submit.
              </p>
            ) : (
              <p className="text-xs mt-2 opacity-70">What you wrote is still here.</p>
            )}
            <button
              onClick={onEvaluate}
              className="t-label mt-3 px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 transition-colors"
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {/* Live Insights, the metrics strip and whatever the Workspace slots in
          below (exemplars, and in Focus Mode the marking guide) read as one
          set of reference panels, so they share the reference rail's own
          16px rhythm (`gap-1` + each panel's `mb-3`) rather than the 24px
          the outer column uses to hold the writing card apart from the set —
          the two gaps looked close enough alike to read as a mistake rather
          than two different relationships. */}
      <div className="flex flex-col gap-4">
        {!isExamMode && (
          <DraftCheck
            triggerRef={checkTrigger}
            insights={insights}
            wordCount={wordCount}
            missingTerms={keywordStats.missedInPriority}
            onInsertTerm={insertIntoDraft}
          />
        )}

        <WritingMetricsDashboard
          userAnswer={debouncedUserAnswer}
          prompt={currentPrompt}
          syllabus={syllabus}
          writingMode={writingMode}
          elapsedSeconds={draftElapsedSeconds}
          onElapsedChange={onElapsedChange}
          onAddWord={(word) => {
            const event = new CustomEvent('insert-text', { detail: word });
            window.dispatchEvent(event);
          }}
        />

        {/* Whatever the Workspace decided belongs under the writing card in
            this layout — the exemplars beside a two-column workspace, and in
            Focus Mode the syllabus terms and marking guide too, since there is no left rail to
            hold it. */}
        {referenceSlot && <div className="flex flex-col">{referenceSlot}</div>}
      </div>

      {/*
        Portalled and fixed, so where it sits in this tree is immaterial.

        The marking feedback waits behind the comparison. Marking returns the
        student's own answer lifted one mark, and the diff is the one screen
        that names what the extra mark was for — behind a "Compare with mine"
        button on the summary, most students never opened it. So when there is
        a rewrite to show, the comparison goes first and this opens as the
        student continues out of it. `evaluationResult` is untouched throughout,
        so closing the comparison reveals the feedback rather than costing a
        re-mark.
      */}
      <StudentSharingAfterMarking hasResult={!!evaluationResult} />
      {evaluationResult && (
        <EvaluationResultModal
          isOpen={!!evaluationResult && !reviewOpen}
          onClose={geminiHandlers.resetEvaluation}
          resultSave={resultSave}
          result={evaluationResult}
          prompt={currentPrompt}
          userAnswer={evaluatedAnswer}
          onUseRevisedAnswer={applyRevision}
          onImproveAnswer={() =>
            geminiHandlers.improveAnswer(evaluatedAnswer, currentPrompt, evaluationResult)
          }
          onCompareImprovement={
            reviewSubject ? () => geminiHandlers.setShowImprovementReview(true) : undefined
          }
          isImproving={isImproving}
          improveAnswerError={improveAnswerError}
          onSaveToSamples={handleSaveUserResponse}
          onFeedbackSubmit={geminiHandlers.handleFeedbackSubmit}
          hierarchy={hierarchyContext}
          onOpenProgressReport={onOpenProgressReport}
          attempts={geminiHandlers.resultAttempts}
          attemptHistory={questionAttempts}
          onTryAgain={
            isExamMode
              ? undefined
              : () =>
                  geminiHandlers.startTryAgain(
                    geminiHandlers.resultAttempts?.promptId === currentPrompt.id
                      ? geminiHandlers.resultAttempts.current.id
                      : undefined
                  )
          }
          onOpenAttemptHistory={() => setHistoryOpen(true)}
        />
      )}

      <AttemptHistoryModal
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        prompt={currentPrompt}
        attempts={questionAttempts}
        feedbackLocked={feedbackLocked}
        onTryAgainFrom={
          isExamMode
            ? undefined
            : (id) => {
                geminiHandlers.startTryAgain(id);
                if (evaluationResult) geminiHandlers.resetEvaluation();
              }
        }
      />

      {/* The diff review. Either the first thing a student sees after marking,
          or a detour off the feedback summary when they regenerate the upgrade
          — `continueLabel` is how the footer says which. */}
      {reviewSubject && (
        <ImprovementReviewModal
          isOpen={reviewOpen}
          onClose={() => geminiHandlers.setShowImprovementReview(false)}
          continueLabel={
            geminiHandlers.improvementReviewLeadsToFeedback ? 'See my full feedback' : undefined
          }
          improvedAnswer={reviewSubject.text}
          originalAnswer={reviewSubject.originalAnswer}
          originalPrompt={currentPrompt}
          targetBand={reviewSubject.band}
          targetMark={reviewSubject.mark}
          originalMark={reviewSubject.originalMark}
          keyChanges={reviewSubject.keyChanges}
          // The marker's own advice, beside the edits that act on it. Withheld
          // where the plan redacts it, rather than listing the placeholder.
          markerAsked={isFeedbackLocked() ? undefined : evaluationResult?.improvements}
          // Applying the rewrite ends the feedback as well. The marks were for the
          // draft the student has just replaced, and closing the review would
          // otherwise bring the summary straight back over the writing surface.
          onApply={(text) => {
            applyRevision(text);
            geminiHandlers.resetEvaluation();
          }}
        />
      )}
    </div>
  );
};

export default WorkspaceRightPanel;
