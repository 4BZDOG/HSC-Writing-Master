import { verifyRequestAuth, extractBearerToken } from './auth.js';
import { getSupabaseAdmin } from './supabaseAdmin.js';
import { consumeAiQuota, recordAiModelUsage } from './quota.js';
import { screenContribution } from './qualityScreen.js';
import {
  SHARE_TEXT_MAX_CHARS,
  nameParts,
  redactPersonalDetails,
  shareRefusal,
  type KnownIdentifier,
  type ShareKind,
} from './studentShare.js';

/**
 * Student sharing, reached through POST /api/screen-contribution with
 * `action: "share"`. Vercel's Hobby plan allows 12 functions per deployment, so
 * this shares that route rather than having one of its own.
 *
 * Adds one of a student's own marked answers to the shared library, as an
 * anonymised sample for that question (schema §40). Two kinds:
 *   - 'response': the student's marked human answer, read back from the
 *     `responses` row for that question. Only sent when the student wrote it.
 *   - 'improved': the AI-improved version of that answer, which the client
 *     sends as text with the mark and band it was given.
 *
 * What the server decides, and the browser cannot. Whether sharing is on, and
 * whether the student has accepted the notice (profiles.agreement_version and
 * agreement_accepted_at), come from the profile. The answer must have been
 * marked after that acceptance, so a response from before the notice is never
 * shared. The text of a 'response' is read from the database by question, not
 * taken from the request. An 'improved' mark must be at least the mark the
 * student earned and no more than the question's total. Every copy is redacted
 * of the student's name, school, email, phone and links, then screened by the
 * AI for personal details and instruction-like text. A copy that passes both
 * is published straight away; anything else waits in the Review Queue.
 *
 * Fail-open. A student's marking is saved before this runs. A missing schema
 * (no student_shares table, no sharing_on column), a missing service key, an
 * AI outage or a spent quota all answer 200 with `shared: false` and change
 * nothing, so the app keeps working before schema §40 is applied.
 *
 * Copies are one per student per question per kind. A later share replaces the
 * copy in place, and the link keeps pointing at it.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ShareBody {
  promptId: string;
  kind: ShareKind;
  text?: string;
  mark?: number;
  band?: number;
  authorship?: 'human' | 'ai-human' | 'ai';
}

/** Reads the request body, or returns null when it is not a share this endpoint accepts. */
const parseBody = (raw: unknown): ShareBody | null => {
  const body = (raw ?? {}) as Record<string, unknown>;
  if (typeof body.promptId !== 'string' || !UUID.test(body.promptId)) return null;
  if (body.kind !== 'response' && body.kind !== 'improved') return null;
  const authorship =
    body.authorship === 'human' || body.authorship === 'ai-human' || body.authorship === 'ai'
      ? body.authorship
      : undefined;
  if (body.kind === 'response') {
    return { promptId: body.promptId, kind: 'response', authorship };
  }
  const { text, mark, band } = body;
  if (typeof text !== 'string' || !text.trim() || text.length > SHARE_TEXT_MAX_CHARS) return null;
  if (!Number.isInteger(mark) || !Number.isInteger(band)) return null;
  if ((band as number) < 1 || (band as number) > 6) return null;
  return {
    promptId: body.promptId,
    kind: 'improved',
    text,
    mark: mark as number,
    band: band as number,
    authorship,
  };
};

/** What the route answers: a status and the JSON body. */
export interface ShareOutcome {
  status: number;
  body: Record<string, unknown>;
}

const outcome = (status: number, body: Record<string, unknown>): ShareOutcome => ({ status, body });

/** Runs one share for the signed-in caller. `raw` is the request body; `authHeader` its Authorization header. */
export const shareStudentWork = async (
  raw: unknown,
  authHeader: string | undefined
): Promise<ShareOutcome> => {
  const parsed = parseBody(raw);
  if (!parsed) {
    return outcome(400, {
      error:
        'Expected { promptId: <uuid>, kind: "response" } or { promptId, kind: "improved", text, mark, band }.',
    });
  }
  const body = parsed;

  const auth = await verifyRequestAuth(authHeader);
  if (!auth.ok) {
    return outcome(auth.status ?? 401, { error: auth.error ?? 'Unauthorized.' });
  }

  const admin = getSupabaseAdmin();
  if (!admin || !auth.userId) {
    return outcome(200, { shared: false, reason: 'unavailable' });
  }
  const userId = auth.userId;

  // A select that names the §40 columns fails on a database without them,
  // which is the fail-open case: nothing is shared, and nothing else breaks.
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select(
      'role, display_name, username, school_id, sharing_on, agreement_version, agreement_accepted_at'
    )
    .eq('id', userId)
    .maybeSingle<{
      role: string | null;
      display_name: string | null;
      username: string | null;
      school_id: string | null;
      sharing_on: boolean | null;
      agreement_version: string | null;
      agreement_accepted_at: string | null;
    }>();
  if (profileError) {
    console.warn('[share-student-work] could not read the profile:', profileError.message);
    return outcome(200, { shared: false, reason: 'unavailable' });
  }
  if (!profile) {
    return outcome(200, { shared: false, reason: 'not-student' });
  }

  // Only a student's marked work is shared. The response row is the one the
  // student saved for this question, and its time is when it was marked.
  const { data: response, error: responseError } = await admin
    .from('responses')
    .select('draft, overall_mark, overall_band, updated_at')
    .eq('user_id', userId)
    .eq('prompt_id', body.promptId)
    .maybeSingle<{
      draft: string | null;
      overall_mark: number | null;
      overall_band: number | null;
      updated_at: string | null;
    }>();
  if (responseError) {
    console.warn('[share-student-work] could not read the response:', responseError.message);
    return outcome(200, { shared: false, reason: 'unavailable' });
  }

  const markedAt = response?.overall_mark != null ? (response.updated_at ?? null) : null;
  const refusal = shareRefusal({
    role: profile.role,
    sharingOn: profile.sharing_on !== false,
    agreementVersion: profile.agreement_version,
    acceptedAt: profile.agreement_accepted_at,
    markedAt,
    authorship: body.authorship ?? null,
    kind: body.kind,
  });
  if (refusal) {
    return outcome(200, { shared: false, reason: refusal });
  }
  if (!response || response.overall_mark == null) {
    return outcome(200, { shared: false, reason: 'not-marked' });
  }

  // Where the text and marks come from.
  let text: string;
  let mark: number;
  let band: number;
  if (body.kind === 'response') {
    if (response.overall_band == null) {
      return outcome(200, { shared: false, reason: 'invalid' });
    }
    text = response.draft ?? '';
    mark = response.overall_mark;
    band = response.overall_band;
  } else {
    text = body.text as string;
    mark = body.mark as number;
    band = body.band as number;
    if (mark < response.overall_mark) {
      return outcome(200, { shared: false, reason: 'invalid' });
    }
    const { data: prompt } = await admin
      .from('prompts')
      .select('total_marks')
      .eq('id', body.promptId)
      .maybeSingle<{ total_marks: number | null }>();
    if (prompt?.total_marks && mark > prompt.total_marks) {
      return outcome(200, { shared: false, reason: 'invalid' });
    }
  }
  if (!text.trim()) {
    return outcome(200, { shared: false, reason: 'invalid' });
  }

  // Names the server knows about: the student's display name and username, the
  // email on their account, and their school. A missing lookup costs only that
  // one identifier; the pattern-based removal still runs.
  const known: KnownIdentifier[] = [
    ...nameParts(profile.display_name ?? '').map((value) => ({ value, token: '[name]' as const })),
    { value: profile.display_name ?? '', token: '[name]' as const },
    { value: profile.username ?? '', token: '[name]' as const },
  ];
  if (profile.school_id) {
    const { data: schoolRow } = await admin
      .from('schools')
      .select('name')
      .eq('id', profile.school_id)
      .maybeSingle<{ name: string }>();
    if (schoolRow?.name) known.push({ value: schoolRow.name, token: '[school]' });
  }
  try {
    const { data: authUser } = await admin.auth.admin.getUserById(userId);
    if (authUser?.user?.email) known.push({ value: authUser.user.email, token: '[email]' });
  } catch {
    /* The email pattern still catches an address in the text. */
  }
  const redacted = redactPersonalDetails(text, known).text;
  if (!redacted.trim()) {
    return outcome(200, { shared: false, reason: 'invalid' });
  }

  // The AI check reads the redacted copy, and the same quota that covers a
  // screen of the student's own contribution covers this one.
  const token = extractBearerToken(authHeader);
  if (token) {
    const quota = await consumeAiQuota(token);
    if (quota && !quota.allowed) {
      return outcome(200, { shared: false, reason: 'quota' });
    }
  }
  const verdict = await screenContribution('sample_answer', redacted, {
    gemini: process.env.GEMINI_API_KEY || process.env.API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    groq: process.env.GROQ_API_KEY,
    kimi: process.env.KIMI_API_KEY,
  });

  // Published only when the check ran and found nothing to flag. Anything else
  // is pending: a reviewer decides, and the public never sees it.
  const flags = verdict
    ? [
        verdict.personalDetails ? 'Possible personal details, check before approving.' : '',
        verdict.instructionLike
          ? 'Contains text aimed at the checker, check before approving.'
          : '',
      ].filter(Boolean)
    : ['Not checked by the AI screen, check before approving.'];
  const notes = [...flags, verdict?.notes ?? ''].filter(Boolean).join(' ');
  const status =
    verdict && !verdict.personalDetails && !verdict.instructionLike ? 'approved' : 'pending';

  const sampleRow = {
    prompt_id: body.promptId,
    band,
    mark,
    answer: redacted,
    source: body.kind === 'response' ? 'USER' : 'AI',
    derived_from_student: body.kind === 'improved',
    feedback: null,
    quick_tip: null,
    status,
    quality_score: verdict?.score ?? null,
    quality_notes: notes,
    quality_screened_at: new Date().toISOString(),
    created_by: null,
  };

  // One copy per student, question and kind: replace it in place when there is one.
  const { data: existing } = await admin
    .from('student_shares')
    .select('sample_answer_id')
    .eq('user_id', userId)
    .eq('prompt_id', body.promptId)
    .eq('kind', body.kind)
    .maybeSingle<{ sample_answer_id: string | null }>();

  let sampleId: string | null = existing?.sample_answer_id ?? null;
  if (sampleId) {
    const { error: updateError } = await admin
      .from('sample_answers')
      .update(sampleRow)
      .eq('id', sampleId);
    if (updateError) {
      console.warn('[share-student-work] could not update the copy:', updateError.message);
      return outcome(200, { shared: false, reason: 'unavailable' });
    }
  } else {
    const { data: inserted, error: insertError } = await admin
      .from('sample_answers')
      .insert(sampleRow)
      .select('id')
      .single<{ id: string }>();
    if (insertError || !inserted) {
      console.warn('[share-student-work] could not add the copy:', insertError?.message);
      return outcome(200, { shared: false, reason: 'unavailable' });
    }
    sampleId = inserted.id;
  }

  const { error: linkError } = await admin.from('student_shares').upsert(
    {
      user_id: userId,
      prompt_id: body.promptId,
      kind: body.kind,
      sample_answer_id: sampleId,
      shared_at: new Date().toISOString(),
      revoked_at: null,
    },
    { onConflict: 'user_id,prompt_id,kind' }
  );
  if (linkError) {
    console.warn('[share-student-work] could not record the link:', linkError.message);
    return outcome(200, { shared: false, reason: 'unavailable' });
  }

  // Reporting only, and best-effort, as with the contribution screen.
  if (token) {
    const model = process.env.QUALITY_SCREEN_MODEL || 'gemini-3-flash-preview';
    await recordAiModelUsage(token, model);
  }

  return outcome(200, { shared: true, status });
};
