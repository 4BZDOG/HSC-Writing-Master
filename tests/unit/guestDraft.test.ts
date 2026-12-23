import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GUEST_DRAFT_KEY,
  claimGuestDraft,
  clearGuestDraft,
  keepGuestDraft,
  waitingGuestDraft,
} from '../../utils/guestDraft';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const draft = { promptId: 'q1', text: 'Written as a guest.' };
const offered = { ...draft, at: NOW };

beforeEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe('guest draft carried across a sign-in', () => {
  it('waits for the sign-in, then is offered to the account that signs in', () => {
    keepGuestDraft(draft, NOW);
    expect(waitingGuestDraft(NOW + MINUTE)).toEqual(offered);
    expect(claimGuestDraft('student-a', NOW + MINUTE)).toEqual(offered);
    expect(waitingGuestDraft(NOW + MINUTE)).toBeNull();
  });

  it('is still offered to the same account after a reload, however long it takes', () => {
    keepGuestDraft(draft, NOW);
    claimGuestDraft('student-a', NOW);
    expect(claimGuestDraft('student-a', NOW + 120 * MINUTE)).toEqual(offered);
  });

  it('is never offered to a second account, which also removes it', () => {
    keepGuestDraft(draft, NOW);
    claimGuestDraft('student-a', NOW);
    expect(claimGuestDraft('student-b', NOW + MINUTE)).toBeNull();
    expect(window.sessionStorage.getItem(GUEST_DRAFT_KEY)).toBeNull();
  });

  it('goes stale when nobody signs in within half an hour', () => {
    keepGuestDraft(draft, NOW);
    expect(waitingGuestDraft(NOW + 31 * MINUTE)).toBeNull();
    expect(claimGuestDraft('student-a', NOW + 31 * MINUTE)).toBeNull();
    expect(window.sessionStorage.getItem(GUEST_DRAFT_KEY)).toBeNull();
  });

  it('is dropped when a guest session starts instead', () => {
    keepGuestDraft(draft, NOW);
    expect(claimGuestDraft(undefined, NOW)).toBeNull();
    expect(waitingGuestDraft(NOW)).toBeNull();
  });

  it('lives in the tab only, and is gone once cleared', () => {
    keepGuestDraft(draft, NOW);
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(draft.text);
    clearGuestDraft();
    expect(claimGuestDraft('student-a', NOW)).toBeNull();
  });

  it('keeps nothing for an empty response', () => {
    keepGuestDraft({ promptId: 'q1', text: '  \n ' }, NOW);
    expect(window.sessionStorage.getItem(GUEST_DRAFT_KEY)).toBeNull();
  });

  it.each([
    'not json',
    '[]',
    '{"promptId":"q1"}',
    '{"promptId":"q1","text":"x","at":"now"}',
    `{"promptId":"q1","text":"x","at":${NOW},"claimedBy":7}`,
  ])('ignores an entry it did not write: %s', (raw) => {
    window.sessionStorage.setItem(GUEST_DRAFT_KEY, raw);
    expect(waitingGuestDraft(NOW)).toBeNull();
    expect(claimGuestDraft('student-a', NOW)).toBeNull();
  });

  it('offers nothing when the claim cannot be recorded', () => {
    keepGuestDraft(draft, NOW);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(claimGuestDraft('student-a', NOW)).toBeNull();
  });
});
