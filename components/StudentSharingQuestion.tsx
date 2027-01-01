import React, { useEffect, useId, useRef, useState } from 'react';
import { answerSharingQuestion, fetchSharingState } from '../services/studentSharingService';

/** Remembered for this browser session only: "Not now" is not asked again until a new session. */
export const SHARING_ASK_DISMISSED_KEY = 'hsc.studentSharingAskDismissed';

type Step = 'share' | 'age' | 'under15';

interface QuestionProps {
  /** Called once the answer is saved as a yes, or the student has read the under-15 note. */
  onAnswered: () => void;
  /** Called when the student chooses "Not now". Nothing is saved for it. */
  onNotNow: () => void;
}

const buttonClass =
  'flex-1 min-h-11 px-4 py-2 rounded-lg border border-slate-500/40 dark:border-white/20 text-sm font-semibold text-primary hover:bg-slate-500/10 disabled:opacity-60 touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))]';

/**
 * The sharing question (schema §40). Two steps: "Share my answers" or "Not
 * now", with equal weight; then, for a yes, the student's age (15 or over, or
 * under 15). The student says their own age. Under 15 is not shared.
 */
export const StudentSharingQuestion: React.FC<QuestionProps> = ({ onAnswered, onNotNow }) => {
  const titleId = useId();
  const [step, setStep] = useState<Step>('share');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async (answer: { share: boolean; under15: boolean }) => {
    setSaving(true);
    setFailed(false);
    const saved = await answerSharingQuestion(answer);
    setSaving(false);
    if (!saved) {
      setFailed(true);
      return;
    }
    if (answer.under15) setStep('under15');
    else onAnswered();
  };

  return (
    <section
      aria-labelledby={titleId}
      className="rounded-xl border border-slate-500/30 dark:border-white/15 bg-[rgb(var(--color-bg-surface))] p-4 shadow-lg"
    >
      {step === 'share' && (
        <>
          <h2 id={titleId} className="t-label text-primary">
            Learn from each other's writing
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-secondary">
            In class, you often improve by comparing your work with other students' answers and the
            marking criteria. Here you can do that in your own time and at your own pace.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-secondary">
            You can help by sharing your marked answers and their AI-improved versions. Signed-in
            people using Band 6 can read them. Sharing is for students aged 15 and over. We take out
            your account name, email address, phone numbers, links, street addresses and social
            media handles, and check for other personal details. We can miss some. If you say yes,
            each answer you mark after that is shared automatically, so read it over before you mark
            it.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-secondary">
            We may also use patterns in shared answers, such as common mistakes, to write new sample
            answers.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-secondary">
            It's up to you, and nothing else changes if you say no. You can turn sharing off in your
            profile at any time, and we then delete your copies.
          </p>
          <div className="mt-4 flex gap-3">
            <button type="button" className={buttonClass} onClick={() => setStep('age')}>
              Share my answers
            </button>
            <button type="button" className={buttonClass} onClick={onNotNow}>
              Not now
            </button>
          </div>
        </>
      )}
      {step === 'age' && (
        <>
          <h2 id={titleId} className="t-label text-primary">
            Are you 15 or older?
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-secondary">
            Sharing is for students aged 15 and over. We only record whether you are 15 or older.
          </p>
          <div className="mt-4 flex gap-3">
            <button
              type="button"
              className={buttonClass}
              disabled={saving}
              onClick={() => void save({ share: true, under15: false })}
            >
              Yes, I'm 15 or older
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={saving}
              onClick={() => void save({ share: false, under15: true })}
            >
              No, I'm under 15
            </button>
          </div>
        </>
      )}
      {step === 'under15' && (
        <>
          <h2 id={titleId} className="t-label text-primary">
            Sharing is for students aged 15 and over
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-secondary">
            Your answers are not shared. You can still use everything else in the app.
          </p>
          <div className="mt-4">
            <button type="button" className={buttonClass} onClick={onAnswered}>
              Continue
            </button>
          </div>
        </>
      )}
      {failed && (
        <p role="alert" className="mt-3 text-xs text-red-700 dark:text-red-400">
          That was not saved. Try again in a moment.
        </p>
      )}
    </section>
  );
};

/**
 * Asks the question once, after a marked answer closes. `hasResult` is true while
 * the marked result is open. The answer is read again each time, so a yes given
 * in the profile, or a question answered a moment ago, is not asked again. "Not
 * now" holds for the rest of this browser session.
 */
export const StudentSharingAfterMarking: React.FC<{ hasResult: boolean }> = ({ hasResult }) => {
  const [due, setDue] = useState(false);
  const wasMarked = useRef(false);

  useEffect(() => {
    if (hasResult) {
      wasMarked.current = true;
      return;
    }
    if (!wasMarked.current) return;
    wasMarked.current = false;
    if (window.sessionStorage.getItem(SHARING_ASK_DISMISSED_KEY) === '1') return;
    let live = true;
    void fetchSharingState().then((value) => {
      if (live && value?.student && value.askedAt === null) setDue(true);
    });
    return () => {
      live = false;
    };
  }, [hasResult]);

  if (!due) return null;

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[min(26rem,calc(100vw-2rem))]">
      <StudentSharingQuestion
        onAnswered={() => setDue(false)}
        onNotNow={() => {
          window.sessionStorage.setItem(SHARING_ASK_DISMISSED_KEY, '1');
          setDue(false);
        }}
      />
    </div>
  );
};
