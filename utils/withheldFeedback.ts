/**
 * What stands in for the feedback detail a marking was sent without, because the plan it
 * was marked on did not include it. api/_lib/entitlements.ts puts it there and keeps its
 * own copy of the text, pinned to this one by tests/unit/entitlementConstants.test.ts.
 *
 * The result is saved with this text in it, so it is read in two situations: behind the
 * lock on a free account, and later, unlocked, by a student who has since upgraded or by
 * their teacher. The wording has to be true in both, so it does not say to upgrade; the
 * lock beside it does that when upgrading is the answer.
 */
export const WITHHELD_FEEDBACK = 'This detail was not included when this answer was marked.';
