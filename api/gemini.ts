import { runAiProxy } from './_lib/providers.js';
import { openProgressStream, wantsProgress } from './_lib/progressStream.js';
import { LONG_PROVIDER_TIMEOUT_MS } from './_lib/providerTimeout.js';
import { verifyRequestAuth, extractBearerToken } from './_lib/auth.js';
import {
  consumeAiQuota,
  consumeEvaluation,
  recordAiModelUsage,
  refundAiQuotaUnits,
  refundEvaluation,
  resolveCallerIsStaff,
  resolveCallerPlan,
  resolveCallerUnlimited,
  type QuotaVerdict,
} from './_lib/quota.js';
import { corsHeadersFor } from './_lib/cors.js';
import {
  courseIdFromRequest,
  courseUnlocksEnabled,
  resolveCourseAccess,
} from './_lib/courseAccess.js';
import { handwritingPagesOf, freeTierMarkingModel, guardAiRequest } from './_lib/requestGuard.js';
import { HANDWRITING_FEATURE, handwritingUnits } from './_lib/handwriting.js';
import { redactEvaluationResponse } from './_lib/entitlements.js';
import { isMarkingRun } from './_lib/markingRun.js';
import {
  claimSubmission,
  completeSubmission,
  noteSubmissionSpend,
  releaseSubmission,
  submissionIdOf,
  type SubmissionClaim,
} from './_lib/submissionClaims.js';
import {
  featureFromRequest,
  featureMinPlan,
  monetisationEnabled,
  planUnlocks,
  shouldRedactFreeTierFeedback,
  type Plan,
} from './_lib/planPolicy.js';

/**
 * Vercel serverless function: POST /api/gemini
 *
 * Proxies AI generateContent calls so provider keys stay server-side. The
 * client (services/aiCore.ts) posts the full request object here — tagged with
 * a `provider` — and this function routes to the matching provider, injecting
 * the key from the environment and returning the response. The path is named
 * `/api/gemini` for backwards compatibility but serves every provider.
 *
 * Configure `GEMINI_API_KEY` (Gemini) and optionally `ANTHROPIC_API_KEY`
 * (Claude) in the Vercel project's Environment Variables. (`API_KEY` is
 * accepted as a Gemini fallback for the AI Studio convention.)
 *
 * Access control: when the server has Supabase configured (`SUPABASE_URL` +
 * `SUPABASE_ANON_KEY`), the caller must present a valid Supabase bearer token
 * or the request is rejected 401 — this stops anonymous callers from spending
 * the provider budget. See api/_lib/auth.ts for the graceful-degradation rule.
 */

// Minimal structural types so we don't need the @vercel/node dependency.
interface RequestLike {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}
interface ResponseLike {
  status: (code: number) => ResponseLike;
  json: (data: unknown) => void;
  setHeader?: (name: string, value: string) => void;
  write?: (chunk: string) => unknown;
  flushHeaders?: () => void;
  end?: () => void;
}

const headerValue = (raw: string | string[] | undefined): string | undefined =>
  Array.isArray(raw) ? raw[0] : raw;

/**
 * What a call costs against the daily AI allowance, in units. A handwritten-answer
 * transcription costs its page-weighted units (api/_lib/handwriting.ts), counted
 * from the request's own inline data; every other call is one unit, as before.
 */
const callUnits = (body: unknown): number => {
  const request = body as { __feature?: unknown; contents?: unknown } | null | undefined;
  return request?.__feature === HANDWRITING_FEATURE
    ? handwritingUnits(handwritingPagesOf(request.contents))
    : 1;
};

/** The provider model string the client stamped on the request (aiConfig
 *  spreads `{ provider, model }` onto every call). Used only for the usage
 *  tally; absent/non-string bodies yield undefined and are simply not counted. */
const requestModel = (body: unknown): string | undefined => {
  const model = (body as { model?: unknown } | null | undefined)?.model;
  return typeof model === 'string' ? model : undefined;
};

/** What decides how much of a marking result the caller may see. */
interface ResultPolicy {
  /** A marking, so the paid parts may need removing from it. */
  isEvaluation: boolean;
  /** On the free tier: the per-criterion detail and improvement path are withheld. */
  onFreeTier: boolean;
  /** Whether the caller's plan includes the rewritten answer. */
  rewriteAllowed: boolean;
  /** The AI quota verdict, echoed on a successful response so the client can warn. */
  quota: QuotaVerdict | null;
}

/**
 * Applies the content paywall to a provider response. Used for a fresh marking, for a
 * replay, so a replayed answer gets the caller's CURRENT plan, and for the marking sent
 * ahead of its improved answer.
 *
 * Enforce the content paywall HERE, not in the UI. The client blurs locked
 * feedback, but blurred text is still in the DOM and readable in devtools —
 * so the criterion-by-criterion detail, the improvement path and the
 * rewritten answer are removed from a free-tier result before it is sent.
 * Marks and bands are preserved, so the summary the free tier is promised
 * (and every downstream stat) still works.
 * Both policy switches are consulted, because the UI consults them too: a
 * pilot deployment (MONETISATION_ENABLED=false) or a deliberately generous
 * free tier (FREE_TIER_FULL_FEEDBACK=true) unlocks the feedback panel in the
 * client, and stripping the content anyway would leave a free user looking
 * at an unlocked panel full of placeholders.
 * Two independent decisions, because they sell two different things:
 * the per-criterion detail and improvement path belong to the free tier's
 * summary trade-off, while the rewritten answer is the `answerUpgrades`
 * feature. One switch used to govern both.
 */
const trimForPlan = (providerBody: unknown, policy: ResultPolicy): unknown => {
  const withholdFeedbackDetail = policy.onFreeTier && shouldRedactFreeTierFeedback();
  const withholdRewrite = policy.isEvaluation && !policy.rewriteAllowed;
  return policy.isEvaluation && (withholdFeedbackDetail || withholdRewrite)
    ? redactEvaluationResponse(providerBody, {
        feedbackDetail: withholdFeedbackDetail,
        rewrite: withholdRewrite,
      })
    : providerBody;
};

/** What the caller is sent: the provider's response, trimmed for their plan. */
const resultForCaller = (status: number, providerBody: unknown, policy: ResultPolicy): unknown => {
  const payload = status === 200 ? trimForPlan(providerBody, policy) : providerBody;

  // Echo the caller's post-call usage on success so the client can warn as the
  // budget runs low (80% / 100%) without a separate round trip. Additive and
  // ignored by provider-response consumers; only attached to a plain object
  // response (never overwrites an array/error body).
  const quota = policy.quota;
  return quota &&
    status === 200 &&
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload)
    ? {
        ...(payload as Record<string, unknown>),
        __quota: {
          used: quota.used,
          limit: quota.limit,
          ...(quota.units !== undefined && quota.units > 1 ? { units: quota.units } : {}),
        },
      }
    : payload;
};

/**
 * One line in the function log saying where the time went, so a slow answer can be explained.
 * Numbers and the names of the task and model only: never the question, the answer or who
 * sent it. The task's name comes from the browser, so anything but a plain word is left out.
 */
const logTiming = (
  request: unknown,
  model: string | undefined,
  body: unknown,
  timing: { firstWordsMs?: number; markingMs?: number }
): void => {
  const feature = (request as { __feature?: unknown } | null)?.__feature;
  const task = typeof feature === 'string' && /^[a-z]{1,40}$/i.test(feature) ? feature : 'untagged';
  const { __elapsedMs, usageMetadata } = (body ?? {}) as {
    __elapsedMs?: number;
    usageMetadata?: { thoughtsTokenCount?: number; candidatesTokenCount?: number };
  };
  const seconds = (ms: number | undefined) =>
    ms === undefined ? '-' : `${(ms / 1000).toFixed(1)}s`;
  console.log(
    `[gemini] ${task} on ${model && /^[\w./:-]{1,80}$/.test(model) ? model : 'unknown'}: first words ${seconds(timing.firstWordsMs)}, ` +
      `marking ${seconds(timing.markingMs)}, finished ${seconds(__elapsedMs)}, ` +
      `thinking ${usageMetadata?.thoughtsTokenCount ?? '-'} tokens, ` +
      `answer ${usageMetadata?.candidatesTokenCount ?? '-'} tokens`
  );
};

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  // Opt-in CORS for split hosting (static frontend elsewhere, API here).
  // No ALLOWED_ORIGIN configured → no CORS headers → same-origin only.
  const cors = corsHeadersFor(headerValue(req.headers?.origin), process.env.ALLOWED_ORIGIN);
  if (cors && res.setHeader) {
    for (const [name, value] of Object.entries(cors)) res.setHeader(name, value);
  }
  if (req.method === 'OPTIONS') {
    // Preflight: succeed only when the origin was allowed above.
    if (cors && res.end) {
      res.status(204);
      res.end();
    } else {
      res.status(403).json({ error: 'Cross-origin access is not enabled for this origin.' });
    }
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  const authHeader = headerValue(req.headers?.authorization);
  const auth = await verifyRequestAuth(authHeader);
  if (!auth.ok) {
    res.status(auth.status ?? 401).json({ error: auth.error ?? 'Unauthorized.' });
    return;
  }

  // Quota gate: one unit of the caller's daily budget per proxied call
  // (per-user override → role/group default, plus the school's shared pool
  // when one is set; see supabase/schema.sql §11–12). Only meaningful for
  // authenticated callers — when auth is disabled (no Supabase) there is no
  // identity to meter, matching the auth gate.
  let quota: QuotaVerdict | null = null;
  // AI units this call has spent, and the verified user who spent them, so a
  // provider failure can give back a multi-unit charge (see the provider call below).
  let unitsSpent = 0;
  let unitsUserId: string | null = null;
  // Whether this call is a marking run, and whether its result has to be
  // trimmed to what the free tier has paid for (decided below, applied to the
  // provider response at the end of the handler).
  let isEvaluation = false;
  // Set when this call spent one of the caller's metered free evaluations, so
  // it can be given back if no marking comes out of it (AI quota refused, or
  // the provider failed). The refund runs with the service role.
  let refundUserId: string | null = null;
  const refundIfSpent = async (): Promise<void> => {
    if (!refundUserId) return;
    const userId = refundUserId;
    refundUserId = null;
    await refundEvaluation(userId);
  };
  // The marking submit this call claimed (_lib/submissionClaims.ts, schema §36). Released
  // when no answer comes of it, so a retry with the same id starts clean; completed with
  // the provider's answer when one does, so a replay can hand it over without a charge.
  let claimed: { userId: string; submissionId: string } | null = null;
  const releaseClaimed = async (): Promise<void> => {
    if (!claimed) return;
    const { userId, submissionId } = claimed;
    claimed = null;
    await releaseSubmission(userId, submissionId);
  };
  let onFreeTier = false;
  // Whether this caller's plan covers the rewritten answer. Decided separately
  // from the feedback-detail switch below — see `withholdRewrite`.
  let rewriteAllowed = true;
  // What is forwarded to the provider: the request as sent, or with a
  // student-sized call's limits applied by the guard below.
  let forwardBody: unknown = req.body;
  if (auth.userId) {
    const token = extractBearerToken(authHeader);

    // Cost guard, before anything is spent: only the app's own models, and a
    // student's prompt and output sizes unless the caller is staff. Checked
    // first so a refused call spends neither an evaluation nor an AI unit. See
    // api/_lib/requestGuard.ts and projectDocs/cost-model.md.
    let staffLookup: Promise<boolean> | null = null;
    const guard = await guardAiRequest(req.body, () => {
      staffLookup ??= token ? resolveCallerIsStaff(token) : Promise.resolve(false);
      return staffLookup;
    });
    if (guard.ok === false) {
      res.status(guard.status).json({ error: guard.error });
      return;
    }
    forwardBody = guard.body;

    // The caller's plan, resolved AT MOST ONCE per request and shared by the
    // feature gate and the rewrite gate. Both used to look it up independently
    // (and the rewrite gate did not look at the plan at all).
    let planLookup: Promise<Plan | null> | null = null;
    const callerPlan = (): Promise<Plan | null> => {
      if (!token) return Promise.resolve(null);
      planLookup ??= resolveCallerPlan(token);
      return planLookup;
    };

    // Course gate (projectDocs/course-unlocks.md). A marking run for a course the caller
    // has not unlocked is refused here, before the evaluation meter or the AI budget is
    // touched, so a refused call costs nothing. Staff and the included plans pass inside
    // resolveCourseAccess. Off unless COURSE_UNLOCKS_ENABLED is set. It fails open on a
    // lookup error, so a broken database never takes marking down.
    // With unlocks on, a marking run must name its course: a request that leaves the
    // tag off would otherwise skip the gate entirely. The app always sends it when
    // unlocks are on (services/courseAccess.ts). Naming a different, open course is
    // still possible from a tampered client; the server holds no question → course map.
    // A marking run is now decided by api/_lib/markingRun.ts (default-deny), so the
    // course-naming rule below also applies to an untagged call. Staff are exempt: their
    // own tools send untagged calls, and a staff account is not held to a course lock.
    const unlocksOn = courseUnlocksEnabled();
    const courseId = unlocksOn ? courseIdFromRequest(req.body) : null;
    if (token && unlocksOn && !courseId && isMarkingRun(req.body)) {
      staffLookup ??= resolveCallerIsStaff(token);
      if (!(await staffLookup)) {
        res.status(400).json({
          error:
            'This marking request did not say which course it is for. Reload the page and try again.',
          code: 'course_required',
        });
        return;
      }
    }
    if (token && courseId && isMarkingRun(req.body)) {
      const access = await resolveCourseAccess(token, courseId);
      if (!access.open) {
        res.status(402).json({
          error: 'This course is locked. Unlock it to have your answers marked in this course.',
          code: 'course_locked',
          courseId,
          upgradeRequired: true,
        });
        return;
      }
    }

    // One charge per marking submit (schema §36). The browser stamps each deliberate
    // submit with an id and reuses it for its automatic retries. Claimed here, before
    // any charge below: a retry of a submit that already answered is handed that
    // answer and charged nothing; a retry of one still running waits; anything else
    // is charged once, by this call. A submit with no id, or a claim that cannot be
    // read, goes ahead as it always has.
    const submissionId = isMarkingRun(req.body) ? submissionIdOf(req.body) : null;
    const claim: SubmissionClaim | null =
      token && submissionId ? await claimSubmission(auth.userId, submissionId) : null;
    if (claim?.state === 'in_progress') {
      res.status(409).json({
        error: 'Your answer is still being marked. It will not be charged again.',
        code: 'marking_in_progress',
        retryAfterMs: 3000,
      });
      return;
    }
    if (claim?.state === 'replay' && token) {
      // The answer was paid for already. Its redaction follows the caller's current
      // plan, as a fresh marking's would, so an account that has changed plan sees
      // what its plan now allows. Nothing is charged and no provider is called.
      const unlimited = await resolveCallerUnlimited(token);
      const onFreeTier = unlimited === null ? (await callerPlan()) === 'free' : !unlimited;
      const plan = await callerPlan();
      res.status(200).json(
        resultForCaller(200, claim.result, {
          isEvaluation: monetisationEnabled(),
          onFreeTier,
          rewriteAllowed: plan ? planUnlocks(plan, 'answerUpgrades') : !onFreeTier,
          quota: null,
        })
      );
      return;
    }
    // An earlier attempt at this submit made these charges; this one must not repeat them.
    const earlier = claim?.state === 'claimed' ? claim : null;
    if (claim?.state === 'claimed' && submissionId) {
      claimed = { userId: auth.userId, submissionId };
    }

    // Paywall gate: marking an answer is the metered product feature (schema
    // §14). Checked BEFORE the AI budget so a refused evaluation doesn't spend
    // a call the user never got. Only bites on the free tier; staff and paid
    // plans resolve to unlimited server-side.
    //
    // Skipped entirely when this deployment sells nothing. MONETISATION_ENABLED
    // =false opens every PLAN gate, and a pilot that still refused the sixth
    // marking of the day was the one paywall a demo couldn't turn off — worse,
    // the client stops pre-checking too, so the refusal arrived as a 402 after
    // the student had written an answer, and opened an upgrade prompt for a
    // plan that isn't for sale. The AI quota below is untouched: the provider
    // budget still needs protecting, monetisation or not.
    if (token && monetisationEnabled() && isMarkingRun(req.body)) {
      isEvaluation = true;
      // An earlier attempt at this submit already took the evaluation, so it is not taken
      // again. It is still given back if this attempt produces no answer.
      const alreadySpent = earlier?.evaluationSpent === true;
      const evaluations = alreadySpent ? null : await consumeEvaluation(token);
      if (evaluations && !evaluations.allowed) {
        await releaseClaimed();
        res.status(402).json({
          error: `You've used all ${evaluations.limit} free evaluations for today. Upgrade to Plus for unlimited marking.`,
          upgradeRequired: true,
          evaluations,
        });
        return;
      }
      if (alreadySpent) {
        refundUserId = auth.userId;
      } else if (evaluations?.allowed && !evaluations.unlimited) {
        refundUserId = auth.userId;
        if (claimed) {
          await noteSubmissionSpend(claimed.userId, claimed.submissionId, { evaluation: true });
        }
      }
      // The verdict doubles as the caller's plan: `unlimited` is true for
      // staff, paid plans and licensed schools. A false here means the free
      // tier, whose result must be redacted before it leaves the server.
      // A missing verdict (consume_evaluation errored or is not migrated) lets
      // the evaluation through, fail-open, but must not also hand a free
      // caller the paid feedback detail: fall back to the plan for that.
      onFreeTier = evaluations ? !evaluations.unlimited : (await callerPlan()) === 'free';

      // A deployment may mark the free tier on a cheaper model (off unless
      // FREE_TIER_MARKING_MODEL is set; see requestGuard.ts and cost-model.md).
      const cheaperModel = onFreeTier ? freeTierMarkingModel() : null;
      if (cheaperModel) {
        forwardBody = { ...(forwardBody as object), provider: 'gemini', model: cheaperModel };
      }

      // The rewritten answer is the `answerUpgrades` feature, so it is gated on
      // that feature and nothing else. It used to ride on the free-tier
      // feedback switch, which meant a deployment with FREE_TIER_FULL_FEEDBACK
      // =true — a supported choice, and the one a school pilot reaches for —
      // handed every free account the paid rewrite, and with it the whole
      // improvement review built on top of it.
      //
      // An unresolvable plan falls back to the verdict we already hold rather
      // than to "entitled". `resolveCallerPlan` is fail-open by design (a
      // billing lookup that breaks must not take marking down), so treating
      // null as entitled would reopen the hole on any deployment whose
      // `caller_plan` RPC is missing — while failing hard would strip rewrites
      // from paying users for the same reason. `unlimited` comes from the same
      // untamperable source as the evaluation count, so it is the right
      // fallback: a metered free-tier caller is withheld either way.
      const plan = await callerPlan();
      rewriteAllowed = plan ? planUnlocks(plan, 'answerUpgrades') : !onFreeTier;
    }

    // Paid-feature gate. Marking is metered by COUNT above; the rest of the
    // paid surface — answer upgrades, the AI content studio — is gated by
    // PLAN. Until now those two were enforced in the UI alone, which means
    // they were enforced by whoever had not opened devtools. Checked before
    // the AI budget so a refused call costs the caller nothing.
    const feature = monetisationEnabled() ? featureFromRequest(req.body) : null;
    if (feature && token) {
      // When the plan cannot be read, ask a second, read-only question before
      // letting the call through: an unlimited evaluation allowance means a paid
      // plan or staff, so a paying caller keeps the feature and a free caller is
      // refused. Only when BOTH lookups fail does the gate stay open, as marking
      // and the quota do, so a database outage never takes paid features from
      // paying users.
      let plan = await callerPlan();
      if (!plan) {
        const unlimited = await resolveCallerUnlimited(token);
        if (unlimited === false) plan = 'free';
      }
      if (plan && !planUnlocks(plan, feature)) {
        const required = featureMinPlan(feature);
        await refundIfSpent();
        await releaseClaimed();
        res.status(402).json({
          error:
            required === 'school'
              ? 'This is part of the School plan. Ask your school administrator, or upgrade to unlock it.'
              : 'This is a Band 6 Plus feature. Upgrade to unlock it.',
          upgradeRequired: true,
          feature,
          requiredPlan: required,
        });
        return;
      }
    }

    // Charged before the provider call: a transcription's token count is unknown
    // until the call returns, so its page-weighted price is fixed up front.
    if (earlier && earlier.aiUnits > 0) {
      // An earlier attempt at this submit already spent its AI units. Keep them for the
      // refund rule below, but do not spend them again.
      quota = null;
      unitsSpent = earlier.aiUnits;
      unitsUserId = auth.userId;
    } else {
      quota = token ? await consumeAiQuota(token, callUnits(forwardBody)) : null;
      if (quota && !quota.allowed && quota.outage) {
        // The quota could not be read, and this caller is over the small allowance that
        // applies meanwhile (api/_lib/quota.ts). Not a daily limit, so not a 429: the
        // client may retry shortly, and nothing was spent.
        // The claim is released too: a retry with the same id would otherwise be told for
        // the length of the lease that this answer is still being marked, which it is not.
        await refundIfSpent();
        await releaseClaimed();
        res.status(503).json({
          error: 'The AI service is busy right now. Try again in a minute or two.',
          code: 'quota_unavailable',
        });
        return;
      }
      if (quota && !quota.allowed) {
        // Both wordings must keep the "Daily AI limit" phrase — services/aiCore.ts
        // fast-fails (no retries) on /daily ai limit/i.
        const message =
          quota.scope === 'school'
            ? `Daily AI limit reached for your school (${quota.used}/${quota.limit} shared calls used today). The pool resets at midnight UTC — ask an admin if your school needs more.`
            : `Daily AI limit reached (${quota.used}/${quota.limit} calls used today). Your allowance resets at midnight UTC — ask an admin if you need more.`;
        await refundIfSpent();
        await releaseClaimed();
        res.status(429).json({ error: message, quota });
        return;
      }
      // Units the verdict says were spent (absent: one). Recorded only for a
      // multi-unit call, which is the only kind a provider failure refunds.
      if (token && quota?.allowed && quota.units !== undefined && quota.units > 1) {
        unitsSpent = quota.units;
        unitsUserId = auth.userId;
      }
      if (claimed && quota?.allowed) {
        await noteSubmissionSpend(claimed.userId, claimed.submissionId, {
          aiUnits: quota.units ?? 1,
        });
      }
    }
    // The call is going ahead and a unit has been spent — tally which model it
    // was for the dashboard's cost breakdown. Best-effort and reporting-only:
    // recordAiModelUsage swallows its own failures and never blocks the call.
    if (token) {
      // The model the call actually goes to, which the free-tier switch above may
      // have changed from the one the browser asked for.
      const model = requestModel(forwardBody);
      if (model) await recordAiModelUsage(token, model);
    }
  }

  const keys = {
    gemini: process.env.GEMINI_API_KEY || process.env.API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    groq: process.env.GROQ_API_KEY,
    kimi: process.env.KIMI_API_KEY,
  };
  const policy: ResultPolicy = { isEvaluation, onFreeTier, rewriteAllowed, quota };
  const marking = isMarkingRun(req.body);
  // Every refusal is behind us, so a stream opened here only ever carries an answer.
  const stream = wantsProgress(headerValue(req.headers?.accept))
    ? openProgressStream(res, {
        marking,
        trim: (text) => {
          const { text: allowed } = trimForPlan({ text }, policy) as { text?: string };
          return allowed || null;
        },
      })
    : null;
  let result = await runAiProxy(forwardBody, keys, {
    timeoutMs: LONG_PROVIDER_TIMEOUT_MS,
    ...(stream ? { onText: stream.onText } : {}),
  }).catch((error: unknown) => {
    // A stream left open would hold the browser to the function's time limit.
    stream?.finish(500, { error: 'The AI service stopped unexpectedly.' });
    throw error;
  });
  // The marking was finished, and already shown, when the model failed or ran out of time on
  // the improved answer. That marking stands: marking again would cost the student another
  // wait and could give a different mark. The app offers the improved answer on its own.
  const finishedMarking = result.status === 200 ? null : stream?.marking();
  if (finishedMarking) {
    console.warn(`[gemini] improved answer lost (${result.status}); sent the marking without it`);
    result = { status: 200, body: { text: finishedMarking } };
  }
  if (result.status !== 200) {
    await refundIfSpent();
    if (unitsUserId && unitsSpent > 1) await refundAiQuotaUnits(unitsUserId, unitsSpent);
    // No answer came of this submit and its charges are given back, so a retry starts clean.
    await releaseClaimed();
  } else if (claimed) {
    // Kept raw. Every response, this one and any replay, is redacted for the caller's plan.
    await completeSubmission(claimed.userId, claimed.submissionId, result.body);
    claimed = null;
  }

  logTiming(req.body, requestModel(forwardBody), result.body, stream?.timing() ?? {});
  const body = resultForCaller(result.status, result.body, policy);
  if (stream) stream.finish(result.status, body);
  else res.status(result.status).json(body);
}
