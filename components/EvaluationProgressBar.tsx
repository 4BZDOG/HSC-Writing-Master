import React, { useEffect, useMemo, useState, useRef } from 'react';
import { WAIT_INK } from './AiWaitGlyph';
import AiBusyOverlay from './AiBusyOverlay';
import WaitNoteFigure from './WaitNoteFigure';
import WaitQuiz from './WaitQuiz';
import {
  formatSeconds,
  LONG_SECONDS,
  WaitCard,
  WaitClock,
  WaitDetail,
  WaitStage,
  WaitTrack,
} from './LoadingIndicator';
import { BAND_GROUND } from './feedback/feedbackChrome';
import { ladderBandVars } from './LadderRow';
import { usualWait } from '../utils/aiTimings';
import { waitNotes } from '../utils/waitTips';
import { acquireAiBusy } from '../utils/aiBusySignal';
import { WITHHELD_FEEDBACK } from '../utils/withheldFeedback';
import { useAiProgress } from '../hooks/useAiProgress';
import type { AiProgress, EvalProgressPhase } from '../services/aiCore';
import type { EvaluationResult } from '../types';

/**
 * What the marker is doing, from the real events `services/aiCore` emits —
 * unlike the steps on the generic card, these are reported, not paced.
 * Retries and fallbacks keep the event's own message, because that is the one
 * that names the attempt or the model being switched to.
 */
const PHASE_MESSAGES: Record<EvalProgressPhase, string> = {
  started: 'Getting your response ready',
  sending: 'Sending it to the marker',
  waiting: 'The marker is reading your response',
  thinking: 'The marker is reading your response',
  writing: 'Writing your feedback',
  rewriting: 'Writing your improved answer',
  retrying: 'Trying again',
  fallback: 'Switching to another model',
  parsing: 'Finishing off',
  done: 'Done',
  error: 'Something went wrong',
};

/**
 * The track's segments are the real stages of a marking wait: the response going out, the
 * marker reading it, the feedback being written and, for a plan that includes it, the
 * improved answer. A retry or fallback starts the reading again, so it goes back to that
 * segment, and the amber colour says it is a second attempt.
 */
const segmentFor = (phase: EvalProgressPhase, count: number): number => {
  if (phase === 'started' || phase === 'sending') return 0;
  if (phase === 'writing') return 2;
  if (phase === 'rewriting' || phase === 'parsing' || phase === 'done') return count - 1;
  return 1;
};

/** What the marker has finished so far, in its own counts. */
const detailFor = ({ phase, criteria, words }: AiProgress): string | null => {
  if (phase === 'writing' && criteria) {
    return `${criteria} ${criteria === 1 ? 'criterion' : 'criteria'} marked so far`;
  }
  if (phase === 'rewriting' && words) return `${words} words so far`;
  return null;
};
const TIP_SECONDS = 9;
/** The sticky app header's height, plus a little air: the loader must sit clear of it. */
const HEADER_CLEARANCE_PX = 80;

/**
 * The mark, in the stage where the drawing was, once the marker has finished with it and
 * only the improved answer is still being written. The band's ground is the one the report
 * opens on, so the mark is met in the same colour twice.
 */
const EarlyMark: React.FC<{ marking: EvaluationResult; totalMarks?: number }> = ({
  marking,
  totalMarks,
}) => {
  const tip = marking.quickTip?.trim();
  return (
    <div
      className="ai-wait-glyph h-[136px] shrink-0 flex items-stretch overflow-hidden bg-surface-inset border-b border-primary"
      style={ladderBandVars(marking.overallBand) as React.CSSProperties}
    >
      <div
        className={`${BAND_GROUND} shrink-0 flex flex-col items-center justify-center gap-1 px-6`}
      >
        <span className="text-4xl font-bold leading-none tabular-nums">
          {marking.overallMark}
          {totalMarks !== undefined && <span className="text-2xl">/{totalMarks}</span>}
        </span>
        <span className="text-sm font-bold">Band {marking.overallBand}</span>
      </div>
      {tip && tip !== WITHHELD_FEEDBACK && (
        <div className="min-w-0 flex flex-col justify-center gap-1 px-5 text-left">
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
            Coach&rsquo;s tip
          </span>
          <span className="line-clamp-4 text-sm font-medium leading-snug text-slate-900 dark:text-slate-100">
            {tip}
          </span>
        </div>
      )}
    </div>
  );
};

/**
 * The wait after a student presses Evaluate — the most-seen wait in the app.
 *
 * It is the same card as the generic wait (WaitCard, WaitStage, WaitTrack,
 * WaitClock from LoadingIndicator), with its own wording, and it carries the
 * quick check (WaitQuiz) so the student has a question to answer while the
 * marker works. Its status line is real: it follows the evaluation's own
 * progress, which the server reports as the marker writes, and says when it is
 * retrying or has switched model. The mark, the band and the coach's tip are shown
 * as soon as they are final, while the improved answer is still being written.
 *
 * `verb` is the question's command verb. The quick check opens on a question
 * about it, so the card never quizzes a verb the question did not ask for. The
 * margin notes leave the verb out: its tip comes through the quick check's
 * first question instead, as the reason shown once the student has had a go,
 * so the answer is not given away before they try.
 */
const EvaluationProgressBar: React.FC<{ verb?: string; totalMarks?: number }> = ({
  verb,
  totalMarks,
}) => {
  const progress = useAiProgress('marking');
  const { phase, message, marking, withRewrite } = progress;
  // The clock counts from when the marking began. A student who leaves the question and comes
  // back meets a new card for the same wait, and it carries on from where it was.
  const [startedAt] = useState(() => progress.startedAt ?? Date.now());
  const [elapsedSec, setElapsedSec] = useState(() => Math.floor((Date.now() - startedAt) / 1000));
  const [usual] = useState(() => usualWait('marking'));
  // Read at render, not at module scope — `npm run check:eager-reads` holds
  // that line, since an import read during module init is how a chunk cycle
  // renders the page blank.
  // Advice only: a fact note is a published figure, and the quick check asks about
  // those figures, so the margin does not give the answer away.
  const notes = useMemo(() => waitNotes('evaluation').filter((n) => n.kind === 'advice'), []);
  // A random opening note, so the same card does not always open on the same
  // sentence. The verb's own tip is deliberately not among these notes.
  const [noteOffset] = useState(() => Math.floor(Math.random() * notes.length));
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  useEffect(() => acquireAiBusy(), []);

  // On a phone the page stays scrolled where Evaluate was pressed, which can
  // leave the heading and track under the sticky app header. The veil covers the
  // whole writing card, often far taller than the screen, so centring the veil
  // itself could leave its middle off-screen. The card is what has to be seen, so
  // that is what is centred. Only when it is not already clear: a loader in view
  // does not move.
  useEffect(() => {
    const el = contentRef.current;
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const r = el.getBoundingClientRect();
    const clear = r.top >= HEADER_CLEARANCE_PX && r.bottom <= window.innerHeight;
    if (clear) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, []);

  const isRetrying = phase === 'retrying';
  const isFallback = phase === 'fallback';
  // A server that does not report its progress says nothing after 'sending' until the reply
  // lands, so after a few seconds the honest description is that the marker has it.
  const shownPhase: EvalProgressPhase = phase === 'sending' && elapsedSec >= 3 ? 'waiting' : phase;
  const statusLine =
    (isRetrying || isFallback) && message
      ? message.replace(/\.{3}$/, '')
      : PHASE_MESSAGES[shownPhase];
  const detail = detailFor(progress);
  const segments = withRewrite ? 4 : 3;
  const overdue = elapsedSec > (usual ? usual * 1.5 : LONG_SECONDS);
  const note = notes[(noteOffset + Math.floor(elapsedSec / TIP_SECONDS)) % notes.length];

  // The veil is the shared AiBusyOverlay, so this wait is the same object as
  // every other one. It is laid over the writing card's body, below the header
  // (see Editor), which is why its bottom corners take the card's outer radius (the
  // card's frame is a `.frame-ring` drawn over it) and its top edge is the header's own edge. The card sits inside the veil and
  // is held to its height, so on a phone it scrolls rather than running off. The
  // wider column is for the card's two-column layout on a desktop box (index.css).
  return (
    <AiBusyOverlay show rounded="rounded-b-surface" maxWidth="max-w-3xl">
      <WaitCard accent={WAIT_INK} cardRef={contentRef} quiz>
        <div className="ai-wait-main flex min-w-0 flex-col">
          {marking ? (
            <EarlyMark marking={marking} totalMarks={totalMarks} />
          ) : (
            <WaitStage task="evaluation" accent={WAIT_INK} />
          )}

          <div className="ai-wait-body flex flex-col">
            <div className="flex items-start justify-between gap-4">
              <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="min-w-0 flex-1 text-left"
              >
                <h3 className="ai-wait-title text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  {marking
                    ? `You got ${marking.overallMark}${totalMarks === undefined ? '' : ` out of ${totalMarks}`}`
                    : 'Marking your response'}
                </h3>
                <p className="mt-1 text-sm font-medium text-[rgb(var(--color-accent-ink))]">
                  <span className="ai-wait-step-text">{statusLine}</span>
                </p>
              </div>

              <WaitClock
                elapsed={elapsedSec}
                usual={usual ? `Usually about ${formatSeconds(usual)}` : undefined}
                overdue={overdue}
                overdueText={
                  usual
                    ? 'Longer than usual. Still working.'
                    : 'Still working. A detailed answer takes more reading.'
                }
              />
            </div>

            {detail && <WaitDetail>{detail}</WaitDetail>}

            <WaitTrack
              count={segments}
              active={segmentFor(shownPhase, segments)}
              ink={WAIT_INK}
              amber={isRetrying || isFallback}
            />
          </div>
        </div>

        <div className="ai-wait-aside flex min-w-0 flex-col border-primary">
          <WaitQuiz verb={verb} accent={WAIT_INK} className="ai-wait-quiz" />

          {/* A marker's note in the margin while the real one works. Outside the
              live region, so it is never announced on its own clock. No results
              chart here: this is the wait where the student's own band is decided. */}
          <WaitNoteFigure
            key={note.text}
            note={note}
            accent={WAIT_INK}
            className="ai-wait-note ai-wait-note-with-quiz"
          />
        </div>
      </WaitCard>
    </AiBusyOverlay>
  );
};

export default EvaluationProgressBar;
