/**
 * POST /api/create-checkout
 *
 * Creates a Stripe Checkout Session for the authenticated user and returns
 * the URL to redirect them to. The user's Supabase ID is stored as
 * `client_reference_id` so the webhook can link the payment to the profile.
 *
 * Body: { priceId: string, returnUrl?: string, seats?: number, beneficiaryUserId?: string }
 * Returns: { url: string } on success, or { error: string }.
 *
 * `beneficiaryUserId` makes this a GUARDIAN purchase (schema §31). The caller must be a
 * parent linked to that student, and the price must be a Plus price. The parent is the
 * Stripe customer and pays; the session's metadata names the student, and the webhook
 * writes the plan to the student. The student's own live-plan check applies, not the
 * parent's. A parent who names no student is refused (`guardian_needs_beneficiary`).
 * Refusals carry a `code`: not_a_guardian (403), guardian_plus_only (400),
 * beneficiary_has_plan (409).
 *
 * `returnUrl` is the page Stripe should redirect back to — the client sends
 * its own base URL because the Origin header loses the base path on sub-path
 * hosting (see resolveReturnBase). Validated same-origin server-side.
 *
 * `seats` (clamped to SCHOOL_SEAT_LIMITS, 5–1000) is honoured ONLY for the
 * school licence price (STRIPE_SCHOOL_PRICE_ID) — individual Plus prices
 * always check out with quantity 1 regardless of what the client sends.
 * School licences are also refused unless the buyer is a teacher or admin AND
 * is attached to a school — a licence with no school to attach to would cover
 * only the buyer, at N seats' price. A school that already holds a live licence
 * refuses a second one, whichever member asks (409, `code: school_licence_held`).
 *
 * A lookup that ERRORS refuses the purchase (503) before any session exists. The
 * exception is a column the schema has not added yet: that is treated as "nothing
 * to check", so a database that has not re-applied §13 behaves as it did before.
 *
 * A personal subscription that is `incomplete` (its first payment is waiting on the
 * customer's bank) holds a new purchase only inside the 3-D Secure window after its last
 * write (INCOMPLETE_HOLD_MS). Outside it, the customer may buy again. A school licence in
 * that state does not hold, because the buyer's own guard covers the personal row.
 *
 * One open checkout per user. The session created here replaces the one recorded for
 * the user, which is expired (api/_lib/openCheckout.ts). Sessions expire 31 to 36
 * minutes after creation, not after Stripe's 24-hour default. A double tap returns the same
 * session. A refused session is expired and never returned.
 *
 * Test-mode fallback: when Stripe is unconfigured the endpoint returns a
 * mock URL pointing to /#/upgrade-test so the client flow can be exercised
 * end-to-end without a real Stripe account.
 */
import {
  configuredPrices,
  getStripe,
  getSupabaseAdmin,
  isStripeConfigured,
  isStripeMisconfigured,
  resolveReturnBase,
  STRIPE_MISCONFIGURED_ERROR,
} from './_lib/stripe.js';
import { SCHOOL_SEAT_LIMITS } from './_lib/entitlements.js';
import { verifyRequestAuth } from './_lib/auth.js';
import { corsHeadersFor } from './_lib/cors.js';
import { isMissingColumnError } from './_lib/stripeLedger.js';
import {
  checkoutRequestKey,
  expireDisplacedCheckout,
  holdsPurchase,
  HELD_STATUSES,
  isIdempotencyConflict,
  isLiveStatus,
  type PurchaseRow,
  releaseCheckout,
  swapOpenCheckout,
} from './_lib/openCheckout.js';
import {
  BENEFICIARY_HAS_PLAN_MESSAGE,
  BENEFICIARY_PURCHASE_PENDING_MESSAGE,
  GUARDIAN_NEEDS_BENEFICIARY_MESSAGE,
  guardianPurchaseRefusal,
  type GuardianRefusal,
  NOT_A_GUARDIAN_MESSAGE,
} from './_lib/guardianPurchase.js';

/** A canonical UUID, as Supabase writes profile ids. Anything else is not a student. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LOOKUP_FAILED =
  'We could not check your account just now, so no purchase was started. Please try again in a few minutes.';
/**
 * Sent with every LOOKUP_FAILED 503. It tells the client this is a retryable
 * refusal about the account, not a fault in billing, so it shows the sentence
 * above instead of the generic "unavailable" one.
 */
const LOOKUP_FAILED_CODE = 'account_lookup_failed';

const ALREADY_SUBSCRIBED =
  'You already have an active subscription. Use “Manage subscription” to change your plan or seats.';

/**
 * A purchase whose first payment is still waiting on the customer's bank (Stripe's
 * `incomplete`), inside the window where it can still be approved. The customer is
 * told how to finish it, and when a new attempt is allowed.
 */
const PURCHASE_PENDING =
  'A previous purchase on your account is still waiting for your bank to confirm the payment. ' +
  'Finish it or cancel it from your bank’s prompt. If nothing happens within an hour, you can ' +
  'start again.';

const SCHOOL_LICENCE_HELD =
  'Your school already has a School licence. Ask whoever bought it to add seats through ' +
  '“Manage subscription”, or contact us if you need it moved.';

const CHECKOUT_STARTING =
  'Your checkout is still being prepared. Please wait a minute, then try again.';

interface RequestLike {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}
interface ResponseLike {
  status: (code: number) => ResponseLike;
  json: (data: unknown) => void;
  setHeader?: (name: string, value: string) => void;
  end?: () => void;
}

const headerValue = (raw: string | string[] | undefined): string | undefined =>
  Array.isArray(raw) ? raw[0] : raw;

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  // Opt-in CORS for split hosting (static frontend elsewhere, API here). The
  // client posts billing to `${VITE_API_BASE_URL}${path}`, so on a split-host
  // deployment this POST carries Authorization + Content-Type and the browser
  // fires an OPTIONS preflight first — which we must answer here or the whole
  // checkout is blocked before it runs. No ALLOWED_ORIGIN configured → no CORS
  // headers → same-origin only, byte-identical to before.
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

  const auth = await verifyRequestAuth(headerValue(req.headers?.authorization));
  if (!auth.ok) {
    res.status(auth.status ?? 401).json({ error: auth.error ?? 'Unauthorized.' });
    return;
  }

  const body = req.body as
    | { priceId?: string; returnUrl?: string; seats?: number; beneficiaryUserId?: unknown }
    | undefined;
  const priceId = body?.priceId;
  if (!priceId || typeof priceId !== 'string') {
    res.status(400).json({ error: 'Missing or invalid priceId.' });
    return;
  }

  // A parent or guardian buying Plus for a linked child (schema §31). Absent means the
  // caller buys for themselves, as before.
  const rawBeneficiary = body?.beneficiaryUserId;
  let beneficiaryUserId: string | undefined;
  if (rawBeneficiary !== undefined && rawBeneficiary !== null) {
    if (typeof rawBeneficiary !== 'string' || !UUID.test(rawBeneficiary)) {
      res.status(400).json({ error: 'Invalid beneficiaryUserId.' });
      return;
    }
    beneficiaryUserId = rawBeneficiary;
  }

  if (!auth.userId) {
    res.status(401).json({ error: 'User identity required to create a checkout session.' });
    return;
  }

  const returnBase = resolveReturnBase(
    headerValue(req.headers?.origin),
    headerValue(req.headers?.referer),
    body?.returnUrl
  );

  // Prices published to the browser but no server key: the caller clicked a
  // real Upgrade button, so answer with the reason rather than a mock URL they
  // will follow into a page that does not exist. The client surfaces this
  // message directly (see postBilling in services/entitlements.ts).
  if (isStripeMisconfigured()) {
    console.error('[create-checkout]', STRIPE_MISCONFIGURED_ERROR);
    res.status(503).json({ error: STRIPE_MISCONFIGURED_ERROR });
    return;
  }

  if (!isStripeConfigured()) {
    // Test-mode: return a fake URL so the client redirect logic can be verified.
    res.status(200).json({
      url: `${returnBase}#/upgrade-test?price=${encodeURIComponent(priceId)}`,
      test: true,
    });
    return;
  }

  // Only prices this deployment actually sells may be checked out. Without
  // this the client could name ANY price in the Stripe account — including
  // ones priceToPlan doesn't recognise, which take the customer's money and
  // grant them nothing (the webhook would resolve the plan to 'free').
  const sellablePrices = configuredPrices();
  const priceCount = Object.keys(sellablePrices).length;
  if (priceCount === 0) {
    console.error('[create-checkout] Stripe is configured but no price IDs are set.');
    res.status(501).json({ error: 'No plans are available for purchase yet.' });
    return;
  }
  if (!sellablePrices[priceId]) {
    res.status(400).json({ error: 'Unknown plan. Please refresh and try again.' });
    return;
  }

  const stripe = getStripe()!;

  try {
    // Reuse the user's existing Stripe customer if they've checked out before.
    // Without this every checkout creates a NEW customer, and the billing
    // portal (which looks up the stored customer id) loses sight of older
    // subscriptions.
    let existingCustomerId: string | undefined;
    let customerEmail: string | undefined;
    const supabase = getSupabaseAdmin();
    if (beneficiaryUserId && !supabase) {
      // With no database there is no link to show, so a purchase for someone else's child
      // is refused rather than started on trust.
      res.status(403).json({ code: 'not_a_guardian', error: NOT_A_GUARDIAN_MESSAGE });
      return;
    }
    if (supabase) {
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('stripe_customer_id, role, school_id')
        .eq('id', auth.userId)
        .maybeSingle();
      if (profileError && !isMissingColumnError(profileError)) {
        // Without the profile we cannot tell who is buying, or whether they
        // already have a customer to reuse. Refuse rather than guess.
        console.error('[create-checkout] profile lookup failed:', profileError.message);
        res.status(503).json({ code: LOOKUP_FAILED_CODE, error: LOOKUP_FAILED });
        return;
      }
      if (profileError) {
        // Billing columns not re-applied yet: carry on exactly as before.
        console.warn(
          '[create-checkout] profiles billing columns missing (schema §13 not re-applied).'
        );
      }
      if (profile?.stripe_customer_id) existingCustomerId = profile.stripe_customer_id;

      // A parent or guardian buys Plus for a linked child (schema §31). The parent is the
      // Stripe customer, so the card is theirs; the plan is the child's. The parent's own
      // duplicate guard below does not apply, because a parent may pay for several children.
      // The child's live-plan check, and the open-checkout slot keyed by the child (further
      // down), do.
      if (beneficiaryUserId) {
        let refusal: GuardianRefusal | null;
        try {
          refusal = await guardianPurchaseRefusal(supabase, {
            guardianId: auth.userId,
            beneficiaryId: beneficiaryUserId,
            guardianRole: profile?.role,
            isPlusPrice: sellablePrices[priceId] === 'plus',
          });
        } catch (e) {
          console.error(
            '[create-checkout] guardian link lookup failed:',
            e instanceof Error ? e.message : 'unknown error'
          );
          res.status(503).json({ code: LOOKUP_FAILED_CODE, error: LOOKUP_FAILED });
          return;
        }
        if (refusal) {
          res.status(refusal.status).json({ code: refusal.code, error: refusal.error });
          return;
        }
      } else if (profile?.role === 'parent') {
        // A parent has no plan of their own to buy here: they buy for a child.
        res.status(400).json({
          code: 'guardian_needs_beneficiary',
          error: GUARDIAN_NEEDS_BENEFICIARY_MESSAGE,
        });
        return;
      }

      // A school licence grants the plan to EVERY member of the buyer's
      // school, so buying one is a staff action. The client only shows the
      // seat picker to teachers/admins; enforce the same rule here rather
      // than trusting that. (Skipped when Supabase is unconfigured — there is
      // no role to check, matching the auth gate's mock-mode parity.)
      if (sellablePrices[priceId] === 'school' && !['teacher', 'admin'].includes(profile?.role)) {
        // `code` lets the client tell this refusal apart from a 403 that means
        // the request itself was wrong. A student who reaches this point has a
        // sentence to read, not a billing outage to report.
        res.status(403).json({
          code: 'school_role_required',
          error: 'School licences are purchased by a teacher or admin account.',
        });
        return;
      }

      if (!beneficiaryUserId) {
        // Refuse a second concurrent subscription. Checkout reuses the Stripe
        // CUSTOMER (above) but Stripe itself is happy to open a second, parallel
        // subscription on that customer — and nothing downstream stops it:
        // resolve_stripe_plan simply picks the newest row, so the older
        // subscription keeps billing silently while the customer is charged
        // twice. A user who is already subscribed can reach this endpoint any
        // number of ways — a teacher re-opening the modal to top up seats, a
        // `cancel_at_period_end` user who still holds the plan, or anyone who
        // clicks Upgrade a second time — so the guard lives here on the server
        // rather than in the UI. `past_due` counts as active: Stripe is still
        // retrying that charge (see the webhook's grace-period rule), so the
        // plan is live and a fresh checkout would double-bill.
        //
        // Plan CHANGES (upgrade/downgrade, add seats) go through the billing
        // portal by design — this is only a duplicate-purchase guard, not an
        // in-app switcher. Applies to both Plus and School because it keys on
        // the user, before the price is inspected.
        // Read every row that could hold, then decide here: an `incomplete` row holds only
        // inside its 3-D Secure window (holdsPurchase), and that depends on its own
        // timestamp, which a status filter cannot express. No limit: a cap could hide a live
        // row behind older pending ones, and a user has only a handful of rows.
        const { data: heldRows, error: existingSubError } = await supabase
          .from('subscriptions')
          .select('id, status, last_event_at, updated_at')
          .eq('user_id', auth.userId)
          .in('status', [...HELD_STATUSES]);
        // Fail closed: a lookup that errored says nothing about whether the user
        // is already subscribed, and a guard that cannot see is no guard.
        if (existingSubError) {
          console.error('[create-checkout] subscription lookup failed:', existingSubError.message);
          res.status(503).json({ code: LOOKUP_FAILED_CODE, error: LOOKUP_FAILED });
          return;
        }
        const now = Date.now();
        const holding = ((heldRows ?? []) as PurchaseRow[]).filter((row) =>
          holdsPurchase(row, now)
        );
        if (holding.length > 0) {
          // A live subscription takes precedence over a pending one in the wording.
          const live = holding.some((row) => isLiveStatus(row.status));
          res
            .status(409)
            .json(
              live
                ? { error: ALREADY_SUBSCRIBED }
                : { code: 'purchase_pending', error: PURCHASE_PENDING }
            );
          return;
        }

        // A licence with no school to attach to grants the plan to the buyer and
        // nobody else. The webhook already handles that case — it stamps the
        // purchaser's profile and logs a warning — but a warning in a server log
        // is not a refund: the buyer has paid for N seats, one of which does
        // anything, and nothing in the app tells them. The school row is not
        // back-filled either, so an admin assigning their school afterwards does
        // not rescue the licence until the subscription next updates.
        //
        // So it is refused before any money moves, with the step that fixes it.
        // The upgrade panel already warns ("make sure your school is set up, and
        // you're in it") — this is the same rule, enforced where it can hold.
        //
        // AFTER the duplicate guard deliberately: a buyer who is already
        // subscribed should be told that first, because it is the stronger
        // answer — they should not be buying at all, school or no school.
        if (sellablePrices[priceId] === 'school' && !profile?.school_id) {
          res.status(400).json({
            error:
              'Your account is not attached to a school yet, so a licence would only cover you. ' +
              'Ask an admin to add you to your school (Admin → Schools), then buy the seats.',
          });
          return;
        }

        // One licence per school. The guard above is per person, so two teachers at
        // the same school would each pass it and each buy a licence: both are charged,
        // and the webhook writes whichever event arrives last onto
        // schools.stripe_subscription_id, leaving one licence paid for and invisible.
        // A licence that is still being paid for holds the school. A cancelled or
        // unpaid one does not, so the school can buy again. Plus is never checked here.
        if (sellablePrices[priceId] === 'school') {
          const { data: school, error: schoolError } = await supabase
            .from('schools')
            .select('stripe_subscription_id, plan_status')
            .eq('id', profile?.school_id)
            .maybeSingle();
          if (schoolError && !isMissingColumnError(schoolError)) {
            console.error('[create-checkout] school licence lookup failed:', schoolError.message);
            res.status(503).json({ code: LOOKUP_FAILED_CODE, error: LOOKUP_FAILED });
            return;
          }
          if (schoolError) {
            // Licence columns not re-applied yet: there is nothing to hold, so carry on as before.
            console.warn(
              '[create-checkout] schools licence columns missing (schema §13 not re-applied) — ' +
                'cannot check for an existing licence.'
            );
          } else if (school?.stripe_subscription_id && isLiveStatus(school.plan_status)) {
            // Only a live licence holds the school. An `incomplete` one does not: schools carry
            // no timestamp to apply the window to, and the buyer's own guard above already
            // covers that subscription's row for the window.
            res.status(409).json({
              code: 'school_licence_held',
              error: SCHOOL_LICENCE_HELD,
            });
            return;
          }
        }
      }

      // First checkout for this user: prefill their account email so the new
      // Stripe customer is identifiable and receipts / failed-payment recovery
      // emails reach the right inbox. Best-effort — checkout works without it.
      if (!existingCustomerId) {
        try {
          const { data } = await supabase.auth.admin.getUserById(auth.userId);
          customerEmail = data?.user?.email ?? undefined;
        } catch {
          /* prefill only */
        }
      }
    }

    // Seat quantity applies only to the school licence price; everything else
    // is an individual subscription and always bills one seat. The bounds must
    // match SCHOOL_SEAT_LIMITS in services/entitlements.ts — the seat picker
    // won't go below 5, and a server that quietly accepted 1 would sell a
    // whole-school licence for one seat's money to anyone posting directly.
    const isSchoolPrice = sellablePrices[priceId] === 'school';
    const seats = isSchoolPrice
      ? Math.min(
          SCHOOL_SEAT_LIMITS.max,
          Math.max(
            SCHOOL_SEAT_LIMITS.min,
            Math.trunc(Number(body?.seats ?? SCHOOL_SEAT_LIMITS.min)) || SCHOOL_SEAT_LIMITS.min
          )
        )
      : 1;

    // Stripe only COMPUTES and ADDS tax (GST for AUD sales) when
    // `automatic_tax` is enabled on the Checkout Session itself — configuring
    // "Stripe Tax" in the dashboard alone does nothing for Checkout. Without
    // this key set the customer is charged the GST-exclusive price and the ABN
    // gathered by `tax_id_collection` below is collected but never acted on, so
    // GST is under-collected on every sale.
    //
    // It is opt-in (default off) because Stripe THROWS when automatic_tax is
    // enabled on an account that has no configured origin address — so turning
    // it on unconditionally would break checkout for every deployment that has
    // not first set an origin address in the Stripe Dashboard. The operator
    // flips STRIPE_AUTOMATIC_TAX=true only once that dashboard configuration is
    // in place (see docs/stripesetup.md). When on, Stripe applies tax to the
    // configured prices per the account's tax settings — whether those prices
    // are treated as tax-inclusive or tax-exclusive is an account/price setting
    // the operator reconciles, not something this flag decides.
    const automaticTaxEnabled = process.env.STRIPE_AUTOMATIC_TAX === 'true';

    // Same user, plan, seats and five-minute window: Stripe returns the same session, so
    // a double tap cannot create one session and then expire it for the second (see
    // api/_lib/openCheckout.ts). expires_at keeps a forgotten tab payable for minutes,
    // not the day Stripe allows by default.
    const request = checkoutRequestKey({
      userId: auth.userId,
      priceId,
      seats,
      returnBase,
      customerRef: existingCustomerId ?? 'new',
      beneficiaryId: beneficiaryUserId,
    });

    // A guardian purchase names both people. The parent is the customer and the client
    // reference; the student is the plan's holder, read by the webhook and the sync.
    const guardianMetadata =
      beneficiaryUserId && auth.userId
        ? { supabase_user_id: auth.userId, beneficiary_user_id: beneficiaryUserId }
        : undefined;

    let session: { id: string; url: string | null };
    try {
      session = await stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          payment_method_types: ['card'],
          line_items: [{ price: priceId, quantity: seats }],
          success_url: `${returnBase}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${returnBase}?checkout=cancelled`,
          client_reference_id: auth.userId ?? undefined,
          ...(guardianMetadata ? { metadata: guardianMetadata } : {}),
          ...(automaticTaxEnabled ? { automatic_tax: { enabled: true } } : {}),
          ...(existingCustomerId
            ? { customer: existingCustomerId }
            : customerEmail
              ? { customer_email: customerEmail }
              : {}),
          // Stamp the Supabase user onto the subscription itself: webhook events
          // (customer.subscription.created) can arrive BEFORE checkout.completed
          // links the customer id to the profile, and without this metadata the
          // subscription handler would find no profile and silently drop the plan.
          subscription_data: { metadata: guardianMetadata ?? { supabase_user_id: auth.userId } },
          allow_promotion_codes: true,
          // With automatic tax on, Stripe needs a reliable location to pick the
          // right rate, so it recommends REQUIRING the billing address rather than
          // leaning on 'auto' (which only asks when it thinks it must). Off the tax
          // path, keep 'auto' so a plain card purchase isn't made to type an
          // address it doesn't need.
          billing_address_collection: automaticTaxEnabled ? 'required' : 'auto',
          tax_id_collection: { enabled: true },
          expires_at: request.expiresAt,
        },
        { idempotencyKey: request.idempotencyKey }
      );
    } catch (e) {
      if (isIdempotencyConflict(e)) {
        // The same request is still in flight in another invocation. That invocation
        // returns the session to the customer, so this one steps aside.
        console.warn('[create-checkout] an identical checkout request is still in flight.');
        res.status(409).json({ code: 'checkout_starting', error: CHECKOUT_STARTING });
        return;
      }
      throw e;
    }

    // One open checkout per user (monetisation review §21). The new session is recorded,
    // and the one it displaces is expired, BEFORE the URL leaves this function. If the
    // record cannot be written, the new session is released and nothing is handed out.
    // A guardian purchase is recorded against the STUDENT, because the plan it buys is
    // theirs: one open purchase per child, whichever parent makes it.
    if (supabase) {
      let swap;
      try {
        swap = await swapOpenCheckout(supabase, beneficiaryUserId ?? auth.userId, session.id);
      } catch (e) {
        console.error(
          '[create-checkout] could not record the open checkout:',
          e instanceof Error ? e.message : 'unknown error'
        );
        await releaseCheckout(stripe, session.id);
        res.status(503).json({ error: LOOKUP_FAILED });
        return;
      }
      if (swap.recorded && swap.previous && swap.previous !== session.id) {
        const displaced = await expireDisplacedCheckout(stripe, swap.previous, supabase);
        if (displaced.held) {
          // The earlier session was paid, and its subscription is still held. The
          // duplicate guard would have refused this too, had the webhook already run.
          await releaseCheckout(stripe, session.id);
          if (beneficiaryUserId) {
            res.status(409).json({
              code: 'beneficiary_has_plan',
              error:
                displaced.status === 'incomplete'
                  ? BENEFICIARY_PURCHASE_PENDING_MESSAGE
                  : BENEFICIARY_HAS_PLAN_MESSAGE,
            });
            return;
          }
          res
            .status(409)
            .json(
              displaced.status === 'incomplete'
                ? { code: 'purchase_pending', error: PURCHASE_PENDING }
                : { error: ALREADY_SUBSCRIBED }
            );
          return;
        }
      }
    }

    res.status(200).json({ url: session.url });
  } catch (e) {
    // Log the detail, return a generic message: raw Stripe errors quote
    // account/price internals that shouldn't reach an end user's browser.
    console.error(
      '[create-checkout]',
      e instanceof Error ? e.message : 'Stripe session creation failed.'
    );
    res.status(500).json({ error: 'Could not start checkout. Please try again.' });
  }
}
