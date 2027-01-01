import { describe, expect, it } from 'vitest';
import {
  COPY_MIN_SCORE,
  SHARING_NOTICE_VERSION,
  copyPublishes,
  nameParts,
  redactPersonalDetails,
  shareRefusal,
  versionAtLeast,
  type ShareFacts,
} from '../../api/_lib/studentShare';
import { AGREEMENT_VERSION } from '../../data/agreementVersion';
import { AGREEMENT_CHANGELOG } from '../../data/legalContent';

/**
 * The rules behind student sharing (schema §40). These are the decisions the
 * endpoint makes before it writes anything, so each one is pinned here: who may
 * share, what must be true of the notice, and what is removed from the text.
 */

const ACCEPTED = '2026-12-29T09:00:00.000Z';
const MARKED_AFTER = '2026-12-29T10:00:00.000Z';
const MARKED_BEFORE = '2026-12-28T10:00:00.000Z';

const facts = (overrides: Partial<ShareFacts> = {}): ShareFacts => ({
  role: 'student',
  sharingOn: true,
  under15: false,
  agreementVersion: SHARING_NOTICE_VERSION,
  acceptedAt: ACCEPTED,
  markedAt: MARKED_AFTER,
  authorship: 'human',
  kind: 'response',
  ...overrides,
});

describe('versionAtLeast', () => {
  it('compares numbers, so 1.10 is later than 1.2', () => {
    expect(versionAtLeast('1.10', '1.2')).toBe(true);
    expect(versionAtLeast('1.2', '1.10')).toBe(false);
  });

  it('accepts the minimum itself and anything later', () => {
    expect(versionAtLeast('1.2', '1.2')).toBe(true);
    expect(versionAtLeast('2.0', '1.2')).toBe(true);
  });

  it('refuses an older, missing or malformed version', () => {
    expect(versionAtLeast('1.1', '1.2')).toBe(false);
    expect(versionAtLeast(null, '1.2')).toBe(false);
    expect(versionAtLeast(undefined, '1.2')).toBe(false);
    expect(versionAtLeast('', '1.2')).toBe(false);
    expect(versionAtLeast('one.two', '1.2')).toBe(false);
  });
});

describe('the notice version', () => {
  it('has a changelog entry, so an accepted student has been told what changed', () => {
    const entry = AGREEMENT_CHANGELOG.find((c) => c.version === SHARING_NOTICE_VERSION);
    expect(
      entry,
      `no changelog entry for the sharing notice ${SHARING_NOTICE_VERSION}`
    ).toBeDefined();
    expect(entry!.summary.join(' ')).toMatch(/Sharing is off until you say yes/);
    expect(entry!.summary.join(' ')).not.toMatch(/on by default/);
  });

  it('is no later than the agreement students are asked to accept', () => {
    expect(versionAtLeast(AGREEMENT_VERSION, SHARING_NOTICE_VERSION)).toBe(true);
  });
});

describe('redactPersonalDetails', () => {
  it('replaces email addresses, links and Australian phone numbers', () => {
    const { text, changed } = redactPersonalDetails(
      'Email me at jo.smith@example.edu.au or see https://example.com/x and www.school.nsw.edu.au. Call 0412 345 678 or (02) 9999 1234 or +61 2 9999 1234.',
      []
    );
    expect(text).toBe(
      'Email me at [email] or see [link] and [link]. Call [phone] or [phone] or [phone].'
    );
    expect(changed).toBe(true);
  });

  it('leaves ordinary numbers, such as marks and years, alone', () => {
    const { text, changed } = redactPersonalDetails(
      'In 1914 the war began. The answer is worth 20 marks, or 12.5 per cent of 2000.',
      []
    );
    expect(text).toBe(
      'In 1914 the war began. The answer is worth 20 marks, or 12.5 per cent of 2000.'
    );
    expect(changed).toBe(false);
  });

  it('removes known names and the school, whole word and case-blind', () => {
    const { text } = redactPersonalDetails(
      'Sarah from Sydney High wrote this. SARAH thinks Sarahs are not named.',
      [
        { value: 'Sarah', token: '[name]' },
        { value: 'Sydney High', token: '[school]' },
      ]
    );
    expect(text).toBe('[name] from [school] wrote this. [name] thinks Sarahs are not named.');
  });

  it('skips a known value too short to match safely', () => {
    const { text } = redactPersonalDetails('Al went to a school.', [
      { value: 'Al', token: '[name]' },
    ]);
    expect(text).toBe('Al went to a school.');
  });

  it('removes the email before a name could split it', () => {
    const { text } = redactPersonalDetails('Contact sarah.jones@school.edu.au', [
      { value: 'Sarah', token: '[name]' },
    ]);
    expect(text).toBe('Contact [email]');
  });

  it('treats text with no identifiers as unchanged', () => {
    const { text, changed } = redactPersonalDetails('A plain answer about federation.', []);
    expect(text).toBe('A plain answer about federation.');
    expect(changed).toBe(false);
  });
});

describe('nameParts', () => {
  it('splits a display name into words of three or more letters', () => {
    expect(nameParts('Sam Li Ng')).toEqual(['Sam']);
    expect(nameParts('  Priya   Naidoo ')).toEqual(['Priya', 'Naidoo']);
    expect(nameParts('')).toEqual([]);
  });
});

describe('shareRefusal', () => {
  it('shares a human response for a student who has accepted the notice', () => {
    expect(shareRefusal(facts())).toBeNull();
  });

  it('refuses anyone who is not a student, whatever else is true', () => {
    expect(shareRefusal(facts({ role: 'teacher' }))).toBe('not-student');
    expect(shareRefusal(facts({ role: null }))).toBe('not-student');
  });

  it('refuses a student who has switched sharing off', () => {
    expect(shareRefusal(facts({ sharingOn: false }))).toBe('off');
  });

  it('refuses a student who has not accepted the notice version', () => {
    expect(shareRefusal(facts({ agreementVersion: '1.1' }))).toBe('notice');
    expect(shareRefusal(facts({ agreementVersion: null }))).toBe('notice');
    expect(shareRefusal(facts({ acceptedAt: null }))).toBe('notice');
  });

  it('refuses work that is not marked yet', () => {
    expect(shareRefusal(facts({ markedAt: null }))).toBe('not-marked');
  });

  it('never shares work marked before the student accepted the notice', () => {
    expect(shareRefusal(facts({ markedAt: MARKED_BEFORE }))).toBe('before-notice');
  });

  it('shares a student response only when a human wrote it', () => {
    expect(shareRefusal(facts({ authorship: 'ai-human' }))).toBe('not-human');
    expect(shareRefusal(facts({ authorship: 'ai' }))).toBe('not-human');
    expect(shareRefusal(facts({ authorship: null }))).toBe('not-human');
  });

  it('does not ask for a human author on an AI-improved copy', () => {
    expect(shareRefusal(facts({ kind: 'improved', authorship: null }))).toBeNull();
  });

  it('reports the first rule that fails, in order', () => {
    expect(shareRefusal(facts({ role: 'teacher', sharingOn: false, markedAt: null }))).toBe(
      'not-student'
    );
    expect(shareRefusal(facts({ sharingOn: false, markedAt: null }))).toBe('off');
  });
});

describe('under 15 and the copy rule', () => {
  it('refuses a student who says they are under 15, even with the switch on', () => {
    expect(shareRefusal(facts({ under15: true }))).toBe('under-15');
  });

  it('publishes mid-range and strong copies, judged on their flags', () => {
    const clean = {
      score: 80,
      personalDetails: false,
      safeguarding: false,
      hateful: false,
      instructionLike: false,
    };
    expect(copyPublishes(clean)).toBe(true);
    expect(copyPublishes({ ...clean, score: COPY_MIN_SCORE })).toBe(true);
    expect(copyPublishes({ ...clean, score: 55 })).toBe(true);
  });

  it('holds back only text that is not a usable answer, or has no check result', () => {
    const clean = {
      score: 80,
      personalDetails: false,
      safeguarding: false,
      hateful: false,
      instructionLike: false,
    };
    expect(copyPublishes(null)).toBe(false);
    expect(copyPublishes({ ...clean, score: null })).toBe(false);
    expect(copyPublishes({ ...clean, score: COPY_MIN_SCORE - 1 })).toBe(false);
    expect(copyPublishes({ ...clean, personalDetails: true })).toBe(false);
    expect(copyPublishes({ ...clean, safeguarding: true })).toBe(false);
    expect(copyPublishes({ ...clean, instructionLike: true })).toBe(false);
    expect(copyPublishes({ ...clean, hateful: true })).toBe(false);
  });
});

describe('redaction of the details the pattern rules can see', () => {
  const none: never[] = [];
  it('removes an international mobile written with spaces', () => {
    expect(redactPersonalDetails('Call +61 412 345 678 after school.', none).text).toBe(
      'Call [phone] after school.'
    );
  });
  it('removes a street address', () => {
    expect(redactPersonalDetails('I live at 42 Wattle Street near the park.', none).text).toBe(
      'I live at [address] near the park.'
    );
  });
  it('removes a social media handle and an app name with a handle', () => {
    expect(redactPersonalDetails('Find me @sam_99 or insta: sam.jones', none).text).toBe(
      'Find me [handle] or [handle]'
    );
  });
  it('removes a mobile written 0412 345 678, and a landline in brackets', () => {
    expect(redactPersonalDetails('Ring 0412 345 678 or (02) 9999 1234.', none).text).toBe(
      'Ring [phone] or [phone].'
    );
  });
  it('keeps large sums and long numbers that are not phone numbers', () => {
    expect(
      redactPersonalDetails('It cost 250 000 000 dollars, or 20000000 units.', none).text
    ).toBe('It cost 250 000 000 dollars, or 20000000 units.');
  });
  it('leaves ordinary numbers and years alone', () => {
    expect(redactPersonalDetails('In 1914, 3 nations rose, 60 per cent did.', none).text).toBe(
      'In 1914, 3 nations rose, 60 per cent did.'
    );
  });
});
