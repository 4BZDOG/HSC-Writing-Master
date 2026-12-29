/**
 * Rules for sharing a student's own work with the library (schema §40).
 *
 * Pure functions only, so the rules can be tested without a database or a
 * model. The endpoint (api/share-student-work.ts) reads the facts and applies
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
/** Australian numbers: 04xx mobiles, 0 2/3/7/8 landlines, and +61 forms. */
const PHONE =
  /(?:\+61\s?|\(?0)[2-478]\)?[\s.-]?\d{4}[\s.-]?\d{4}\b|\b04\d{2}[\s.-]?\d{3}[\s.-]?\d{3}\b/g;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface RedactionResult {
  text: string;
  /** True when something was removed. A copy that was redacted is still checked by the AI. */
  changed: boolean;
}

/**
 * Removes what identifies the student from a piece of their writing: email
 * addresses, links and phone numbers by pattern, then the names and school
 * the server knows about. Matching is whole-word and case-blind. Known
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
  let out = text.replace(EMAIL, '[email]').replace(LINK, '[link]').replace(PHONE, '[phone]');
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

/** Why a share was not made. `null` from shareRefusal means it may proceed. */
export type ShareRefusal =
  | 'not-student'
  | 'off'
  | 'notice'
  | 'not-marked'
  | 'before-notice'
  | 'not-human';

export interface ShareFacts {
  role: string | null;
  /** `profiles.sharing_on`: the student's switch. */
  sharingOn: boolean;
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
  if (!versionAtLeast(facts.agreementVersion, SHARING_NOTICE_VERSION) || !facts.acceptedAt) {
    return 'notice';
  }
  if (!facts.markedAt) return 'not-marked';
  if (Date.parse(facts.markedAt) < Date.parse(facts.acceptedAt)) return 'before-notice';
  if (facts.kind === 'response' && facts.authorship !== 'human') return 'not-human';
  return null;
};
