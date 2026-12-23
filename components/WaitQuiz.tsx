import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { quizDeck } from '../utils/waitQuiz';

/**
 * A quick check for the AI waits, so the reader has something to do while the
 * marker works rather than only something to read. A note is read and then
 * forgotten; a question the reader has to answer is remembered, and a 20–40
 * second wait is about long enough for two or three of them. Marking carries
 * it most of all, because that is the wait a student sits through with the
 * most at stake.
 *
 * The questions come from utils/waitQuiz.ts, which follows the NESA glossary of
 * key words, the same glossary the marking prompts follow, so the quiz cannot
 * teach a meaning the marker would not accept. A wrong answer is one of the
 * verbs students most often mix up (describe for explain, compare for
 * contrast), and once an answer is picked the verb's own wait tip is shown as
 * the reason.
 *
 * A question about the published HSC results (utils/waitQuiz.ts, shape
 * `number`) shows its year once answered, and its reason is the published fact,
 * so the figure is never read as anyone's mark.
 *
 * Once an answer is picked, the choice that was neither picked nor right is
 * taken off the card, so the feedback has the room.
 *
 * The streak of right answers is kept in sessionStorage, so it carries from one
 * wait to the next within a session. Storage can throw (private windows, blocked
 * site data), so every read and write is guarded and the streak falls back to
 * memory: the card still plays, it just forgets the streak on reload.
 *
 * Only the answer line is a live region, and it changes only when the reader
 * answers, never on the wait's clock, so it does not talk over the card's own
 * status line. The quiz is native buttons in a section. After an answer, focus
 * moves to "Next question", and after that to the new question's first choice,
 * but only when the reader was already inside the card, so the quiz never takes
 * focus from something else on the page. That focus does not scroll the card:
 * the answer is scrolled into view only when its scroll box cuts it off, so the
 * question above it is never pushed out of sight with a gap left behind.
 */

/** The session key for the run of right answers, shared by every wait in the tab. */
const STREAK_KEY = 'band6:wait-quiz-streak';

/**
 * Moves focus without scrolling. A focus call scrolls the element into view by
 * default, and the card holding the quiz is a scroll box: on a short box that
 * jump threw the question above out of sight, and left a gap where it had been.
 * The scroll that is needed is made separately, by `revealFeedback`.
 */
const focusQuietly = (el: HTMLElement | null | undefined): void => {
  el?.focus({ preventScroll: true });
};

/** The nearest ancestor that is scrolling its content now, or null when none is. */
const scrollingAncestor = (el: HTMLElement): HTMLElement | null => {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node;
    }
  }
  return null;
};

/**
 * Scrolls the answer (the feedback and Next) into view only when its scroll box
 * cuts it off. When it already fits, nothing moves, so the question above keeps
 * its place. The answer is the block that is scrolled, not Next alone, so the
 * feedback is never left above the fold with its button out of reach.
 */
const revealFeedback = (el: HTMLElement | null): void => {
  if (!el) return;
  const box = scrollingAncestor(el);
  if (!box) return;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  if (r.top >= b.top && r.bottom <= b.bottom) return;
  if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
};

const readStreak = (): number => {
  try {
    const n = Number(window.sessionStorage.getItem(STREAK_KEY));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    // Storage refused the read: start the streak from nothing.
    return 0;
  }
};

const writeStreak = (value: number): void => {
  try {
    window.sessionStorage.setItem(STREAK_KEY, String(value));
  } catch {
    // Storage refused the write: the streak still counts in memory for this wait.
  }
};

export interface WaitQuizProps {
  /**
   * The command verb the wait is marking, if any. Its question comes first,
   * because it is the verb the student is waiting on. Left out, the quiz is
   * simply a shuffled run of verbs.
   */
  verb?: string;
  /**
   * The wait's ink colour, for the rule down the card's left edge. Any CSS
   * colour: the rule is mixed with the page through `color-mix`, not by
   * appending an alpha to the value, so a theme token works as well as a hex.
   */
  accent: string;
  /** Extra classes for the card, e.g. to let a short wait drop it. */
  className?: string;
}

const WaitQuiz: React.FC<WaitQuizProps> = ({ verb, accent, className }) => {
  const headingId = useId();
  const promptId = useId();
  const deck = useMemo(() => quizDeck(verb), [verb]);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [streak, setStreak] = useState(readStreak);
  const rootRef = useRef<HTMLElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  // The answer: the feedback and "Next question", the block revealFeedback scrolls to.
  const answerRef = useRef<HTMLDivElement>(null);
  // Set when "Next question" is pressed from the keyboard's position inside the
  // card: the button unmounts with the answer, so focus would fall to the page.
  const refocusRef = useRef(false);

  // Once an answer lands, move focus to "Next question" if the reader was
  // already inside the card. The choice they picked stays in the DOM (only
  // aria-disabled), so the check can read focus here, after the render. The
  // focus does not scroll, and the answer is scrolled to only if its box cuts it off.
  useEffect(() => {
    if (picked === null) return;
    const root = rootRef.current;
    if (!root || !root.contains(document.activeElement)) return;
    focusQuietly(nextRef.current);
    revealFeedback(answerRef.current);
  }, [picked]);

  // The new question's first choice takes focus that "Next question" held.
  useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    focusQuietly(groupRef.current?.querySelector<HTMLButtonElement>('button'));
  }, [index]);

  if (deck.length === 0) return null;

  const question = deck[index % deck.length];
  const answered = picked !== null;
  const right = answered && picked === question.answerIndex;
  // The layout follows the words, not the question's shape: short choices (every
  // one 16 characters or fewer) sit in three columns, and any longer choice gives
  // the whole set as a list. Once answered, the card is a list either way: the one
  // choice left is then a single tile in one column, and that read as a stray
  // box beside empty space rather than as the answer.
  const grid = !answered && question.choices.every((c) => c.length <= 16);
  const correct = question.choices[question.answerIndex];
  // A short right answer is quoted in the wrong-answer line. A long one is already
  // shown, highlighted, in the choices, so the line says only that it was not right.
  const quoteCorrect = correct.length <= 24;

  const choose = (choice: number): void => {
    if (picked !== null) return;
    const next = choice === question.answerIndex ? streak + 1 : 0;
    writeStreak(next);
    setStreak(next);
    setPicked(choice);
  };

  const advance = (): void => {
    refocusRef.current = !!rootRef.current?.contains(document.activeElement);
    setIndex((i) => (i + 1) % deck.length);
    setPicked(null);
  };

  const choiceClasses = (i: number): string => {
    const base =
      'ai-wait-choice rounded-lg border px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))]';
    const align = grid ? 'text-center font-medium' : 'text-left';
    if (!answered) {
      return `${base} ${align} cursor-pointer border-slate-300 dark:border-slate-600 light:border-slate-500 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:border-[rgb(var(--color-accent))]`;
    }
    if (i === question.answerIndex) {
      return `${base} ${align} cursor-default border-emerald-500/60 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300`;
    }
    if (i === picked) {
      return `${base} ${align} cursor-default border-red-500/50 bg-red-500/10 text-red-700 dark:text-red-300`;
    }
    // Dimmed by colour, not opacity: opacity composites the text towards the
    // background and drops its contrast well below the undimmed tone's.
    return `${base} ${align} cursor-default border-slate-200 dark:border-slate-700 light:border-slate-400 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400`;
  };

  return (
    <section
      ref={rootRef}
      aria-labelledby={headingId}
      // Read by the stylesheet: an answered quiz on a short box gives up the drawing
      // above it (see index.css, "ai-wait-quiz" answered tier).
      data-answered={answered ? 'true' : 'false'}
      className={`cursor-auto rounded-xl bg-surface-inset px-4 py-3.5 text-left ${className ?? ''}`}
      style={{
        boxShadow: `inset 2px 0 0 color-mix(in srgb, ${accent} 55%, transparent)`,
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h4
          id={headingId}
          className="ai-wait-quiz-title t-label text-slate-800 dark:text-slate-200"
        >
          Quick check
        </h4>
        {streak >= 2 && (
          <span className="text-xs tabular-nums text-slate-600 dark:text-slate-400">
            {streak} right in a row
          </span>
        )}
      </div>

      {/* Keyed by index, so each new question mounts afresh. Not faded in: the fade
          is an opacity animation on this block, and it was seen to sit at zero while the
          answer was on screen, leaving the prompt and the choices blank above the
          feedback. A question that appears at once cannot be caught mid-fade. */}
      <div key={index}>
        <p
          id={promptId}
          className="mt-2 text-[15px] font-medium leading-snug text-slate-900 dark:text-slate-100"
        >
          {question.prompt}
        </p>
        <div
          ref={groupRef}
          role="group"
          aria-labelledby={promptId}
          className={`mt-3 ${grid ? 'grid grid-cols-3 gap-2' : 'flex flex-col gap-2'}`}
        >
          {question.choices.map((choice, i) => {
            // Once answered, only the picked choice and the right one stay on the card.
            if (answered && i !== question.answerIndex && i !== picked) return null;
            return (
              <button
                key={i}
                type="button"
                // aria-disabled, not disabled: a disabled button drops keyboard
                // focus, and the reader is still moving through the choices.
                aria-disabled={answered ? 'true' : undefined}
                onClick={() => choose(i)}
                className={choiceClasses(i)}
              >
                {/* In a column the mark sits above the words, so a short choice keeps its words on one line. */}
                <span
                  className={grid ? 'flex flex-col items-center gap-1' : 'flex items-start gap-2'}
                >
                  {answered && i === question.answerIndex && (
                    <Check className="mt-0.5 w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  {answered && i === picked && i !== question.answerIndex && (
                    <X className="mt-0.5 w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{choice}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div ref={answerRef}>
        <div aria-live="polite" className={answered ? 'mt-3' : undefined}>
          {answered && (
            <>
              <p
                className={`text-sm font-semibold ${
                  right
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-red-700 dark:text-red-300'
                }`}
              >
                {right
                  ? 'Right.'
                  : quoteCorrect
                    ? // A sentence choice brings its own full stop; the quote supplies one.
                      `Not quite. It’s “${correct.replace(/\.$/, '')}”.`
                    : 'Not quite.'}
              </p>
              {question.shape === 'number' && (
                <p className="mt-1 t-label text-slate-600 dark:text-slate-400">
                  HSC in numbers, {question.year}
                </p>
              )}
              {question.reason && (
                <p className="ai-wait-reason mt-1 font-serif italic text-[15px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {question.reason}
                </p>
              )}
            </>
          )}
        </div>

        {answered && (
          <button
            ref={nextRef}
            type="button"
            onClick={advance}
            className="mt-2 text-sm font-semibold text-[rgb(var(--color-accent-ink))] hover:underline underline-offset-4 cursor-pointer"
          >
            Next question
          </button>
        )}
      </div>
    </section>
  );
};

export default WaitQuiz;
