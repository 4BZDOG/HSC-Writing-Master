import React, { useEffect, useRef, useState } from 'react';
import { Lock, Share2, Users } from 'lucide-react';
import type { SampleAnswer } from '../types';
import {
  shareImprovedWork,
  shareOwnResponse,
  type PromptSharing,
  type ShareResult,
} from '../services/studentSharingService';
import { shareKindOf, type OwnShareStatus } from '../utils/ownAnswerSharing';
import { SAMPLE_ACTION, SAMPLE_SHARE } from '../utils/sampleAnswerChrome';
import { StudentSharingQuestion } from './StudentSharingQuestion';
import BandSpinner from './BandSpinner';

/**
 * What each status says. "Private" is about other students: a teacher can already see
 * the work of the students in their class, so it never says that nobody can see it.
 */
const STATUS_TEXT: Record<Exclude<OwnShareStatus, 'can-share'>, string> = {
  shared:
    'Shared. Signed-in people using Band 6 can read a copy with your name taken out. Turning sharing off in your profile deletes it.',
  checking: 'Waiting for a check. Other students can’t read it yet.',
  declined: 'Private. A reviewer checked the copy and didn’t add it to the library.',
  older:
    'Private. Other students can’t see this answer. Only your latest answer to a question can be shared.',
  'ai-wording':
    'Private. Other students can’t see this answer. It has AI wording in it, so it can’t be shared as your own writing.',
  private: 'Private. Other students can’t see this answer.',
};

/** Why a share did not go through, in words that say what to do next. */
const refusalText = (reason: string | undefined): string => {
  switch (reason) {
    case 'rate-limited':
      return 'You’ve shared a lot in the last few minutes. Try this one again in about 10 minutes.';
    case 'before-notice':
      return 'You marked this answer before you agreed to the sharing notice. Mark it again to share it.';
    case 'notice':
      return 'Accept the current terms first. The app shows them when you next sign in.';
    case 'not-marked':
      return 'This answer is still saving to your account. Try again in a moment.';
    case 'under-15':
      return 'Sharing is for students aged 15 and over.';
    default:
      return 'That didn’t go through. Try again in a moment.';
  }
};

interface OwnAnswerSharingProps {
  promptId: string;
  sample: SampleAnswer;
  status: OwnShareStatus;
  sharing: PromptSharing;
  /** Reads the sharing state again, and gives back what it found. */
  onRefresh: () => Promise<PromptSharing | null>;
}

/**
 * The line under a student's own sample answer that says whether anyone else can read
 * it, with a way to share it when they are ready. A student who has not turned sharing on
 * is shown the same notice and age question as everywhere else first: a yes there is
 * what allows the share, and the server checks it again.
 */
const OwnAnswerSharing: React.FC<OwnAnswerSharingProps> = ({
  promptId,
  sample,
  status,
  sharing,
  onRefresh,
}) => {
  const [step, setStep] = useState<'idle' | 'asking' | 'sharing'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const share = async () => {
    setStep('sharing');
    setMessage(null);
    const result: ShareResult =
      shareKindOf(sample) === 'improved'
        ? await shareImprovedWork(promptId, {
            text: sample.answer,
            mark: sample.mark,
            band: sample.band,
          })
        : await shareOwnResponse(promptId);
    await onRefresh();
    if (!live.current) return;
    setMessage(
      result.shared
        ? result.status === 'approved'
          ? 'Thanks for sharing. Other students can learn from this now.'
          : 'Thanks for sharing. It will appear once it has been checked.'
        : refusalText(result.reason)
    );
    setStep('idle');
  };

  const handleAnswered = async () => {
    const now = await onRefresh();
    if (!live.current) return;
    if (now?.on) await share();
    else setStep('idle');
  };

  if (step === 'asking') {
    return (
      <StudentSharingQuestion
        onAnswered={() => void handleAnswered()}
        onNotNow={() => setStep('idle')}
      />
    );
  }

  const canShare = status === 'can-share';
  const Icon = status === 'shared' ? Users : Lock;
  return (
    <div role="group" aria-label="Sharing this answer" className={SAMPLE_SHARE}>
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-2">
        <Icon className="mt-0.5 w-4 h-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p>
            {!canShare
              ? STATUS_TEXT[status]
              : // With sharing on, a share may be on its way already, so this does not promise "private".
                sharing.on
                ? 'Not shared yet. Share it whenever you’re ready.'
                : 'Private. Other students can’t see this answer. If you’d like, share it so they can learn from it.'}
          </p>
          <p role="status" className="font-semibold empty:hidden">
            {message}
          </p>
        </div>
      </div>
      {canShare && (
        <button
          type="button"
          disabled={step === 'sharing'}
          aria-busy={step === 'sharing' || undefined}
          onClick={() => (sharing.on ? void share() : setStep('asking'))}
          className={SAMPLE_ACTION}
        >
          {step === 'sharing' ? (
            <BandSpinner size="sm" />
          ) : (
            <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {step === 'sharing' ? 'Checking and sharing…' : 'Share this answer'}
        </button>
      )}
    </div>
  );
};

export default OwnAnswerSharing;
