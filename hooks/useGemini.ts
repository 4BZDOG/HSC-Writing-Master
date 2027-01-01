import { useState, useCallback, useEffect, useRef } from 'react';
import type { ShowToast } from './useToast';
import { Draft } from 'immer';
import {
  Course,
  StatePath,
  EvaluationResult,
  Prompt,
  DotPoint,
  SubTopic,
  Topic,
  CourseOutcome,
  BackgroundTask,
  CommandTermInfo,
  User,
  UserFeedback,
  SampleAnswer,
  SyllabusYear,
} from '../types';
import * as gemini from '../services/geminiService';
import {
  evalLimitMessage,
  isFeatureLocked,
  recordEvaluation,
  requestUpgrade,
  syncFreeEvalCount,
  type PremiumFeatureKey,
} from '../services/entitlements';
import { useResultSave } from './useResultSave';
import { saveResponseFeedback } from '../services/responseService';
import { shareImprovedWork } from '../services/studentSharingService';
import { authService } from '../services/authService';
import { applyEvaluation } from '../utils/progression';
import { announceMilestones, milestonesEarned } from '../utils/achievements';
import { findAndUpdateItem, findSelectionContext } from '../utils/stateUtils';
import { getFocusAreas } from '../utils/dataManagerUtils';
import { getCommandTermInfo, getPromptTermInfo } from '../data/commandTerms';
import { rewriteSampleNote, rewriteTarget } from '../components/feedback/rewriteText';
import { generateId } from '../utils/idUtils';
import { readStoredWritingMode } from '../utils/writingModeStore';
import { promptAsAnswered } from '../utils/ownTextAnswer';
import {
  addAndPruneSampleAnswers,
  mergeCourseContents,
  mergeTopicContents,
  type SyllabusPreviewNode,
} from '../utils/dataManagerUtils';
import {
  LOCAL_OWNER,
  listAttempts,
  notifyJournal,
  recordAttempt,
  subscribeJournal,
  type JournalAttempt,
} from '../services/attemptJournal';
import { judgeAssistance, takeDraftAdoptedAi } from '../utils/attemptProgress';
import { authorshipOfMarked, originOf } from '../utils/sampleAuthorship';
import {
  DEFAULT_SYLLABUS_YEAR,
  outcomesForYear,
  tagOutcomesForYear,
  yearOfOutcome,
  yearOfTopic,
} from '../utils/syllabusYear';

const BG_TASK_CLEANUP_DELAY = 5000;

/**
 * A completed "improve my answer" run: the rewrite, what it is worth, and the
 * student's own answer it was made from. Kept as one value so the review modal
 * can never label one revision with another's mark.
 */
export interface AnswerImprovement {
  text: string;
  mark: number;
  band: number;
  originalAnswer: string;
  originalMark: number;
  /** What the rewrite changed and why, in the marker's words (may be empty). */
  keyChanges: string[];
}

type PreviewNode = SyllabusPreviewNode;

/**
 * The attempt a result on screen belongs to, and the one before it, so the report
 * can say what changed. `previous` is null on a first attempt.
 */
export interface ResultAttempts {
  promptId: string;
  current: JournalAttempt;
  previous: JournalAttempt | null;
}

/** A Try again in progress: the student is rewriting this question from that attempt's feedback. */
export interface TryAgainContext {
  promptId: string;
  fromAttemptId: string;
}

/** The rewrite text of a stored result, or '' when it carried none. */
const rewriteTextOf = (result: EvaluationResult): string =>
  typeof result.revisedAnswer === 'string'
    ? result.revisedAnswer
    : (result.revisedAnswer?.text ?? '');

interface GeminiHookProps {
  persistMarkedLibrary?: (recipe?: (draft: Course[]) => void) => Promise<boolean>;
  showToast: ShowToast;
  updateCourses: (updater: (draft: Draft<Course[]>) => void) => void;
  statePath: StatePath;
  currentPrompt?: Prompt | null;
  currentCourse?: Course | null;
  aiRequiresSignIn?: boolean;
  onApiKeyInvalid: () => void;
  user?: User;
  onUpdateUser?: (user: User) => void;
  /** Opens the unlock prompt for a course the proxy refused (402 course_locked). */
  onCourseLocked?: (courseId: string) => void;
}

export const useGemini = ({
  persistMarkedLibrary,
  showToast,
  updateCourses,
  statePath,
  currentPrompt,
  currentCourse,
  aiRequiresSignIn,
  onApiKeyInvalid,
  user,
  onUpdateUser,
  onCourseLocked,
}: GeminiHookProps) => {
  const { save: resultSave, track } = useResultSave(user?.accountId);
  const [evaluationResult, setEvaluationResult] = useState<EvaluationResult | null>(null);
  /**
   * The answer `evaluationResult` is a mark FOR, captured when it was marked.
   *
   * The report used to be handed the live draft instead, so the moment the
   * draft changed — most visibly when "Use this version" put the rewrite in
   * it — the report printed the rewrite as "your response, as submitted" with
   * the original's 3/4 beside it, the PDF exported it as the student's answer,
   * and "Improve my answer" rewrote the rewrite and diffed it against itself.
   */
  const [evaluatedAnswer, setEvaluatedAnswer] = useState('');
  const evaluationInFlight = useRef<string | undefined>(undefined);
  const [evaluatingPromptId, setEvaluatingPromptId] = useState<string>();
  const isEvaluating = evaluatingPromptId !== undefined && evaluatingPromptId === currentPrompt?.id;
  const [evaluationError, setEvaluationError] = useState<string | null>(null);

  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState<string | null>(null);

  const [isImproving, setIsImproving] = useState(false);
  const [improveAnswerError, setImproveAnswerError] = useState<string | null>(null);
  // The whole upgrade, not three loose strings: the review modal diffs the two
  // texts against each other and labels the result with the mark and band the
  // model was briefed on, so they have to travel together or the header can
  // describe a different revision from the one on screen.
  const [improvement, setImprovement] = useState<AnswerImprovement | null>(null);
  // The diff review opens on its own the moment an upgrade lands — the student
  // asked "how do I get the next mark", and the answer is the comparison, not a
  // block of new prose they have to eyeball against their own.
  const [showImprovementReview, setShowImprovementReviewState] = useState(false);
  /**
   * True while the diff review is standing IN FRONT of the marking feedback
   * rather than having been opened from it.
   *
   * Marking returns the student's own answer lifted one mark, and the comparison
   * is the most teachable thing in the whole result: it names the handful of
   * words that earned the extra mark. Behind a "Compare with mine" button most
   * students never pressed it, so the diff now opens first and the feedback
   * summary waits behind it. The flag exists so the review's primary action can
   * say where it leads ("See my full feedback") instead of just closing.
   */
  const [improvementReviewLeadsToFeedback, setImprovementReviewLeadsToFeedback] = useState(false);

  /**
   * Shows or hides the diff review.
   *
   * Hiding it also ends the comparison-first flag. The flag describes the review
   * standing in front of the marks, and that is over once it is closed. Left set,
   * a later "See the edits" from the summary would re-open the review under the
   * label "See my full feedback" instead of "Back to feedback".
   */
  const setShowImprovementReview = useCallback((show: boolean) => {
    setShowImprovementReviewState(show);
    if (!show) setImprovementReviewLeadsToFeedback(false);
  }, []);

  /**
   * The learning cycle (services/attemptJournal.ts). Every marked attempt is kept
   * with its draft and feedback, so trying again never costs the student what
   * they first wrote, and the report can say what the new attempt earned.
   */
  const journalOwner = user?.accountId || LOCAL_OWNER;
  const [attemptHistory, setAttemptHistory] = useState<JournalAttempt[]>([]);
  const [resultAttempts, setResultAttempts] = useState<ResultAttempts | null>(null);
  const [tryAgain, setTryAgain] = useState<TryAgainContext | null>(null);

  useEffect(() => {
    const promptId = currentPrompt?.id;
    if (!promptId) {
      setAttemptHistory([]);
      return;
    }
    let live = true;
    const load = () =>
      void listAttempts(journalOwner, promptId).then((rows) => {
        if (live) setAttemptHistory(rows);
      });
    load();
    const unsubscribe = subscribeJournal((owner, changed) => {
      if (owner === journalOwner && changed === promptId) load();
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [currentPrompt?.id, journalOwner]);

  // A Try again belongs to one question: moving to another ends it.
  useEffect(() => {
    setTryAgain((prev) => (prev && prev.promptId !== currentPrompt?.id ? null : prev));
  }, [currentPrompt?.id]);

  /** Starts a Try again from an attempt's feedback (the latest one by default). */
  const startTryAgain = useCallback(
    (fromAttemptId?: string) => {
      const promptId = currentPrompt?.id;
      const from = fromAttemptId ?? attemptHistory[attemptHistory.length - 1]?.id;
      if (!promptId || !from) return;
      setTryAgain({ promptId, fromAttemptId: from });
    },
    [currentPrompt?.id, attemptHistory]
  );
  const endTryAgain = useCallback(() => setTryAgain(null), []);

  const [isGeneratingScenario, setIsGeneratingScenario] = useState(false);
  const [generateScenarioError, setGenerateScenarioError] = useState<string | null>(null);

  const [isRegeneratingKeywords, setIsRegeneratingKeywords] = useState(false);
  const [regenerateKeywordsError, setRegenerateKeywordsError] = useState<string | null>(null);

  const [isSuggestingKeywords, setIsSuggestingKeywords] = useState(false);
  const [suggestKeywordsError, setSuggestKeywordsError] = useState<string | null>(null);

  const [activeBackgroundTask, setActiveBackgroundTask] = useState<BackgroundTask | null>(null);
  const enrichmentAttempted = useRef(new Set<string>());
  const cleanupTimeoutRef = useRef<number | null>(null);
  const isMounted = useRef(true);
  const enrichingRef = useRef(new Set<string>());

  // The question currently on screen. AI calls capture the prompt they were
  // started for; when one resolves AFTER the user has moved to a different
  // question, its result must not surface in the UI (the library save still
  // happens — it belongs to the evaluated prompt regardless).
  const activePromptIdRef = useRef<string | undefined>(currentPrompt?.id);
  useEffect(() => {
    activePromptIdRef.current = currentPrompt?.id;
  }, [currentPrompt?.id]);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      if (cleanupTimeoutRef.current) clearTimeout(cleanupTimeoutRef.current);
    };
  }, []);

  const handleApiError = useCallback(
    (error: unknown): string => {
      if (error instanceof gemini.ApiKeyError) {
        onApiKeyInvalid();
        return error.message;
      }
      if (error instanceof gemini.QuotaExceededError) {
        showToast(error.message, 'error');
        return error.message;
      }
      // Paywall, not a fault: the server refused because the free tier's daily
      // evaluations are spent (the client's own counter can be cleared, so
      // this is the authoritative one). Open the upgrade prompt rather than
      // leaving an error message the user can't act on.
      if (error instanceof gemini.EvaluationLimitError) {
        // The server's figures win over the local mirror — including the
        // limit, which an admin can change in the database without a deploy.
        syncFreeEvalCount(error.used, error.limit);
        // Say what the LOCAL pre-check says. The server's own sentence is
        // correct but it is written without a timezone (it cannot know the
        // caller's) and names the plan as a literal, so the same event was
        // described one way when the client caught it and another way when the
        // server did. The sync above has just made the client's figures
        // authoritative, so it can now state the reset too.
        const message = evalLimitMessage();
        showToast(message, 'info');
        // Same limit, reached server-side rather than caught by the local
        // pre-check — so the prompt must say the same thing.
        requestUpgrade('fullFeedback', 'dailyLimit');
        return message;
      }
      // The plan doesn't include this feature at all. Sell the RIGHT thing:
      // the prompt is opened for the feature that was actually refused.
      // The course is locked for this viewer (the proxy's 402 course_locked): the
      // answer is to buy that course, so its unlock prompt opens instead of an error.
      // The server refused a marking with no course attached (400 course_required, which it
      // sends once unlocks are on). Its sentence goes in the error toast.
      if ((error as { code?: unknown })?.code === 'course_required') {
        const message = error instanceof Error ? error.message : 'This question has no course.';
        showToast(message, 'error');
        return message;
      }
      if (error instanceof gemini.CourseLockedError) {
        onCourseLocked?.(error.courseId || currentCourse?.id || '');
        return error.message;
      }
      if (error instanceof gemini.FeatureLockedError) {
        showToast(error.message, 'info');
        requestUpgrade(error.feature as PremiumFeatureKey);
        return error.message;
      }
      return error instanceof Error ? error.message : 'An unknown API error occurred.';
    },
    [onApiKeyInvalid, onCourseLocked, showToast, currentCourse?.id]
  );

  // The syllabus content the selected question sits under — the dot point and
  // its named examples, sub-topic, topic and linked-outcome text — so keyword
  // generation is grounded in the syllabus rather than the question wording,
  // and so the marker can tell the terms the question is built on from the ones
  // that merely support it. Declared here, above its first consumer: `evaluate`
  // lists it as a dependency, and a dependency array is read during render.
  const buildSyllabusContext = useCallback((): gemini.SyllabusKeywordContext | undefined => {
    if (!currentCourse) return undefined;
    const { topic, subTopic, dotPoint } = findSelectionContext(currentCourse, statePath);
    const outcomeTexts = (currentPrompt?.linkedOutcomes || [])
      .map((code) => currentCourse.outcomes.find((o) => o.code === code))
      .filter((o): o is CourseOutcome => !!o)
      .map((o) => `${o.code}: ${o.description}`);
    return {
      topicName: topic?.name,
      subTopicName: subTopic?.name,
      dotPoint: dotPoint?.description,
      focusAreas: getFocusAreas(dotPoint),
      outcomeTexts,
    };
  }, [currentCourse, statePath, currentPrompt?.linkedOutcomes]);

  const evaluate = useCallback(
    async (answer: string, prompt: Prompt) => {
      // A ref claims the marking slot before React can render a disabled
      // button. Switching questions leaves the other editor usable while the
      // original request finishes and stores its result.
      if (evaluationInFlight.current !== undefined) {
        if (evaluationInFlight.current !== prompt.id) {
          showToast(
            'Your previous response is still being marked. Try again when it finishes.',
            'info'
          );
        }
        return;
      }
      evaluationInFlight.current = prompt.id;
      setEvaluatingPromptId(prompt.id);
      setEvaluationError(null);
      setImprovement(null);
      setShowImprovementReview(false);
      setImprovementReviewLeadsToFeedback(false);
      const evalStart = Date.now();
      // Read the question's earlier attempts while the marker works, so the
      // comparison is ready the moment the mark is.
      const owner = journalOwner;
      const priorAttempts = listAttempts(owner, prompt.id);
      const retryOf = tryAgain?.promptId === prompt.id ? tryAgain.fromAttemptId : undefined;
      try {
        // The syllabus above the question, so the marker can tell the terms
        // the question is built on from the ones that merely support it — the
        // same context keyword generation already gets.
        // Sent as the student answered it: an extract question they chose to
        // answer on their own text goes with that wording, not the extract.
        const result = await gemini.evaluateAnswer(
          answer,
          promptAsAnswered(prompt),
          undefined,
          buildSyllabusContext(),
          // Not asked for when the plan withholds it: the server would strip it,
          // so the tokens would be paid for and never read.
          {
            withRewrite: !isFeatureLocked('answerUpgrades'),
            courseId: currentCourse?.id,
            watched: true,
          }
        );
        // The server has now spent one of the caller's daily evaluations, so
        // spend one from the local mirror too — HERE, at the point the call
        // actually happened. It used to be an effect on `evaluationResult` in
        // App, which fired again every time the object was replaced: rating
        // the feedback (handleFeedbackSubmit spreads a new result) charged the
        // student a second evaluation the server never metered.
        if (!isMounted.current) return;
        recordEvaluation();

        // Say whether this is the student's own work, before anything is saved:
        // the verdict goes on the attempt AND on the sample answer, which used to
        // call an answer built from the AI's improved version "Student". AI
        // wording counts only where it is not already theirs: an improved
        // response is their answer lifted a mark, so their own sentences
        // reappearing in a retry is not copying.
        const prior = await priorAttempts;
        const aiTexts = [
          ...prior.map((a) => rewriteTextOf(a.result)),
          ...(prompt.sampleAnswers ?? []).filter((s) => s.source === 'AI').map((s) => s.answer),
        ].filter((t) => t.trim());
        const ownTexts = [
          ...prior.map((a) => a.draft),
          ...(prompt.sampleAnswers ?? [])
            .filter((s) => s.source === 'USER' && originOf(s) === 'human')
            .map((s) => s.answer),
        ];
        const verdict = judgeAssistance(answer, aiTexts, ownTexts, takeDraftAdoptedAi(prompt.id));
        const savedAt = Date.now();

        // The AI rewrite this marking produced, if it has one: its text, and the
        // mark and band it is worth. Worked out here, not inside the state update,
        // so the same values can be shared once the marked answer is saved.
        const revisedText =
          typeof result.revisedAnswer === 'string'
            ? result.revisedAnswer
            : (result.revisedAnswer?.text ?? '');
        const revisedTarget =
          result.revisedAnswer && revisedText.trim()
            ? rewriteTarget(
                result.revisedAnswer,
                result.overallMark,
                prompt.totalMarks,
                getPromptTermInfo(prompt).tier,
                prompt.markingCriteria
              )
            : null;

        let applied = false;
        const addSamples = (draft: Course[]) => {
          findAndUpdateItem(draft, statePath, (p: Draft<Prompt>) => {
            applied = true;
            if (!p.sampleAnswers) p.sampleAnswers = [];

            const userSample: SampleAnswer = {
              id: generateId('sa'),
              answer: answer,
              mark: result.overallMark,
              band: result.overallBand,
              source: 'USER',
              authorship: authorshipOfMarked(verdict),
              savedAt,
              feedback: result.overallFeedback,
              quickTip: result.quickTip,
            };
            p.sampleAnswers = addAndPruneSampleAnswers(p.sampleAnswers, userSample);

            // Guard on the TEXT, not on the field being present. A free-tier
            // result has had its rewrite withheld by the proxy
            // (redactPaidFeedback), and in the structured form that leaves a
            // truthy object with an empty `text` — which would save a blank
            // sample answer carrying the model's mark and band, and let it
            // evict a real exemplar through addAndPruneSampleAnswers. The same
            // guard covers a model that returns an empty rewrite because the
            // answer already scored full marks.
            if (revisedTarget) {
              // What the rewrite is worth: the mark the marker was briefed to
              // reach, and its band derived from that mark. Shared with the
              // report and the review header, so the saved exemplar cannot
              // disagree with what the student was shown.
              const target = revisedTarget;
              const aiSample: SampleAnswer = {
                id: generateId('sa'),
                answer: revisedText,
                mark: target.mark,
                band: target.band,
                source: 'AI',
                // A lift of THIS student's response, not an exemplar written
                // from scratch — the library badges the two differently.
                derivedFromStudent: true,
                authorship: 'ai-human',
                savedAt,
                feedback: rewriteSampleNote({
                  mark: target.mark,
                  band: target.band,
                  totalMarks: prompt.totalMarks,
                  originalMark: result.overallMark,
                  keyChanges:
                    typeof result.revisedAnswer === 'object' ? result.revisedAnswer.keyChanges : [],
                }),
              };
              p.sampleAnswers = addAndPruneSampleAnswers(p.sampleAnswers, aiSample);
            }
          });
        };
        const visible = activePromptIdRef.current === prompt.id;
        const attempt = {
          id: user?.accountId ? crypto.randomUUID() : generateId('attempt'),
          owner: user?.accountId ?? '',
          at: new Date().toISOString(),
          // Students' work (app role 'user', database role 'student') goes to the shared library once it is saved (schema §40).
          shareAs:
            user?.role === 'user'
              ? {
                  authorship: authorshipOfMarked(verdict),
                  improved: revisedTarget
                    ? { text: revisedText, mark: revisedTarget.mark, band: revisedTarget.band }
                    : undefined,
                }
              : undefined,
          promptAppId: prompt.id,
          totalMarks: prompt.totalMarks,
          draft: answer,
          wordCount: answer.trim().split(/\s+/).filter(Boolean).length,
          result,
        };
        if (user?.accountId || !persistMarkedLibrary) updateCourses(addSamples);
        track(
          attempt,
          async () => {
            if (!persistMarkedLibrary) return false;
            // Retry the write of the current library without adding a second sample.
            return (await persistMarkedLibrary(applied ? undefined : addSamples)) && applied;
          },
          visible
        );

        // Keep this attempt with its feedback (the verdict above says whether it
        // is the student's own work).
        const journalRow: JournalAttempt = {
          id: attempt.id,
          owner,
          promptId: prompt.id,
          at: attempt.at,
          attemptNumber: (prior[prior.length - 1]?.attemptNumber ?? 0) + 1,
          ...(retryOf ? { retryOf } : {}),
          draft: answer,
          wordCount: attempt.wordCount,
          totalMarks: prompt.totalMarks,
          verb: prompt.verb,
          writingMode: readStoredWritingMode() === 'exam' ? 'exam' : 'coach',
          result,
          assisted: verdict.assisted,
          aiShare: verdict.aiShare,
        };
        void recordAttempt(journalRow).then((stored) => {
          if (!stored) return;
          notifyJournal(owner, prompt.id);
          if (isMounted.current && stored.attemptNumber !== journalRow.attemptNumber) {
            setResultAttempts((visible) =>
              visible?.current.id === stored.id ? { ...visible, current: stored } : visible
            );
          }
        });

        // Surface the mark without waiting for storage. Only if the user is still on
        // the question that was marked — a late response must not open the
        // feedback modal over a different question.
        if (activePromptIdRef.current === prompt.id) {
          setEvaluationResult(result);
          setEvaluatedAnswer(answer);
          setResultAttempts({
            promptId: prompt.id,
            current: journalRow,
            previous: prior[prior.length - 1] ?? null,
          });
          // The retry has been marked: the brief has done its job.
          if (retryOf) setTryAgain(null);
          // Lead with the comparison when marking produced a rewrite: "here are
          // the words that would have earned the next mark" lands before a page
          // of criteria, not after it. Guarded on the TEXT for the same reason
          // the library save is — a free-tier result carries a truthy but empty
          // rewrite, and opening an empty diff over the feedback would be a
          // blank screen between the student and their mark.
          //
          // And on the MARK. A student already on full marks has no next mark to
          // lift to, so their "rewrite" is their own answer back again, and a
          // "6 → 6" comparison in front of the feedback has nothing to show.
          // They go straight to the marks.
          const rewrite =
            typeof result.revisedAnswer === 'string'
              ? result.revisedAnswer
              : (result.revisedAnswer?.text ?? '');
          if (rewrite.trim() && result.overallMark < prompt.totalMarks) {
            setImprovementReviewLeadsToFeedback(true);
            setShowImprovementReview(true);
          }
        }

        // This hook has taken `user` and `onUpdateUser` since it was written
        // and never called either, so nothing in the running app ever moved a
        // single one of those numbers. Every real account showed a profile of
        // permanent zeros: no answers completed, Band 0.0, no words written,
        // Level 1 at 0%, and all eight achievements locked for good. Only the
        // demo cohort had figures, because the demo seed computes them
        // directly — which is exactly why it went unnoticed.
        //
        // Counted once per marked answer, here, where a mark has actually come
        // back. Not in `recordEvaluation` above: that spends the free tier's
        // daily allowance and fires before the provider answers, so a failed
        // marking would still have awarded the XP for one.
        if (user && onUpdateUser) {
          const stats = applyEvaluation(user.stats, {
            band: result.overallBand,
            wordCount: attempt.wordCount,
            mark: result.overallMark,
            totalMarks: prompt.totalMarks,
          });
          const updated: User = { ...user, stats };
          onUpdateUser(updated);
          // A level or an achievement this answer has just earned is celebrated
          // where the student is looking, rather than found later on the profile.
          announceMilestones(milestonesEarned(user.stats, stats));
          // Persist through the same path the profile's own Save uses; it is
          // best-effort and swallows its own failures in mock mode.
          void authService.updateUser(updated);
        }
      } catch (error) {
        const elapsed = Math.round((Date.now() - evalStart) / 1000);
        console.error(`[Evaluation] Failed after ${elapsed}s:`, error);
        const message = handleApiError(error);
        if (activePromptIdRef.current === prompt.id) setEvaluationError(message);
      } finally {
        evaluationInFlight.current = undefined;
        setEvaluatingPromptId(undefined);
      }
    },
    [
      handleApiError,
      updateCourses,
      statePath,
      showToast,
      buildSyllabusContext,
      user,
      onUpdateUser,
      track,
      persistMarkedLibrary,
      journalOwner,
      tryAgain,
    ]
  );

  const resetEvaluation = useCallback(() => {
    setEvaluationResult(null);
    setResultAttempts(null);
    setEvaluatedAnswer('');
    setEvaluationError(null);
    setImprovement(null);
    setShowImprovementReview(false);
    setImprovementReviewLeadsToFeedback(false);
    setIsImproving(false);
  }, []);

  useEffect(() => {
    resetEvaluation();
  }, [currentPrompt?.id, resetEvaluation]);

  const improveAnswer = useCallback(
    async (originalAnswer: string, prompt: Prompt, evaluation: EvaluationResult) => {
      setIsImproving(true);
      setImproveAnswerError(null);
      setImprovement(null);
      setShowImprovementReview(false);
      // "Improve my answer" is pressed FROM the feedback summary, so this
      // review is a detour off it, not the gateway to it.
      setImprovementReviewLeadsToFeedback(false);

      try {
        // The service owns the target (getNextLevelTarget): the first mark of
        // the next band on this question. Recomputing it here is how the saved
        // exemplar's mark used to disagree with what the model was briefed to
        // write. The helper is also where the two edges live — a question whose
        // ceiling band the student already occupies, and a target that must
        // never land at or below the mark they already earned.
        const improved = await gemini.improveAnswer(
          originalAnswer,
          promptAsAnswered(prompt),
          evaluation
        );
        const { text, mark: targetMark, band: targetBand, keyChanges } = improved;

        // The improved answer goes into the question's sample answers, labelled as
        // an AI rewrite of the student's own response.
        const savedAt = Date.now();
        let applied = false;
        const addImproved = (draft: Course[]) => {
          findAndUpdateItem(draft, statePath, (p: Draft<Prompt>) => {
            applied = true;
            if (!p.sampleAnswers) p.sampleAnswers = [];

            const aiSample: SampleAnswer = {
              id: generateId('sa'),
              answer: text,
              mark: targetMark,
              band: targetBand,
              source: 'AI',
              derivedFromStudent: true,
              authorship: 'ai-human',
              savedAt,
              feedback: rewriteSampleNote({
                mark: targetMark,
                band: targetBand,
                totalMarks: prompt.totalMarks,
                originalMark: evaluation.overallMark,
                keyChanges,
              }),
            };

            p.sampleAnswers = addAndPruneSampleAnswers(p.sampleAnswers, aiSample);
          });
        };
        // Written now on this device, as marking writes its samples, rather than a
        // second later by the auto-save: a student who closes the tab straight
        // after the review opens still has the improved answer next time.
        // If the library could not take it yet, the ordinary update still does.
        if (persistMarkedLibrary && !user?.accountId) {
          void persistMarkedLibrary(addImproved).then(() => {
            if (!applied) updateCourses(addImproved);
          });
        } else updateCourses(addImproved);
        if (user?.role === 'user') {
          void shareImprovedWork(prompt.id, { text, mark: targetMark, band: targetBand });
        }

        // As with evaluate: the exemplar is saved to the library either way,
        // but a late result must not surface on a different question.
        if (activePromptIdRef.current === prompt.id) {
          setImprovement({
            text,
            mark: targetMark,
            band: targetBand,
            originalAnswer,
            originalMark: evaluation.overallMark,
            keyChanges,
          });
          setShowImprovementReview(true);
          // The feedback modal renders the exemplar from `evaluationResult`, so
          // a regenerated upgrade has to land there or the button spins, saves a
          // sample and visibly changes nothing.
          setEvaluationResult((prev) =>
            prev
              ? {
                  ...prev,
                  revisedAnswer: { text, mark: targetMark, band: targetBand, keyChanges },
                }
              : prev
          );
          // No toast: the review opens on this same render, its footer already says
          // both versions are saved, and a toast over it covered its header on a phone.
        }
        return text;
      } catch (error) {
        const message = handleApiError(error);
        if (activePromptIdRef.current === prompt.id) setImproveAnswerError(message);
        return null;
      } finally {
        setIsImproving(false);
      }
    },
    [showToast, handleApiError, updateCourses, statePath, persistMarkedLibrary, user?.accountId]
  );

  /**
   * Re-mark saved exemplars against the rubric.
   *
   * `sampleIds` narrows it to a chosen few. Recalibration is metered marking —
   * one evaluation per sample — so re-marking eight exemplars to fix the one
   * that looks wrong spends seven units for nothing.
   */
  const recalibrateSamples = useCallback(
    async (
      prompt: Prompt,
      sampleIds?: string[],
      onProgress?: (done: number, total: number) => void
    ) => {
      const all = prompt.sampleAnswers || [];
      const samples = sampleIds ? all.filter((s) => sampleIds.includes(s.id)) : all;
      if (samples.length === 0) return;

      showToast(
        `Recalibrating ${samples.length} sample answer${samples.length === 1 ? '' : 's'}…`,
        'info'
      );

      // Create a "Clean" prompt context with no existing samples.
      // This forces the AI to grade purely against the rubric, preventing circular validation
      // where it might otherwise use a bad sample as a benchmark for itself.
      const calibrationPrompt = { ...prompt, sampleAnswers: [] };

      let updatedCount = 0;
      const failedIds: string[] = [];
      const updates: SampleAnswer[] = [];

      // Process sequentially to avoid API limits on batch ops
      for (const sample of samples) {
        try {
          // We reuse evaluateAnswer as it provides robust marking logic including thinking blocks
          // Recalibration is marking, so it carries the course like any marking does.
          const result = await gemini.evaluateAnswer(
            sample.answer,
            calibrationPrompt,
            undefined,
            undefined,
            {
              courseId: statePath.courseId,
            }
          );
          // Recalibration is marking, and the server meters it as such
          // (consume_evaluation, schema §14) — one unit per sample. Mirror it
          // so the remaining count doesn't overstate what is left.
          recordEvaluation();

          updates.push({
            ...sample,
            mark: result.overallMark,
            band: result.overallBand,
            feedback: result.overallFeedback,
            quickTip: result.quickTip,
          });
          updatedCount++;
        } catch (e) {
          console.error(`Failed to recalibrate sample ${sample.id}`, e);
          failedIds.push(sample.id);
        } finally {
          // Report after every sample — succeeded or failed — so the modal's
          // progress bar advances one step per metered call, not just on wins.
          onProgress?.(updatedCount + failedIds.length, samples.length);
        }
      }

      if (updatedCount > 0) {
        // Merge by id rather than replacing the array wholesale. The old
        // assignment dropped any exemplar added while the batch was running,
        // and with a narrowed selection it would have deleted every sample the
        // teacher did NOT choose.
        const byId = new Map(updates.map((u) => [u.id, u]));
        updateCourses((draft) => {
          findAndUpdateItem(draft, statePath, (p: Draft<Prompt>) => {
            p.sampleAnswers = (p.sampleAnswers || []).map((s) => {
              const marked = byId.get(s.id);
              // An answer rewritten while the batch ran keeps its new text, and its own
              // mark: the one that came back belongs to the old words.
              if (!marked || marked.answer !== s.answer) return s;
              const { mark, band, feedback, quickTip } = marked;
              return { ...s, mark, band, feedback, quickTip };
            });
          });
        });
        if (failedIds.length > 0) {
          // A partial run used to save silently and report only the wins, so a
          // teacher never learned which exemplars still carried their old mark.
          showToast(
            `Recalibrated ${updatedCount} sample${updatedCount === 1 ? '' : 's'}, ${failedIds.length} failed — check your connection and retry those.`,
            'warning'
          );
        } else {
          showToast(`Recalibration complete. Updated ${updatedCount} answers.`, 'success');
        }
      } else {
        showToast('Failed to recalibrate samples. Check API connection.', 'error');
      }
    },
    [updateCourses, statePath, showToast]
  );

  useEffect(() => {
    setEnrichError(null);
  }, [currentPrompt?.id]);

  // Fills in what a question is missing, once, when it is opened. The result belongs to the
  // question it was asked for, so nothing that happens on the screen in the meantime discards it:
  // the draft autosaving (which hands this effect a new course object a second after typing stops)
  // or the student opening another question. It used to be thrown away by both, after the call had
  // been paid for, and the question was not asked about again that session.
  useEffect(() => {
    const promptId = currentPrompt?.id;
    // The "filling in" notice speaks for the question on screen, not for one left behind.
    setIsEnriching(promptId !== undefined && enrichingRef.current.has(promptId));
    if (
      !currentPrompt ||
      !currentCourse ||
      !promptId ||
      aiRequiresSignIn ||
      currentPrompt.isPastHSC
    ) {
      return;
    }

    if (enrichmentAttempted.current.has(promptId)) return;
    if (enrichingRef.current.has(promptId)) return;

    // The outcomes of the year this question is in — auto-linking a Year 11
    // question to an HSC outcome is worse than not linking it at all, and the
    // enrichment writes `linkedOutcomes` without anyone reviewing it.
    const linkableOutcomes = outcomesForYear(
      currentCourse,
      yearOfTopic(findSelectionContext(currentCourse, statePath).topic)
    );
    const hasOutcomesToLink = linkableOutcomes.length > 0;
    const needsEnrichment =
      !currentPrompt.keywords?.length ||
      !currentPrompt.scenario ||
      (hasOutcomesToLink && !currentPrompt.linkedOutcomes?.length);

    if (!needsEnrichment) {
      enrichmentAttempted.current.add(promptId);
      return;
    }

    const enrich = async () => {
      enrichingRef.current.add(promptId);
      setIsEnriching(true);
      setEnrichError(null);

      try {
        const result = await gemini.enrichPromptDetails(currentPrompt, {
          name: currentCourse.name,
          outcomes: linkableOutcomes,
          syllabus: buildSyllabusContext(),
        });

        if (result && isMounted.current) {
          updateCourses((draft) => {
            findAndUpdateItem(draft, statePath, (p: Draft<Prompt>) => {
              if (p.id === promptId && !p.isPastHSC) {
                if (result.scenario && !p.scenario) p.scenario = result.scenario;
                if (result.keywords && (!p.keywords || p.keywords.length === 0))
                  p.keywords = result.keywords;
                if (result.linkedOutcomes && (!p.linkedOutcomes || p.linkedOutcomes.length === 0))
                  p.linkedOutcomes = result.linkedOutcomes;
              }
            });
          });
        }
      } catch (error) {
        const message = handleApiError(error);
        if (isMounted.current && activePromptIdRef.current === promptId) {
          setEnrichError(message);
        }
      } finally {
        enrichingRef.current.delete(promptId);
        enrichmentAttempted.current.add(promptId);

        if (isMounted.current && activePromptIdRef.current === promptId) setIsEnriching(false);
      }
    };
    enrich();
  }, [
    currentPrompt?.id,
    currentPrompt?.isPastHSC,
    currentCourse?.id,
    aiRequiresSignIn,
    updateCourses,
    handleApiError,
    statePath,
    buildSyllabusContext,
  ]);

  const handleGenerateScenario = useCallback(async () => {
    if (!currentPrompt || currentPrompt.isPastHSC) return;
    setIsGeneratingScenario(true);
    setGenerateScenarioError(null);
    try {
      const scenario = await gemini.generateScenarioForPrompt(currentPrompt);
      if (scenario) {
        updateCourses((draft) =>
          findAndUpdateItem(draft, statePath, (p: Draft<Prompt>) => {
            if (!p.isPastHSC) p.scenario = scenario;
          })
        );
        showToast('New scenario generated.', 'success');
      }
    } catch (error) {
      const message = handleApiError(error);
      setGenerateScenarioError(message);
    } finally {
      setIsGeneratingScenario(false);
    }
  }, [currentPrompt, statePath, updateCourses, showToast, handleApiError]);

  const handleRegenerateKeywords = useCallback(async () => {
    // Syllabus terms feed the marker's must-use list, so regenerating them would
    // change how an official past-paper response is marked.
    if (!currentPrompt || currentPrompt.isPastHSC) return;
    setIsRegeneratingKeywords(true);
    setRegenerateKeywordsError(null);
    try {
      // The question's OWN verb, not the typical verb for its mark value —
      // an off-scheme pairing (e.g. an 8-mark DESCRIBE) must get keywords
      // pitched at its actual cognitive demand.
      const commandTermInfo = getPromptTermInfo(currentPrompt);
      const keywords = await gemini.generateKeywordsForPrompt(
        currentPrompt,
        commandTermInfo,
        buildSyllabusContext()
      );
      if (keywords) {
        updateCourses((draft) =>
          findAndUpdateItem(draft, statePath, (p: Draft<Prompt>) => {
            if (!p.isPastHSC) p.keywords = keywords;
          })
        );
        showToast('Keywords have been regenerated.', 'success');
      }
    } catch (error) {
      const message = handleApiError(error);
      setRegenerateKeywordsError(message);
    } finally {
      setIsRegeneratingKeywords(false);
    }
  }, [currentPrompt, statePath, updateCourses, showToast, handleApiError, buildSyllabusContext]);

  const handleSuggestKeywords = useCallback(async () => {
    if (!currentPrompt || currentPrompt.isPastHSC) return;
    setIsSuggestingKeywords(true);
    setSuggestKeywordsError(null);
    try {
      // Same rule as handleRegenerateKeywords: key off the question's own verb.
      const commandTermInfo = getPromptTermInfo(currentPrompt);
      const generated = await gemini.generateKeywordsForPrompt(
        currentPrompt,
        commandTermInfo,
        buildSyllabusContext()
      );
      if (generated) {
        updateCourses((draft) =>
          findAndUpdateItem(draft, statePath, (p: Draft<Prompt>) => {
            if (p.isPastHSC) return;
            const updatedKeywords = [...new Set([...(p.keywords || []), ...generated])];
            p.keywords = updatedKeywords;
          })
        );
        showToast('Suggested keywords added.', 'success');
      }
    } catch (error) {
      const message = handleApiError(error);
      setSuggestKeywordsError(message);
    } finally {
      setIsSuggestingKeywords(false);
    }
  }, [currentPrompt, statePath, updateCourses, showToast, handleApiError, buildSyllabusContext]);

  const generateDotPointsForSubTopic = useCallback(
    async (courseName: string, topicName: string, subTopicName: string) => {
      try {
        const result = await gemini.generateDotPointsForSubTopic(
          courseName,
          topicName,
          subTopicName
        );
        if (result) {
          showToast(`${result.length} dot points generated.`, 'success');
        }
        return result;
      } catch (error) {
        const message = handleApiError(error);
        // This runs after the sub-topic dialog has closed, so a failure had no
        // screen to appear on and the sub-topic was simply left empty. The
        // errors handleApiError already announces (key, quota, plan) are not
        // repeated; anything else is said here.
        const announced =
          error instanceof gemini.ApiKeyError ||
          error instanceof gemini.QuotaExceededError ||
          error instanceof gemini.EvaluationLimitError ||
          error instanceof gemini.FeatureLockedError ||
          error instanceof gemini.CourseLockedError;
        if (!announced) {
          showToast(
            `The sub-topic was added, but no dot points were generated: ${message}`,
            'error'
          );
        }
        return null;
      }
    },
    [showToast, handleApiError]
  );

  const handleStartFullSyllabusImport = useCallback(
    async (
      courseName: string,
      structure: PreviewNode[],
      outcomes: CourseOutcome[],
      targetCourseId?: string,
      targetTopicId?: string,
      /**
       * Which year the pasted syllabus belongs to. Year 12 is written as
       * absence, the same as everywhere else — see utils/syllabusYear.
       */
      year?: SyllabusYear
    ) => {
      const taskId = generateId('task');

      // Build fresh topics from the (already-normalised) preview structure. A node
      // that names its own year keeps it: a NESA page can hold a Year 11 focus area
      // in a Year 12 import, and filing that under the import's year would put it
      // where the student never meets it. The import's year is only the default.
      const builtTopics: Topic[] = structure.map((topicNode) => {
        const topicYear = topicNode.year ?? year;
        return {
          id: generateId('topic'),
          name: topicNode.name,
          ...(topicYear && topicYear !== 'year12' ? { year: topicYear } : {}),
          subTopics: (topicNode.subTopics || []).map((stNode) => ({
            id: generateId('subTopic'),
            name: stNode.name,
            dotPoints: (stNode.dotPoints || []).map((dpText) => ({
              id: generateId('dp'),
              description: dpText,
              prompts: [],
            })),
          })),
        };
      });

      /**
       * The outcomes from the same paste belong to the same year.
       *
       * A NESA syllabus document carries its outcomes and its modules together.
       * Tagging only the topics would file a Year 11 paste's structure in
       * Year 11 and its outcomes in Year 12 — where they would then be the ones
       * offered to every HSC question in the course.
       */
      const builtOutcomes: CourseOutcome[] = outcomes.flatMap((o) =>
        // Per outcome, because the parser reads the year off the page's own
        // headings and a NESA document often carries both; the year the paste
        // is going to is the fallback, not the override. Passed through
        // `tagOutcomesForYear` rather than spread by hand so Year 12 comes out
        // as the ABSENCE of a year — the parser can say 'year12' explicitly,
        // and storing that would give one fact two spellings.
        tagOutcomesForYear([o], o.year ?? year ?? DEFAULT_SYLLABUS_YEAR)
      );

      const stats = {
        topics: builtTopics.length,
        subTopics: builtTopics.reduce((a, t) => a + t.subTopics.length, 0),
        dotPoints: builtTopics.reduce(
          (a, t) => a + t.subTopics.reduce((b, st) => b + st.dotPoints.length, 0),
          0
        ),
      };

      let resolvedCourseId = '';
      /**
       * How many syllabus points the finished course has no question for.
       *
       * Counted HERE, inside the updater, because this is the only place the
       * merged course exists synchronously. The caller cannot work it out: it
       * awaits this function, so the `courses` it can see is the list from
       * before the import ran — and a newly created course is not in that list
       * at all, which made the count zero in exactly the case it matters.
       */
      let emptyDotPoints = 0;
      let resolvedCourseName = courseName;
      let merged = false;
      let targetTopicName = '';

      updateCourses((draft) => {
        const existing = targetCourseId ? draft.find((c) => c.id === targetCourseId) : undefined;
        if (existing) {
          const idx = draft.findIndex((c) => c.id === existing.id);
          resolvedCourseId = existing.id;
          resolvedCourseName = existing.name;
          merged = true;

          const targetTopic = targetTopicId
            ? existing.topics.find((t) => t.id === targetTopicId)
            : undefined;

          if (targetTopic) {
            // Funnel everything into one existing topic: flatten all parsed
            // sub-topics into it and merge (matching sub-topic names combine).
            targetTopicName = targetTopic.name;
            const importedTopic: Topic = {
              id: targetTopic.id,
              name: targetTopic.name,
              subTopics: builtTopics.flatMap((t) => t.subTopics),
            };
            const mergedTopic = mergeTopicContents(targetTopic, importedTopic);
            const tIdx = existing.topics.findIndex((t) => t.id === targetTopic.id);
            draft[idx].topics[tIdx] = mergedTopic;

            // Merge any new outcomes by code AND year — an outcome is only a
            // duplicate of one in the same year, the same rule the course-level
            // import merge follows.
            const seen = new Set(draft[idx].outcomes.map((o) => `${yearOfOutcome(o)}:${o.code}`));
            builtOutcomes.forEach((o) => {
              if (!seen.has(`${yearOfOutcome(o)}:${o.code}`)) draft[idx].outcomes.push(o);
            });
          } else {
            // Merge into the course: topics with a matching name have their
            // sub-topics/dot points merged; new topics are appended; outcomes
            // are merged by code (see mergeCourseContents).
            const importedCourse: Course = {
              id: existing.id,
              name: existing.name,
              topics: builtTopics,
              outcomes: builtOutcomes,
            };
            draft[idx] = mergeCourseContents(existing, importedCourse);
          }
        } else {
          const newCourse: Course = {
            id: generateId('course'),
            name: courseName,
            topics: builtTopics,
            outcomes: builtOutcomes,
          };
          draft.push(newCourse);
          resolvedCourseId = newCourse.id;
        }

        const resolved = draft.find((c) => c.id === resolvedCourseId);
        emptyDotPoints = (resolved?.topics ?? []).reduce(
          (total, topic) =>
            total +
            (topic.subTopics ?? []).reduce(
              (perTopic, subTopic) =>
                perTopic +
                (subTopic.dotPoints ?? []).filter((dp) => (dp.prompts ?? []).length === 0).length,
              0
            ),
          0
        );
      });

      if (isMounted.current) {
        setActiveBackgroundTask({
          id: taskId,
          name: merged ? `Updating ${resolvedCourseName}` : `Importing ${resolvedCourseName}`,
          status: 'completed',
          progress: 100,
          message: merged ? 'Merged successfully!' : 'Imported successfully!',
          courseId: resolvedCourseId,
        });

        if (targetTopicName) {
          showToast(
            `Added ${stats.subTopics} sub-topics and ${stats.dotPoints} dot points to ` +
              `"${targetTopicName}".`,
            'success'
          );
        } else {
          showToast(
            `${merged ? 'Merged into' : 'Imported'} "${resolvedCourseName}": ` +
              `${stats.topics} topics, ${stats.subTopics} sub-topics, ${stats.dotPoints} dot points.`,
            'success'
          );
        }

        if (cleanupTimeoutRef.current) clearTimeout(cleanupTimeoutRef.current);
        cleanupTimeoutRef.current = window.setTimeout(() => {
          if (isMounted.current) {
            setActiveBackgroundTask(null);
          }
        }, BG_TASK_CLEANUP_DELAY);
      }
      return { courseId: resolvedCourseId, emptyDotPoints };
    },
    [updateCourses, showToast]
  );

  const handleFeedbackSubmit = useCallback(
    (feedback: UserFeedback) => {
      setEvaluationResult((prev) => {
        if (!prev) return null;
        return { ...prev, userFeedback: feedback };
      });
      // Mirror the rating onto the persisted response (Supabase mode only;
      // best-effort). No-ops if the response was never stored.
      if (currentPrompt) void saveResponseFeedback(currentPrompt.id, feedback);
      showToast('Thank you for your feedback!', 'success');
    },
    [showToast, currentPrompt]
  );

  return {
    resultSave,
    attemptHistory,
    resultAttempts,
    tryAgain,
    startTryAgain,
    endTryAgain,
    evaluationResult,
    evaluatedAnswer,
    setEvaluationResult,
    isEvaluating,
    evaluationError,
    isEnriching,
    enrichError,
    setEnrichError,
    isImproving,
    improveAnswerError,
    improvement,
    setImprovement,
    showImprovementReview,
    setShowImprovementReview,
    improvementReviewLeadsToFeedback,
    isGeneratingScenario,
    generateScenarioError,
    isRegeneratingKeywords,
    regenerateKeywordsError,
    isSuggestingKeywords,
    suggestKeywordsError,
    activeBackgroundTask,
    evaluate,
    resetEvaluation,
    improveAnswer,
    handleGenerateScenario,
    handleRegenerateKeywords,
    handleSuggestKeywords,
    suggestOutcomesForPrompt: gemini.suggestOutcomesForPrompt,
    generateDotPointsForSubTopic,
    handleStartFullSyllabusImport,
    handleFeedbackSubmit,
    recalibrateSamples,
  };
};
