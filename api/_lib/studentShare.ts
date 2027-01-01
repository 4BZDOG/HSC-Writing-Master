/**
 * Rules for sharing a student's own work with the library (schema §40).
 *
 * Pure functions only, so the rules can be tested without a database or a
 * model. The endpoint (api/_lib/shareStudentWork.ts) reads the facts and applies
 * these rules; nothing here trusts the request for who the student is.
 */

/**
 * The first agreement version whose terms and notice say student work is
 * shared. A student must have accepted this version, or later, before any of
 * their work is shared. Keep it equal to the agreement version that introduces
 * the sharing notice (AGREEMENT_VERSION in data/agreementVersion.ts), and a
 * test checks that it stays in step.
 */
export const SHARING_NOTICE_VERSION = '1.2';

/** Longest improved text the endpoint accepts. A marked response is at most this long too. */
export const SHARE_TEXT_MAX_CHARS = 8000;

/** Compares dotted versions such as "1.2" and "1.10" by their numbers, not their text. */
export const versionAtLeast = (version: string | null | undefined, minimum: string): boolean => {
  if (!version) return false;
  const parse = (value: string) => value.split('.').map((part) => Number.parseInt(part, 10));
  const have = parse(version);
  const need = parse(minimum);
  if (have.some((n) => Number.isNaN(n)) || need.some((n) => Number.isNaN(n))) return false;
  for (let i = 0; i < Math.max(have.length, need.length); i++) {
    const a = have[i] ?? 0;
    const b = need[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
};

/** Something that must not reach the library, and what to put in its place. */
export interface KnownIdentifier {
  value: string;
  token: '[name]' | '[school]' | '[email]';
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** A link ends before any full stop, comma or bracket that follows it. */
const LINK = /\b(?:https?:\/\/|www\.)[^\s]*[^\s.,;:!?)\]'"]/gi;
/**
 * Phone numbers in the usual layouts: +61 412 345 678, 0412 345 678,
 * (02) 9999 1234, 412-345-678, and any run of eight or more digits.
 */
const PHONE = new RegExp(
  [
    String.raw`\+\d{1,3}[\s.-]?\d(?:[\s.()-]?\d){6,}\b`, // +61 412 345 678
    String.raw`\b04\d{2}[\s.-]?\d{3}[\s.-]?\d{3}\b`, // 0412 345 678
    String.raw`\(?0[2-8]\)?[\s.-]?\d{4}[\s.-]?\d{4}\b`, // (02) 9999 1234
    String.raw`\b\d{3}-\d{3}-\d{3,4}\b`, // 412-345-678 (dashes only, so 250 000 000 is kept)
  ].join('|'),
  'g'
);
const STREET_TYPE =
  '(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Place|Pl|Court|Ct|Crescent|Cres|Way|Terrace|Tce|Parade|Pde|Boulevard|Blvd|Close|Cl|Highway|Hwy)';
/** A street address: an optional unit, a house number, one to three capitalised words, then a street type. */
const ADDRESS = new RegExp(
  String.raw`\b(?:(?:unit|apt|apartment|flat|level|lot)\s*\d+[a-z]?,?\s*)?\d{1,5}[a-z]?\s+(?:[A-Z][a-z]+\s+){1,3}${STREET_TYPE}\b`,
  'g'
);
/** Social handles: @name, or an app name followed by a colon and a handle. */
const HANDLE =
  /(?<![\w@])@[A-Za-z0-9_.]{2,}\b|\b(?:insta(?:gram)?|snap(?:chat)?|tiktok|discord|facebook|twitter|reddit)\s*:\s*\S+/gi;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface RedactionResult {
  text: string;
  /** True when something was removed. A copy that was redacted is still checked by the AI. */
  changed: boolean;
}

/**
 * Removes what identifies the student, or someone they name, from a piece of
 * writing: email addresses, links, phone numbers, street addresses and social
 * handles by pattern, then the names and school the server knows about.
 * Names of other people (friends, family) are not known in advance, so the
 * AI check reads the redacted copy for them too. Matching is whole-word and
 * case-blind. Known
 * values shorter than three characters are skipped, so a two-letter name
 * cannot blank out ordinary words.
 *
 * This is the first line of defence. The AI check on the redacted copy looks
 * for what remains, and anything it flags waits for a reviewer.
 */
export const redactPersonalDetails = (
  text: string,
  known: readonly KnownIdentifier[]
): RedactionResult => {
  let out = text
    .replace(EMAIL, '[email]')
    .replace(LINK, '[link]')
    .replace(PHONE, '[phone]')
    .replace(ADDRESS, '[address]')
    .replace(HANDLE, '[handle]');
  for (const { value, token } of known) {
    const term = value.trim();
    if (term.length < 3) continue;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'giu');
    out = out.replace(pattern, token);
  }
  return { text: out, changed: out !== text };
};

/** Words of a display name, each kept as a separate identifier. */
export const nameParts = (displayName: string): string[] =>
  displayName
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3);

export type ShareKind = 'response' | 'improved';

/** The AI check's flags on a copy. `score` is null when the check gave no usable score. */
export interface CopyCheck {
  score: number | null;
  personalDetails: boolean;
  safeguarding: boolean;
  hateful: boolean;
  instructionLike: boolean;
}

/**
 * The lowest AI quality score that counts as a usable answer for a copy. Below it
 * the text is not a usable answer, and a reviewer checks it. The score is a rough
 * sense of quality, not a mark, so copies across the range can publish. Copies are
 * judged on their flags first.
 */
export const COPY_MIN_SCORE = 40;

/**
 * A copy goes live on its own only when the check ran, the text is a usable answer
 * and the check flagged nothing: no personal details, no safeguarding concern, no
 * text aimed at the checker. Anything else stays pending for a reviewer.
 */
export const copyPublishes = (check: CopyCheck | null): boolean =>
  check !== null &&
  check.score !== null &&
  check.score >= COPY_MIN_SCORE &&
  !check.personalDetails &&
  !check.safeguarding &&
  !check.hateful &&
  !check.instructionLike;

/** Why a share was not made. `null` from shareRefusal means it may proceed. */
export type ShareRefusal =
  | 'not-student'
  | 'off'
  | 'under-15'
  | 'notice'
  | 'not-marked'
  | 'before-notice'
  | 'not-human';

export interface ShareFacts {
  role: string | null;
  /** `profiles.sharing_on`: the student's switch. Off until they say yes. */
  sharingOn: boolean;
  /**
   * `profiles.sharing_under_15`: the student said they are under 15. Sharing is
   * offered from 15, so their work is not shared.
   */
  under15: boolean;
  /** `profiles.agreement_version`, the last version the student accepted. */
  agreementVersion: string | null;
  /** `profiles.agreement_accepted_at`, when they accepted it. */
  acceptedAt: string | null;
  /** `responses.updated_at` for this question, or null when it is not marked. */
  markedAt: string | null;
  /** Who wrote the response: only a human-written response is shared as a student response. */
  authorship: 'human' | 'ai-human' | 'ai' | null;
  kind: ShareKind;
}

/**
 * The rules, in the order a reader would check them. The first one that fails
 * is the reason returned. A student who switched sharing off, or who has not
 * accepted the notice, gets nothing; a response marked before they accepted
 * the notice is never shared.
 */
export const shareRefusal = (facts: ShareFacts): ShareRefusal | null => {
  if (facts.role !== 'student') return 'not-student';
  if (!facts.sharingOn) return 'off';
  if (facts.under15) return 'under-15';
  if (!versionAtLeast(facts.agreementVersion, SHARING_NOTICE_VERSION) || !facts.acceptedAt) {
    return 'notice';
  }
  if (!facts.markedAt) return 'not-marked';
  if (Date.parse(facts.markedAt) < Date.parse(facts.acceptedAt)) return 'before-notice';
  if (facts.kind === 'response' && facts.authorship !== 'human') return 'not-human';
  return null;
};
