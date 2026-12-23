import React, { useState, useEffect, useCallback, useId, useMemo, useRef } from 'react';
import { Prompt, WritingMode } from '../types';
import { getCommandTermInfo, getExpectedTerms, getPromptTermInfo } from '../data/commandTerms';
import { getQuestionSeconds } from '../utils/pastHscUtils';
import { BandConfig } from '../utils/renderUtils';
import { useWritingMetrics } from '../hooks/useWritingMetrics';
import type { SyllabusPlacement } from '../utils/syllabusTermSource';
import {
  ChevronDown,
  Timer,
  Play,
  Pause,
  RotateCcw,
  Check,
  Sparkles,
  AlignLeft,
  BookMarked,
} from 'lucide-react';
import {
  PANEL_HEADER_CLOSED,
  PANEL_HEADER_OPEN,
  PANEL_ROW_MIN_H,
  PANEL_SURFACE,
  EXAM_PANEL_SURFACE,
} from '../utils/panelStyles';
import { PanelReadChip, useOpenedOnce } from './PanelDisclosure';
import { REFERENCE_TILE, REFERENCE_TILE_NEUTRAL } from './ReferencePanelHeader';
import { TERM_CHIP_HOVER, TERM_CHIP_RESTING } from '../utils/termChrome';
import { publishExamClock } from '../utils/examClockStore';

interface PillProps {
  label: string;
  active: boolean;
  theme?: BandConfig;
  onClick?: () => void;
  /** Named by the question or its syllabus — a must-use term. */
  keyTerm?: boolean;
}

/**
 * How long a Coach-Mode draft may sit untouched before the clock stops.
 *
 * The clock starts itself on the first keystroke, which is the only way it was
 * ever going to measure anything — in Coach Mode it waited for a Play button
 * almost nobody presses, so the one figure on this strip with a consequence
 * was usually frozen at its starting value. Starting itself means it also has
 * to stop itself: a tab left open overnight would otherwise report a student
 * eight hours over their six-mark question, and a number nobody believes is
 * worse than no number. Exam Mode never pauses — under exam conditions the
 * clock does not stop while you think.
 */
const IDLE_PAUSE_MS = 3 * 60 * 1000;

/**
 * A duration as it is read aloud: "1 minute 1 second", "45 seconds", "7 minutes".
 * Both units pluralise, and a zero unit is left out rather than spoken.
 */
const spokenDuration = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const parts: string[] = [];
  if (minutes > 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  if (secs > 0 || minutes === 0) parts.push(`${secs} ${secs === 1 ? 'second' : 'seconds'}`);
  return parts.join(' ');
};

/** A figure that supports the clock rather than competing with it. */
const SupportStat: React.FC<{ children: React.ReactNode; title?: string }> = ({
  children,
  title,
}) => (
  <span title={title} className="t-label block truncate text-slate-600 dark:text-slate-300">
    {children}
  </span>
);

/** Telemetry, per DesignSpec §4: figures are set in the mono face. */
const Figure: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="font-mono tabular-nums">{children}</span>
);

/**
 * A clock, rather than two numbers and a colon.
 *
 * JetBrains Mono gives the colon a full digit's advance, which is right for a
 * column of figures and wrong for a time: at 30px the lead figure on this strip
 * read as "07 : 00", three tokens with air around the middle one. Pulling the
 * colon in by 0.18em each side closes that without touching the DIGITS, so they
 * keep their tabular advance and the figure does not jitter as it ticks —
 * which is the whole reason it is set in mono.
 *
 * Compared on screen at 30px before choosing: `tracking-tighter` on the whole
 * string was indistinguishable from the default, and 0.28em crowded the colon
 * into the digits either side of it.
 */
const Clock: React.FC<{ value: string }> = ({ value }) => (
  <>
    {value.split(':').map((part, i) => (
      <React.Fragment key={i}>
        {i > 0 && <span className="-mx-[0.18em]">:</span>}
        {part}
      </React.Fragment>
    ))}
  </>
);

/** Compact structural stat (paragraphs / sentences / sentence length). */
const StructureTile: React.FC<{
  label: string;
  value: string | number;
  alert?: boolean;
  title?: string;
}> = ({ label, value, alert = false, title }) => (
  <div
    title={title}
    className={`rounded-xl border p-2.5 text-center transition-colors duration-300 ${
      alert
        ? 'border-amber-300 dark:border-amber-500/30 bg-amber-50/60 dark:bg-amber-900/10'
        : 'border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/[0.03]'
    }`}
  >
    <span className="block text-lg font-black tabular-nums tracking-tight text-slate-900 dark:text-white">
      {value}
    </span>
    <span className="t-label block text-slate-600 dark:text-slate-400 mt-0.5">{label}</span>
  </div>
);

const Pill: React.FC<PillProps> = React.memo(({ label, active, theme, onClick, keyTerm }) => {
  const interactiveStyle = onClick
    ? 'cursor-pointer hover:scale-[1.02] active:scale-[0.98]'
    : 'cursor-default';

  const baseStyle = `inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-xl text-[11px] font-semibold tracking-tight transition-all duration-300 border ${interactiveStyle}`;

  let colorStyle = `${TERM_CHIP_RESTING} ${TERM_CHIP_HOVER}`;

  if (active && theme) {
    colorStyle = `${theme.bg} ${theme.text} ${theme.border} shadow-sm`;
  } else if (active) {
    colorStyle =
      'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 shadow-sm';
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      title={
        keyTerm
          ? 'Named in the question or its syllabus — a must-use term'
          : 'Supporting term — click to add it to your answer'
      }
      className={`${baseStyle} ${colorStyle}`}
    >
      {active ? (
        <Check className="w-2.5 h-2.5" strokeWidth={3} />
      ) : keyTerm ? (
        // The same bookmark the Syllabus Terms panel gives a must-use chip, so
        // a term that matters more is recognisable as the same thing on both
        // surfaces rather than two unrelated decorations.
        <BookMarked className="w-2.5 h-2.5 shrink-0 opacity-70" />
      ) : (
        <div className="w-1 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
      )}
      <span>{label}</span>
    </button>
  );
});

interface WritingMetricsDashboardProps {
  userAnswer: string;
  prompt: Prompt;
  onAddWord: (word: string) => void;
  writingMode?: WritingMode;
  /** The syllabus above this question, so the term tracker can mark the terms
   *  the question names itself — the same split the panel above it shows. */
  syllabus?: SyllabusPlacement;
  /**
   * Time already spent on this question, restored from the saved draft.
   *
   * The clock lives here but the record does not: it is saved on the Prompt
   * beside `userDraft`, by the same machinery and under the same ownership
   * guard, because writing six minutes onto the wrong question is the same
   * class of mistake as writing an answer onto it.
   */
  elapsedSeconds?: number;
  /** Reports the running total upward. See `onElapsedChange` in Workspace:
   *  it lands in a ref, not in state, so a ticking clock never re-renders the
   *  workspace — the value is picked up by the next draft flush. */
  onElapsedChange?: (seconds: number) => void;
}

export const WritingMetricsDashboard: React.FC<WritingMetricsDashboardProps> = React.memo(
  ({
    userAnswer,
    prompt,
    onAddWord,
    writingMode = 'coach',
    syllabus,
    elapsedSeconds = 0,
    onElapsedChange,
  }) => {
    // Exam Mode: no live feedback — just the essentials (words + a running
    // countdown). The syllabus %, insights, term tracker and connectors are all
    // coaching aids and stay hidden.
    const isExamMode = writingMode === 'exam';
    // Collapsed by default. The headline stats stay on the strip; the detail
    // panels below are reference material a student opens deliberately, not
    // something that should push the evaluation results off screen.
    const [isCollapsed, setIsCollapsed] = useState(true);
    const opened = useOpenedOnce(!isCollapsed, prompt.id);
    const bodyId = useId();
    const [isTimerActive, setIsTimerActive] = useState(false);

    const commandTermInfo = useMemo(
      () => getPromptTermInfo(prompt),
      [prompt.verb, prompt.bandCeiling, prompt.totalMarks]
    );
    const { wordCount, analysis, keywordStats, progressInfo } = useWritingMetrics(
      userAnswer,
      prompt,
      syllabus
    );

    // The term tracker lists every term as a pill. Ordering them by whether the
    // question names them puts the ones a marker is looking for at the front of
    // each group, which is the only place a student reads before scrolling.
    const isKeyTerm = useMemo(() => {
      const keyTerms = new Set(keywordStats.mustUse);
      return (term: string) => keyTerms.has(term);
    }, [keywordStats.mustUse]);
    const byPriority = useMemo(
      () => (terms: string[]) => [
        ...terms.filter(isKeyTerm),
        ...terms.filter((t) => !isKeyTerm(t)),
      ],
      [isKeyTerm]
    );
    const recommendedTime = useMemo(
      () => getQuestionSeconds(prompt, commandTermInfo),
      [prompt, commandTermInfo]
    );
    const expectedTerms = useMemo(
      () => getExpectedTerms(prompt.totalMarks, commandTermInfo),
      [prompt.totalMarks, commandTermInfo]
    );
    // Time SPENT, not time left. The clock used to count a remaining figure
    // down and stop dead at 00:00, where it sat red for the rest of the
    // session — a cliff at exactly the moment the information gets useful,
    // because "you are two minutes over" is what a student practising under
    // HSC conditions actually needs to know. Counting up and deriving the
    // remainder gives both readings from one number, and the overrun has
    // somewhere to go.
    const [elapsed, setElapsed] = useState(elapsedSeconds);
    /** The same total, readable from a timer or an effect without a stale value. */
    const elapsedRef = useRef(elapsedSeconds);
    /**
     * Where the clock stands: the total it started from, and the wall-clock
     * moment it last started or resumed. Elapsed time is read from the wall
     * clock against this anchor rather than counted tick by tick. A background
     * tab throttles timers and a sleeping laptop stops them, so a counted clock
     * undercounts exactly when nobody is watching — which is when an exam runs.
     */
    const anchor = useRef({ base: elapsedSeconds, startedAt: 0 });
    /** Whether the clock is counting, readable from an effect without a stale value. */
    const runningRef = useRef(false);
    /** Whether the budget has already been announced for this question and mode. */
    const budgetAnnounced = useRef(false);
    /** The one polite announcement, set once when the budget is reached. */
    const [announcement, setAnnouncement] = useState('');
    /** Set when the STUDENT pressed pause, so typing does not override them. */
    const pausedByUser = useRef(false);
    const lastTypedAt = useRef(0);
    /** What the clock was last set up for, so a MODE change can be told from a
     *  remount. The two want opposite things — see below. */
    const setUpFor = useRef<{ promptId: string; exam: boolean } | null>(null);
    /** The answer on screen when this question first appeared — see the typing effect. */
    const staleAnswer = useRef<{ promptId: string; text: string } | null>(null);

    const showElapsed = useCallback((seconds: number) => {
      elapsedRef.current = seconds;
      setElapsed(seconds);
    }, []);
    /** Where the clock stands at `at`, counted from the wall clock. */
    const elapsedAt = useCallback(
      (at: number) =>
        anchor.current.base + Math.max(0, Math.floor((at - anchor.current.startedAt) / 1000)),
      []
    );
    /** Starts, or resumes, counting from the total on screen right now. */
    const startClock = useCallback(() => {
      anchor.current = { base: elapsedRef.current, startedAt: Date.now() };
      runningRef.current = true;
      setIsTimerActive(true);
    }, []);
    /** Stops at `at`, so the total is the moment the clock stopped, not the moment this ran. */
    const stopClock = useCallback(
      (at: number) => {
        showElapsed(elapsedAt(at));
        runningRef.current = false;
        setIsTimerActive(false);
      },
      [elapsedAt, showElapsed]
    );

    // Reset the clock whenever the question or the mode changes. Keyed on the
    // prompt id (not just the recommended time) so switching between two
    // questions worth the same marks still restarts it. In Exam Mode it starts
    // immediately — you are under exam conditions the moment you switch in.
    //
    // RESTORE OR RESET, and the difference is which of the two happened.
    // Arriving at a question — a fresh mount, a reload, a switch back — should
    // hand back the time already spent on it, which is the whole point of
    // saving it. SWITCHING INTO EXAM MODE should not: that is a fresh attempt
    // under exam conditions, and starting it part-spent would make the
    // simulation a lie. Both paths run this effect, so it has to remember
    // which mode it was last set up in to tell them apart.
    useEffect(() => {
      const previous = setUpFor.current;
      const samePrompt = !!previous && previous.promptId === prompt.id;
      const enteringExam = samePrompt && !previous.exam && isExamMode;
      // Leaving Exam hands back the total the exam clock reached. That is what
      // the draft is about to save; the `elapsedSeconds` prop can lag it until
      // the next flush, so it is not the value to use here.
      const leavingExam = samePrompt && previous.exam && !isExamMode;
      setUpFor.current = { promptId: prompt.id, exam: isExamMode };

      const start = enteringExam ? 0 : leavingExam ? elapsedRef.current : elapsedSeconds;
      showElapsed(start);
      budgetAnnounced.current = start >= recommendedTime;
      setAnnouncement('');
      pausedByUser.current = false;
      lastTypedAt.current = Date.now();
      // Exam Mode is running the moment you switch in; Coach waits for writing.
      if (isExamMode) {
        startClock();
      } else {
        runningRef.current = false;
        setIsTimerActive(false);
      }
      // `elapsedSeconds` is deliberately NOT a dependency: it is the value to
      // restore FROM, and it changes as the clock's own reports are saved back.
      // Listing it would make every save restart the clock it just recorded.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [prompt.id, recommendedTime, isExamMode, showElapsed, startClock]);

    // Announced once, the first time the clock reaches the budget. Read on
    // demand, never every second. A total already past the budget when the
    // question opens (a reload) was marked as told above, so it stays quiet.
    useEffect(() => {
      if (elapsed < recommendedTime || budgetAnnounced.current) return;
      budgetAnnounced.current = true;
      setAnnouncement(isExamMode ? 'Time is up for this question.' : 'Suggested time reached.');
      // Keyed on the count alone: the budget and mode are read with it, and
      // this runs after the reset above has updated all three together.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [elapsed]);

    // The running total, reported upward for the next draft flush to save.
    useEffect(() => {
      onElapsedChange?.(elapsed);
    }, [elapsed, onElapsedChange]);

    // Writing starts the clock, and resumes it after an idle pause. Pressing
    // Pause is a decision, so it survives the next keystroke.
    //
    // THE STORED DRAFT ARRIVING IS NOT A KEYSTROKE. From in here it looks
    // exactly like one — the text changes — and it happens on every mount,
    // every reload and every switch back to a question already started. This
    // fired on the mere PRESENCE of text, so once the clock began surviving a
    // reload, reloading also started it: a student who came back to read what
    // they had written was charged for the reading, up to the three-minute
    // idle pause, without typing a character.
    //
    // The test is the one the workspace already uses to decide whether an
    // answer belongs to its question: what is on screen is the stored draft
    // until it differs from it.
    //
    // THE WORKSPACE HANDS OVER ITS ANSWER A SECOND LATE. The text here is the
    // debounced answer, so for a second after a question switch it still holds
    // the PREVIOUS question's words. Those are not typing, whatever the new
    // question's draft is. Whatever was on screen when this question appeared is
    // recorded as stale, and only a change away from it counts as writing.
    const openedWith = useRef(prompt.id);
    useEffect(() => {
      // Only a switch can leave stale words behind. On mount the text is this
      // question's own draft, and the draft check above already covers it.
      if (openedWith.current === prompt.id) return;
      openedWith.current = prompt.id;
      staleAnswer.current = { promptId: prompt.id, text: userAnswer };
      // Keyed on the question alone: this is a snapshot taken when it opens.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [prompt.id]);

    useEffect(() => {
      if (!userAnswer.trim()) return;
      if (userAnswer === (prompt.userDraft ?? '')) return;
      const stale = staleAnswer.current;
      if (stale?.promptId === prompt.id && stale.text === userAnswer) return;
      lastTypedAt.current = Date.now();
      if (!pausedByUser.current && !runningRef.current) startClock();
    }, [userAnswer, prompt.userDraft, prompt.id, startClock]);

    useEffect(() => {
      if (!isTimerActive) return;
      const update = () => {
        const now = Date.now();
        // Coach Mode parks itself after the idle limit, at the moment the limit
        // began, not at the moment this tick happened to land: a laptop asleep
        // for an hour must not be counted as an hour of writing.
        if (!isExamMode && now - lastTypedAt.current > IDLE_PAUSE_MS) {
          stopClock(lastTypedAt.current + IDLE_PAUSE_MS);
          return;
        }
        showElapsed(elapsedAt(now));
      };
      const interval = setInterval(update, 1000);
      // A hidden tab may have been throttled for minutes. Catch up the moment
      // it is shown again rather than waiting for the next tick.
      const onVisibilityChange = () => {
        if (document.visibilityState !== 'hidden') update();
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      return () => {
        clearInterval(interval);
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }, [isTimerActive, isExamMode, elapsedAt, showElapsed, stopClock]);

    const formatTime = (s: number) =>
      `${Math.floor(s / 60)
        .toString()
        .padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

    const remainingTime = recommendedTime - elapsed;
    const isOverTime = remainingTime < 0;
    const budgetMinutes = Math.max(1, Math.round(recommendedTime / 60));
    const clock = isOverTime
      ? `+${formatTime(-remainingTime)}`
      : formatTime(Math.max(0, remainingTime));

    // The caption says what the figure beside it is measuring against, which
    // the figure alone cannot: before the clock starts it says the figure is a
    // guide and what earns it, and after it starts it names the direction.
    //
    // It used to open `7 min for 4 marks`, which was a restatement while it sat
    // under a clock reading 07:00 and is a plain repetition now the two are on
    // one line. The marks are the half of that sentence the clock cannot say.
    const clockCaption = isOverTime
      ? `over ${budgetMinutes} min`
      : elapsed === 0
        ? `guide for ${prompt.totalMarks} ${prompt.totalMarks === 1 ? 'mark' : 'marks'}`
        : isTimerActive
          ? `left of ${budgetMinutes} min`
          : 'paused';

    // Tone, not opacity. The sub-minute state used to be `animate-pulse` on red
    // text — an opacity animation on a reading, which DesignSpec §2 rule 3 is
    // written to keep out of this codebase, and it dipped the contrast of the
    // one figure that had just become urgent.
    const clockTone = isOverTime
      ? 'text-red-600 dark:text-red-400'
      : remainingTime <= 60
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-slate-900 dark:text-white';

    // A ticking display is not readable as digits by a screen reader, and
    // role="timer" is implicitly aria-live="off", so this is read on demand
    // rather than announced every second.
    const spokenClock = `${spokenDuration(Math.abs(remainingTime))} ${isOverTime ? 'over' : 'left of'} the ${budgetMinutes} minute guide for this question`;

    // The Exam clock, published for the writing card's footer (ExamClockChip). The
    // strings are the ones this strip prints, so the two never disagree. Published
    // on every commit: the store drops an unchanged reading, so this costs nothing
    // while the figure holds still, and it cannot leave a stale reading behind when
    // the question changes.
    useEffect(() => {
      publishExamClock(
        isExamMode ? { text: clock, caption: clockCaption, over: isOverTime } : null
      );
    });
    // Off the page with the strip: nothing from this question may outlive it.
    useEffect(() => () => publishExamClock(null), []);

    // The panel wears the same surface as every other one below the writing
    // area — see utils/panelStyles. It used to carry a heavier border, a
    // `shadow-xl` and a near-black fill, which made the live stats read as a
    // separate device bolted under the workspace rather than the first of the
    // reference panels.
    //
    // Under exam conditions it is the exam booklet's own edge instead, and not
    // the band-tinted surface: the writing card it belongs to is neutral, and a
    // band-coloured border on the timer read as a different object beside it.
    return (
      <div
        className={`metrics-strip ${isExamMode ? EXAM_PANEL_SURFACE : `${PANEL_SURFACE} edge-ink`}`}
      >
        {/* The divider only earns its place when something sits below it —
            collapsed, it doubled up with the card's own bottom border. */}
        {/* The header row. Its tone follows the disclosure exactly as every other
            panel's header does (`utils/panelStyles`): the open tint while the body
            is open, the hover tint while it is shut, and neither in Exam Mode,
            where there is no disclosure to say anything about. The stretched
            disclosure below is positioned against this row. */}
        <div
          className={`group/metrics relative flex flex-col sm:flex-row items-stretch ${PANEL_ROW_MIN_H} ${
            isExamMode ? '' : isCollapsed ? PANEL_HEADER_CLOSED : PANEL_HEADER_OPEN
          } ${isCollapsed || isExamMode ? '' : 'border-b border-slate-300 dark:border-white/10'}`}
        >
          {/* One lead, two supports.
              Three equal stat boxes — icon, small label, large figure, divider
              — is the treatment the design skill names as the generic default,
              and the three facts here are not equal. The clock is the only one
              that moves on its own, the only one with a consequence, and the
              one a student under exam conditions is actually managing. Words
              and syllabus coverage answer to it. */}
          <div className="flex flex-1 items-center gap-4 sm:gap-6 px-4 sm:px-5 py-2.5 min-w-0">
            {/* The same 40px tile the other panels' headers carry, so the timer's
                row reads as a header and not as a bare strip. It gives way first
                when the strip is narrow (`.metrics-tile` in index.css): in the
                1280px two-column layout the row is about 690px wide, and with the
                tile there the word and term counts were cut to "0 words of abo…"
                and "0 of 8 syllabus t…". The figures are the point; the tile is
                decoration. */}
            <div
              className={`metrics-tile ${REFERENCE_TILE} ${REFERENCE_TILE_NEUTRAL} max-sm:hidden`}
            >
              <Timer className="w-4 h-4" aria-hidden="true" />
            </div>
            {/* The caption sits BESIDE the figure, not under it.
                Stacked, the pair stood 58px tall and dragged the whole panel
                to 82px against the 62px every other panel keeps. Set on one
                line the clock reads the way a clock is spoken — "07:00, guide
                for 4 marks" — and the tallest thing in the row goes back to
                being the two support lines.

                A reserved slot from `md` up, because the caption is the one
                string here that changes length on its own (`paused` to `left
                of 7 min` to `over 7 min`). Left to size itself it shunts the
                word count sideways mid-sentence, which is the sort of motion
                DesignSpec §5 keeps off a static reading.

                From `md` UP, and not from `sm`, because between the two the
                row is at its tightest: the strip goes one-line at 640 and the
                controls take their full width from the start, so holding
                216px here truncated `15 words of about 32` into `15 words…` —
                measured at 640 and 660. A figure the student cannot read is a
                worse trade than a caption that moves three times in a
                session, and those widths are a single column anyway, where
                nothing is lining up against the strip. */}
            <div className="shrink-0 flex items-baseline gap-2 md:w-[13.5rem]">
              <span
                role="timer"
                aria-label={spokenClock}
                className={`font-mono text-2xl sm:text-3xl font-bold tabular-nums tracking-tight leading-none transition-colors duration-500 ${clockTone}`}
              >
                <Clock value={clock} />
              </span>
              <span className="t-label min-w-0 truncate text-slate-600 dark:text-slate-400">
                {clockCaption}
              </span>
            </div>

            <div className="min-w-0 flex flex-col gap-0.5">
              <SupportStat
                title={`${wordCount} of about ${progressInfo.targetCount} words — the usual length of a full-mark answer to a ${prompt.totalMarks}-mark question`}
              >
                <Figure>{wordCount}</Figure> words of about{' '}
                <Figure>{progressInfo.targetCount}</Figure>
              </SupportStat>
              {/* Exam Mode: the placard above names the conditions, so this line says
                  what the clock does, since there is no Pause or Reset to explain it. */}
              {isExamMode ? (
                <SupportStat title="The clock does not pause in Exam Mode. It stops when you hand in, or when you go back to Coach mode.">
                  Runs until hand-in or Coach
                </SupportStat>
              ) : (prompt.keywords?.length || 0) > 0 ? (
                <SupportStat
                  title={`${expectedTerms}+ syllabus terms expected for this verb and mark value`}
                >
                  <Figure>{keywordStats.used.length}</Figure> of{' '}
                  <Figure>{prompt.keywords?.length || 0}</Figure> syllabus terms
                </SupportStat>
              ) : (
                <SupportStat>{progressInfo.targetLabel} target</SupportStat>
              )}
            </div>
          </div>

          {/* The disclosure, stretched over the whole header row.

              It is a SIBLING of the timer and of the controls, never a parent of
              them: a button cannot hold the timer (its children are presentational,
              so `role="timer"` would be lost to a screen reader) and a control
              cannot sit inside a control. So the timer and the words stay where
              they are, and this button is laid over them. The controls below are
              lifted above it (`relative z-10`) so a press on Pause or Reset never
              reaches it. Exam Mode has no disclosure at all. */}
          {!isExamMode && (
            <button
              type="button"
              onClick={() => setIsCollapsed(!isCollapsed)}
              aria-label={isCollapsed ? 'Expand writing metrics' : 'Collapse writing metrics'}
              aria-expanded={!isCollapsed}
              aria-controls={bodyId}
              title={
                isCollapsed
                  ? 'Show syllabus term tracker and structure breakdown'
                  : 'Collapse metrics'
              }
              className="absolute inset-0 w-full cursor-pointer touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60"
            />
          )}

          {/* Exam Mode has no controls: the clock does not stop while you think,
              so there is no Pause, Play or Reset, and no empty box for them. */}
          {!isExamMode && (
            <div className="flex items-center gap-2 px-3 py-1 sm:py-0 border-t sm:border-t-0 sm:border-l border-slate-300 dark:border-white/10">
              {/* On a phone the two controls are one segmented strip of 44px cells,
                so the touch targets are the size of the thumb and the strip is
                no taller than they are. */}
              <div className="relative z-10 flex gap-1 max-sm:gap-0 bg-slate-100 dark:bg-white/5 p-1 max-sm:p-0 max-sm:overflow-hidden rounded-xl border border-slate-300 dark:border-white/10">
                <button
                  onClick={() => {
                    if (isTimerActive) {
                      // A deliberate pause outranks the auto-start: without this,
                      // the next keystroke would start the clock straight back up.
                      pausedByUser.current = true;
                      stopClock(Date.now());
                    } else {
                      pausedByUser.current = false;
                      lastTypedAt.current = Date.now();
                      startClock();
                    }
                  }}
                  aria-label={isTimerActive ? 'Pause timer' : 'Start timer'}
                  title={isTimerActive ? 'Pause timer' : 'Start timer'}
                  className="p-1.5 max-sm:size-11 rounded-lg hover:bg-white dark:hover:bg-white/10 text-slate-600 dark:text-slate-400 transition-all active:scale-90"
                >
                  {isTimerActive ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  onClick={() => {
                    runningRef.current = false;
                    setIsTimerActive(false);
                    pausedByUser.current = false;
                    showElapsed(0);
                  }}
                  aria-label="Reset timer"
                  title="Reset timer"
                  className="p-1.5 max-sm:size-11 rounded-lg hover:bg-white dark:hover:bg-white/10 text-slate-600 dark:text-slate-400 transition-all active:scale-90"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
              {/* The pill is the disclosure's visible label, not a second control:
                the stretched button above it takes the press, so it is marked
                aria-hidden and carries no name of its own. Its hover answers the
                row's, because pressing anywhere on the row toggles the panel. */}
              {!isExamMode && (
                <span
                  aria-hidden="true"
                  className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-full can-hover:group-hover/metrics:bg-slate-100 dark:can-hover:group-hover/metrics:bg-white/10 text-slate-600 dark:text-slate-400 can-hover:group-hover/metrics:text-slate-900 dark:can-hover:group-hover/metrics:text-white transition-all"
                >
                  {/* Named, not just a chevron — the panel starts collapsed, so
                    nothing else tells a student the term tracker is in here. */}
                  <span className="t-label whitespace-nowrap">Terms and structure</span>
                  <PanelReadChip show={opened && isCollapsed} />
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-500 motion-reduce:transition-none ${isCollapsed ? '' : 'rotate-180'}`}
                  />
                </span>
              )}
            </div>
          )}
        </div>

        {/* Improved Smooth Expansion Container — all live-feedback panels; hidden
            entirely under Exam conditions. */}
        <div
          id={bodyId}
          inert={isCollapsed || isExamMode}
          className={`grid transition-all duration-500 ease-in-out ${isCollapsed || isExamMode ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'}`}
        >
          <div className="overflow-hidden">
            <div className="p-4 sm:p-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="flex flex-col gap-2.5">
                  {/* The row wraps, so on a phone the count drops under the heading rather
                      than squeezing "Syllabus terms" onto two lines beside it. */}
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-0.5">
                    <div className="flex items-center gap-3">
                      <Sparkles className="w-4 h-4 shrink-0 text-slate-600 dark:text-slate-400" />
                      <h4 className="t-section whitespace-nowrap text-slate-600 dark:text-slate-400">
                        Syllabus Terms
                      </h4>
                    </div>
                    {(prompt.keywords?.length || 0) > 0 && (
                      <span
                        className={`t-label whitespace-nowrap px-2 py-0.5 rounded-full border ${
                          keywordStats.missed.length === 0
                            ? `${progressInfo.currentBandColor.bg} ${progressInfo.currentBandColor.text} ${progressInfo.currentBandColor.border}`
                            : 'text-slate-600 dark:text-slate-400 border-slate-300 dark:border-white/10'
                        }`}
                        title={
                          keywordStats.mustUseTotal > 0
                            ? `${keywordStats.mustUseUsed} of ${keywordStats.mustUseTotal} key terms the question names, and ${keywordStats.used.length - keywordStats.mustUseUsed} of ${(prompt.keywords?.length || 0) - keywordStats.mustUseTotal} supporting (${expectedTerms}+ expected for this verb/marks)`
                            : `Terms detected (${expectedTerms}+ expected for this verb/marks)`
                        }
                      >
                        {/* Counted apart only where both kinds exist — with one
                            group there is nothing to separate, and the panel
                            above makes the same call the same way. */}
                        {keywordStats.mustUseTotal > 0 &&
                        keywordStats.mustUseTotal < (prompt.keywords?.length || 0)
                          ? `${keywordStats.mustUseUsed}/${keywordStats.mustUseTotal} key · ${keywordStats.used.length - keywordStats.mustUseUsed}/${(prompt.keywords?.length || 0) - keywordStats.mustUseTotal} supporting`
                          : `${keywordStats.used.length}/${prompt.keywords?.length || 0}`}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto custom-scrollbar pr-2">
                    {byPriority(keywordStats.used).map((kw) => (
                      <Pill
                        key={kw}
                        label={kw}
                        active={true}
                        keyTerm={isKeyTerm(kw)}
                        theme={progressInfo.currentBandColor}
                        onClick={() => onAddWord(kw)}
                      />
                    ))}
                    {byPriority(keywordStats.missed).map((kw) => (
                      <Pill
                        key={kw}
                        label={kw}
                        active={false}
                        keyTerm={isKeyTerm(kw)}
                        onClick={() => onAddWord(kw)}
                      />
                    ))}
                    {prompt.keywords?.length === 0 && (
                      <span className="text-xs text-slate-600 dark:text-slate-400 italic">
                        No terms defined
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center gap-3 px-0.5">
                    <AlignLeft className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                    <h4 className="t-section text-slate-600 dark:text-slate-400">Structure</h4>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <StructureTile
                      label="Paragraphs"
                      value={analysis.wordCount > 0 ? analysis.paragraphCount : '—'}
                    />
                    <StructureTile
                      label="Sentences"
                      value={analysis.wordCount > 0 ? analysis.sentenceCount : '—'}
                    />
                    <StructureTile
                      label="Words per sentence"
                      value={analysis.wordCount > 0 ? analysis.avgWordsPerSentence : '—'}
                      alert={analysis.avgWordsPerSentence > 30}
                      title={
                        analysis.avgWordsPerSentence > 30
                          ? 'Sentences are running long — HSC markers reward clear, controlled sentences'
                          : 'Average words per sentence'
                      }
                    />
                  </div>
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-400 px-0.5">
                    {analysis.wordCount === 0
                      ? 'Structure updates live as you write.'
                      : analysis.longestSentenceWords > 45
                        ? `Longest sentence: ${analysis.longestSentenceWords} words — consider splitting it.`
                        : `Longest sentence: ${analysis.longestSentenceWords} words.`}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
        {/* Always in the page, so a change to it is heard. Empty until the
            budget is reached, and kept after the panel so it is not the panel's
            first row. */}
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>
    );
  }
);

WritingMetricsDashboard.displayName = 'WritingMetricsDashboard';
export default WritingMetricsDashboard;
