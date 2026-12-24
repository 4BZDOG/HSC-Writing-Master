import React, { useState, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { EvaluationResult, Prompt, UserFeedback, HierarchyContext } from '../types';
import EvaluationDisplay from './EvaluationDisplay';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import { X, FileCheck, ArrowUpCircle, Check, RotateCw, RotateCcw } from 'lucide-react';
import { isFeatureLocked, isFeedbackLocked } from '../services/entitlements';
import type { ResultAttempts } from '../hooks/useGemini';
import type { JournalAttempt } from '../services/attemptJournal';
import AttemptProgressPanel from './feedback/AttemptProgressPanel';
import AssistanceBadge from './feedback/AssistanceBadge';
import { stripHtmlTags, getBandConfig } from '../utils/renderUtils';
import { marksLabel } from '../utils/marksLabel';
import {
  CARD_HEADER_ICON,
  CARD_HEADER_META,
  CARD_HEADER_TITLE,
  cardHeaderWash,
} from '../utils/cardChrome';
import { presentableRewrite } from './feedback/rewriteText';
import {
  NEUTRAL_PRIMARY,
  NEXT_GROUND,
  POST_MARKING_HEADER,
  PRIMARY_ACTION,
  SECONDARY_ACTION,
} from './feedback/feedbackChrome';
import LevelKey from './feedback/LevelKey';
import { levelFrameVars, resultLevels } from '../utils/reportLevels';
import BandSpinner from './BandSpinner';

interface EvaluationResultModalProps {
  isOpen: boolean;
  onClose: () => void;
  resultSave?: import('../hooks/useResultSave').ResultSave;
  result: EvaluationResult;
  prompt: Prompt;
  userAnswer: string;
  onUseRevisedAnswer: (answer: string) => void;
  onImproveAnswer: () => void;
  /** Open the side-by-side diff. Absent until an improvement has been made. */
  onCompareImprovement?: () => void;
  isImproving: boolean;
  improveAnswerError: string | null;
  onSaveToSamples: () => void;
  onFeedbackSubmit: (feedback: UserFeedback) => void;
  hierarchy?: HierarchyContext;
  /** Opens the progress report, where the student's answers are listed. The
   *  Auto-Saved note is a button only where this is passed. */
  onOpenProgressReport?: () => void;
  /** This result's place among the student's attempts at the question. */
  attempts?: ResultAttempts | null;
  /** Every attempt at the question, oldest first, for the mark trail. */
  attemptHistory?: JournalAttempt[];
  /** Close the feedback and rewrite against it, with the guidance kept beside
   *  the editor. Absent where a retry is not offered, as in Exam Mode. */
  onTryAgain?: () => void;
  /** Opens every attempt at this question. */
  onOpenAttemptHistory?: () => void;
}

const MeshOverlay = ({ opacity = 'opacity-[0.05]' }: { opacity?: string }) => (
  <div
    className={`absolute inset-0 ${opacity} pointer-events-none mix-blend-overlay z-0 transition-opacity duration-500`}
    style={{
      backgroundImage: `url("data:image/svg+xml,%3Csvg width='12' height='12' viewBox='0 0 12 12' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 0v12M0 1h12' stroke='%23ffffff' stroke-width='0.5' fill='none'/%3E%3C/svg%3E")`,
    }}
  />
);

const EvaluationResultModal: React.FC<EvaluationResultModalProps> = ({
  isOpen,
  onClose,
  resultSave,
  result,
  prompt,
  userAnswer,
  onUseRevisedAnswer,
  onImproveAnswer,
  onCompareImprovement,
  isImproving,
  improveAnswerError,
  onSaveToSamples,
  onFeedbackSubmit,
  hierarchy,
  onOpenProgressReport,
  attempts,
  attemptHistory = [],
  onTryAgain,
  onOpenAttemptHistory,
}) => {
  const state = resultSave?.state;
  const retry = state === 'failed' || state === 'queued';
  const statusText = state
    ? {
        saving: 'Saving…',
        queued: 'Saved locally · Retry sync',
        failed: 'Save failed · Retry',
        synced: 'Saved to account',
        local: 'Saved on device',
      }[state]
    : 'Open your answers';
  // 'saving' shows the BandSpinner instead of an icon, so it never reaches here.
  const StatusIcon = retry ? RotateCw : state ? Check : FileCheck;
  const [mounted, setMounted] = useState(false);
  // The footer's note on what "Use this version" does, named by the button it
  // describes. It must be called before the early return below.
  const replacesNoteId = useId();

  // The three levels of this result (utils/reportLevels.ts). The window is the student's
  // You band: its frame, glow and header. The Improved band is the rewrite's, and the Top
  // band is only the key's indicator.
  const upgradesLocked = isFeatureLocked('answerUpgrades');
  const levels = resultLevels(prompt, result, upgradesLocked);
  const frameBand = getBandConfig(levels.you.band);
  const frameVars = levelFrameVars(levels.you.band, (levels.next ?? levels.top).band);

  // Escape closes the feedback like every other modal surface — but never
  // mid-improvement, so the regeneration can't be abandoned half-rendered.
  useEscapeKey(isOpen && !isImproving, onClose);
  useScrollLock(isOpen);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  useEffect(() => {
    if (isOpen && mounted) {
      const originalStyle = window.getComputedStyle(document.body).overflow;
      document.body.style.overflow = 'hidden';

      return () => {
        document.body.style.overflow = originalStyle;
      };
    }
  }, [isOpen, result, mounted]);
  // Not until `mounted`: the dialog is drawn one render after it opens, and focus
  // can only move into a dialog that is on the page.
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen && mounted);

  if (!isOpen || !mounted || typeof document === 'undefined' || !document.body) return null;

  // The rewrite the footer would put in the draft, read the same way the report reads it,
  // so the button is offered exactly when the report shows a rewrite to use.
  const rewrite = presentableRewrite(result.revisedAnswer, upgradesLocked);
  const canUse = !!rewrite.text && result.overallMark < prompt.totalMarks;
  // Trying again is the learning step, so when it is offered it leads, and the
  // rewrite becomes the second choice: a student who rewrites in their own words
  // keeps the next attempt independent.
  const canTryAgain = !!onTryAgain && result.overallMark < prompt.totalMarks;
  const backIsPrimary = !canUse && !canTryAgain;

  const handleTryAgain = () => {
    onTryAgain?.();
    onClose();
  };

  // Only the result this modal is showing: an attempt journalled for another
  // question, or a stale one, must not be read as this result's progress.
  const current = attempts?.promptId === prompt.id ? attempts.current : null;
  const previous = current ? attempts?.previous : null;
  const progressSlot = current ? (
    previous ? (
      <AttemptProgressPanel
        current={current}
        previous={previous}
        history={attemptHistory}
        prompt={prompt}
        feedbackLocked={isFeedbackLocked()}
        onOpenHistory={onOpenAttemptHistory}
      />
    ) : current.assisted ? (
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
        <AssistanceBadge assisted aiShare={current.aiShare} />
        Much of this answer repeats an AI version, so it is recorded as AI-assisted.
      </div>
    ) : null
  ) : null;

  // Taking the rewrite is leaving the feedback, not a toast on top of it: the draft is
  // replaced and the report closes, so the student is back at their own response.
  const handleUse = () => {
    onUseRevisedAnswer(stripHtmlTags(rewrite.text));
    onClose();
  };

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Marking result"
      className="fixed inset-0 z-modal bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div
        className={`clip-stable w-full max-w-6xl min-h-[80vh] max-h-[95vh] bg-[rgb(var(--color-bg-surface))] light:bg-white rounded-surface band-frame frame-ring ${frameBand.border} flex flex-col relative animate-fade-in-up overflow-hidden`}
        style={frameVars as React.CSSProperties}
      >
        {/* The card header, in the student's own band: the same strip as the workspace
            cards, and the level key on it. The strip's ground is the You band's ink, and
            the white on it is the one pairing the cards already hold to AA. */}
        <div
          className={`${POST_MARKING_HEADER} z-20`}
          style={{ background: cardHeaderWash(levels.you.band) }}
        >
          <MeshOverlay opacity="opacity-[0.03]" />

          <div className="flex items-center gap-3 sm:gap-4 relative z-10 min-w-0 flex-1 sm:flex-none">
            <div className={`${CARD_HEADER_ICON} max-sm:hidden`} aria-hidden="true">
              <FileCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className={CARD_HEADER_TITLE}>Marking Feedback</h2>
              <div className="flex items-center gap-2 mt-1.5">
                <span className={`${CARD_HEADER_META} whitespace-nowrap`}>{prompt.verb}</span>
                <span className="w-1 h-1 rounded-full bg-white/70" aria-hidden="true"></span>
                <span className={`${CARD_HEADER_META} whitespace-nowrap`}>
                  {marksLabel(prompt.totalMarks)}
                </span>
              </div>
            </div>
          </div>

          {/* The level key sits right of the title on a desktop, and on its own line below
              `sm`: `max-sm:order-last` moves it beneath the title and the close button. */}
          <LevelKey
            you={levels.you}
            next={levels.next}
            top={levels.top}
            total={prompt.totalMarks}
            className="relative z-10 sm:ml-auto sm:mr-4 max-sm:order-last"
          />

          <div className="flex items-center gap-2 sm:gap-3 relative z-10 shrink-0">
            {(state || onOpenProgressReport) && (
              <button
                type="button"
                disabled={!retry && !onOpenProgressReport}
                onClick={retry ? resultSave?.retry : onOpenProgressReport}
                title={statusText}
                aria-label={
                  statusText +
                  (!retry && state && onOpenProgressReport ? '. Open your answers' : '')
                }
                className="t-label flex items-center gap-2 p-2.5 rounded-xl bg-black/25 text-white border border-white/60 focus-visible:ring-2 focus-visible:ring-white"
              >
                {state === 'saving' ? (
                  <BandSpinner size="sm" />
                ) : (
                  <StatusIcon aria-hidden="true" className="w-4 h-4" />
                )}
                <span role="status" className="max-md:sr-only whitespace-nowrap">
                  {statusText}
                </span>
              </button>
            )}

            <div className="w-px h-8 bg-white/30 sm:mx-2"></div>

            <button
              onClick={onClose}
              aria-label="Close feedback"
              className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 flex items-center justify-center p-2.5 rounded-xl text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 transition-colors"
              title="Close Feedback"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* The desk this modal's cards sit on. The report's cards are paper
            (`bg-surface`) with an edge, so the ground under them is the page's own
            base token: in light it is the cool grey the paper lifts off, and in
            dark the `/50` lets the surface beneath warm it. */}
        {/* The padding sits inside the scrolling desk, not on it. A sticky element holds
            its place at the edge of the scroll container's padding box, not its content
            box, so padding on the scroller left a gutter above the report's section links
            where the report kept scrolling into view. With no padding here the links stick
            flush with the top of the desk, and nothing shows above them. */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar bg-[rgb(var(--color-bg-base))]/50 light:bg-[rgb(var(--color-bg-base))]">
          <div className="p-6 sm:p-10">
            <EvaluationDisplay
              result={result}
              prompt={prompt}
              userAnswer={userAnswer}
              onImproveAnswer={onImproveAnswer}
              onCompareImprovement={onCompareImprovement}
              isImproving={isImproving}
              improveAnswerError={improveAnswerError}
              onSaveToSamples={undefined}
              onFeedbackSubmit={onFeedbackSubmit}
              hierarchy={hierarchy}
              progressSlot={progressSlot}
            />
          </div>
        </div>

        {/* The way out. It sits outside the scrolling desk, so it is there at every
            point in the report and not only at its end. "Use this version" is the
            primary action when there is a rewrite to use; without one, going back is. */}
        {/* One row at every width. The two actions share it, so both are one thumb's
            reach and the footer never stacks into a second band of controls.
            On a phone the note on what "Use this version" does has no row of its
            own: it is the second line of that button, and the button names it too. */}
        <div className="shrink-0 relative z-20 px-4 sm:px-8 py-3 sm:py-4 border-t border-slate-300 dark:border-white/15 bg-[rgb(var(--color-bg-surface-elevated))] flex flex-nowrap items-center justify-end gap-2 sm:gap-3">
          {canUse && (
            <p
              id={replacesNoteId}
              className="hidden sm:block t-label sm:mr-auto text-slate-600 dark:text-slate-400"
            >
              Replaces your draft.
            </p>
          )}
          <button
            onClick={onClose}
            disabled={isImproving}
            aria-label={canTryAgain && canUse ? 'Back to my response' : undefined}
            className={`${backIsPrimary ? `${PRIMARY_ACTION} ${NEUTRAL_PRIMARY}` : SECONDARY_ACTION} whitespace-nowrap max-sm:shrink-0 sm:flex-none`}
          >
            {canTryAgain && canUse ? (
              <>
                <span className="sm:hidden">Back</span>
                <span className="max-sm:hidden">Back to my response</span>
              </>
            ) : (
              'Back to my response'
            )}
          </button>
          {canUse && (
            <button
              onClick={handleUse}
              disabled={isImproving}
              aria-describedby={replacesNoteId}
              className={`${canTryAgain ? SECONDARY_ACTION : `${PRIMARY_ACTION} ${NEXT_GROUND}`} min-w-0 flex-1 sm:flex-none whitespace-nowrap`}
            >
              {/* On a phone the row holds three actions, and the icon is what pushed
                  "Use this version" onto three lines. The label and its note carry the words. */}
              <ArrowUpCircle className="w-4 h-4 shrink-0 max-sm:hidden" aria-hidden="true" />
              <span className="flex flex-col items-start text-left leading-tight">
                Use this version
                <span aria-hidden="true" className="sm:hidden font-normal">
                  Replaces your draft.
                </span>
              </span>
            </button>
          )}
          {canTryAgain && (
            <button
              onClick={handleTryAgain}
              disabled={isImproving}
              className={`${PRIMARY_ACTION} ${NEXT_GROUND} whitespace-nowrap max-sm:shrink-0 sm:flex-none`}
            >
              <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
              Try again
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default EvaluationResultModal;
