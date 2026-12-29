import { describe, it, expect } from 'vitest';
import { AUTO_PUBLISH_SCORE, shouldAutoPublish } from '../../api/_lib/qualityScreen';

/**
 * Which screened items are published without a reviewer. This is the rule that
 * decides what every school sees, so each branch is pinned here. The endpoint
 * (api/screen-contribution.ts) is tested in screenContribution.test.ts.
 */

const clear = { score: 90, notes: 'Fine.', personalDetails: false, instructionLike: false };

describe('shouldAutoPublish', () => {
  it('publishes a clear question by a teacher, admin or student', () => {
    expect(shouldAutoPublish(clear, 'prompt', 'teacher')).toBe(true);
    expect(shouldAutoPublish(clear, 'prompt', 'admin')).toBe(true);
    expect(shouldAutoPublish(clear, 'prompt', 'user')).toBe(true);
  });

  it('publishes a sample answer only when a teacher or admin wrote it', () => {
    expect(shouldAutoPublish(clear, 'sample_answer', 'teacher')).toBe(true);
    expect(shouldAutoPublish(clear, 'sample_answer', 'admin')).toBe(true);
    // A student’s own writing waits for the consent step, however it scores.
    expect(shouldAutoPublish(clear, 'sample_answer', 'user')).toBe(false);
  });

  it('needs the score to reach the bar, and the bar itself counts', () => {
    expect(shouldAutoPublish({ ...clear, score: AUTO_PUBLISH_SCORE }, 'prompt', 'teacher')).toBe(
      true
    );
    expect(
      shouldAutoPublish({ ...clear, score: AUTO_PUBLISH_SCORE - 1 }, 'prompt', 'teacher')
    ).toBe(false);
  });

  it('never publishes flagged personal details, whatever the score', () => {
    expect(shouldAutoPublish({ ...clear, personalDetails: true }, 'prompt', 'admin')).toBe(false);
    expect(shouldAutoPublish({ ...clear, personalDetails: true }, 'sample_answer', 'teacher')).toBe(
      false
    );
  });

  it('never publishes text that is addressed to the checker, whatever the score', () => {
    expect(shouldAutoPublish({ ...clear, instructionLike: true }, 'prompt', 'admin')).toBe(false);
    expect(shouldAutoPublish({ ...clear, instructionLike: true }, 'sample_answer', 'teacher')).toBe(
      false
    );
  });

  it('fails closed when the author’s role is unknown', () => {
    expect(shouldAutoPublish(clear, 'prompt', null)).toBe(false);
    expect(shouldAutoPublish(clear, 'sample_answer', null)).toBe(false);
  });
});
