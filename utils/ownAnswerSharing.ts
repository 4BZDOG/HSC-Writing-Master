import type { SampleAnswer } from '../types';
import type { PromptSharing } from '../services/studentSharingService';
import { isOwnSample, originOf } from './sampleAuthorship';

/**
 * Where one of the student's own sample answers stands with sharing.
 *
 * A student's marked answers, and the AI's improved versions of them, sit among the
 * question's sample answers on their own device whether or not they are shared. The
 * server keeps one shared copy per question and kind, always of the latest marked
 * answer (api/_lib/shareStudentWork.ts), so an older attempt can be read here but not
 * shared.
 */
export type OwnShareStatus =
  /** Other students can read a copy. */
  | 'shared'
  /** A copy is waiting for a reviewer. */
  | 'checking'
  /** A reviewer decided against showing the copy. */
  | 'declined'
  /** Not shared, and the student can share it. */
  | 'can-share'
  /** Not shared: a newer answer to this question is the one that can be. */
  | 'older'
  /** Not shared: AI wording in it means it cannot go out as the student's writing. */
  | 'ai-wording'
  /** Not shared, and sharing is not open to this student. */
  | 'private';

/** The saved times come from the device, so they are allowed to run a little ahead. */
const CLOCK_SLACK_MS = 2 * 60 * 1000;

const sameText = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.trim() === b.trim();

/** Which of the two shareable kinds a sample is, or null when it is not the student's own. */
export const shareKindOf = (sample: SampleAnswer): 'response' | 'improved' | null => {
  if (!isOwnSample(sample)) return null;
  if (sample.source === 'USER') return 'response';
  return sample.source === 'AI' && sample.derivedFromStudent ? 'improved' : null;
};

/** Null when the sample is not the student's own, or nothing is known about sharing. */
export const ownShareStatus = (
  sample: SampleAnswer,
  samples: readonly SampleAnswer[],
  sharing: PromptSharing | null
): OwnShareStatus | null => {
  const kind = shareKindOf(sample);
  if (!kind || !sharing?.student) return null;

  const isLatest =
    kind === 'response'
      ? sameText(sample.answer, sharing.latestDraft)
      : samples.every(
          (other) => shareKindOf(other) !== 'improved' || other.savedAt! <= sample.savedAt!
        );

  const copy = sharing.copies.find((c) => c.kind === kind);
  // The copy has had personal details taken out, so its text can differ from this one.
  // Then the times decide: a copy made since the latest answer was marked is of it.
  const markedAt =
    kind === 'response'
      ? Date.parse(sharing.latestMarkedAt ?? '')
      : sample.savedAt! - CLOCK_SLACK_MS;
  const copyIsThis =
    !!copy &&
    (sameText(copy.answer, sample.answer) || (isLatest && Date.parse(copy.sharedAt) >= markedAt));
  if (copyIsThis) {
    if (copy.status === 'approved') return 'shared';
    return copy.status === 'rejected' ? 'declined' : 'checking';
  }

  if (sharing.under15) return 'private';
  if (kind === 'response' && originOf(sample) !== 'human') return 'ai-wording';
  // An improved version goes out only beside a marked answer the server has.
  return isLatest && sharing.latestDraft ? 'can-share' : 'older';
};
