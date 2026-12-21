import { pathToFileURL } from 'node:url';

/**
 * Opt-in smoke for a dedicated student and a monthly Stripe sandbox offer.
 * Read account state and billing configuration without starting a purchase.
 */
export async function checkHostedPilot(env = process.env, request = fetch) {
  const required = [
    'PILOT_URL',
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'PILOT_STUDENT_EMAIL',
    'PILOT_STUDENT_PASSWORD',
    'STRIPE_SECRET_KEY',
    'STRIPE_PLUS_MONTHLY_PRICE_ID',
  ];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing pilot settings: ${missing.join(', ')}.`);

  const site = new URL(env.PILOT_URL);
  const database = new URL(env.SUPABASE_URL);
  if (
    site.protocol !== 'https:' ||
    database.protocol !== 'https:' ||
    !database.hostname.endsWith('.supabase.co')
  ) {
    throw new Error('Use HTTPS for the pilot site and the hosted Supabase project.');
  }
  if (!/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY)) {
    throw new Error('Provide a Stripe sandbox key for the pilot.');
  }
  const priceId = env.STRIPE_PLUS_MONTHLY_PRICE_ID;
  if (!/^price_[A-Za-z0-9_]+$/.test(priceId))
    throw new Error('Provide the sandbox monthly price ID.');

  const call = (url, options) =>
    request(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  const checkedJson = async (response, label) => {
    if (!response.ok) throw new Error(`${label} failed (HTTP ${response.status}).`);
    return response.json();
  };

  const price = await checkedJson(
    await call(`https://api.stripe.com/v1/prices/${priceId}`, {
      headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
    }),
    'Stripe sandbox lookup'
  );
  if (
    price.livemode !== false ||
    !price.active ||
    price.currency !== 'aud' ||
    price.recurring?.interval !== 'month' ||
    price.recurring.interval_count !== 1 ||
    price.recurring.usage_type === 'metered' ||
    !Number.isSafeInteger(price.unit_amount)
  ) {
    throw new Error('The pilot requires an active flat-rate monthly AUD sandbox price.');
  }
  const publicPrices = await checkedJson(
    await call(new URL('/api/prices', site)),
    'Hosted price feed'
  );
  const offer = publicPrices.prices?.plusMonthly;
  if (
    offer?.currency !== 'aud' ||
    offer.interval !== 'month' ||
    offer.amount !== price.unit_amount / 100
  ) {
    throw new Error('The hosted monthly Plus offer does not match the sandbox price.');
  }

  const webhook = await call(new URL('/api/stripe-webhook', site), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (
    webhook.status !== 400 ||
    (await webhook.json()).error !== 'Missing stripe-signature header.'
  ) {
    throw new Error('The hosted Stripe webhook did not confirm its signature check.');
  }

  const session = await checkedJson(
    await call(new URL('/auth/v1/token?grant_type=password', database), {
      method: 'POST',
      headers: { apikey: env.SUPABASE_ANON_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: env.PILOT_STUDENT_EMAIL,
        password: env.PILOT_STUDENT_PASSWORD,
      }),
    }),
    'Pilot student sign-in'
  );
  if (!session.access_token || !session.user?.id || !session.user.email_confirmed_at) {
    throw new Error('Use a confirmed dedicated student account.');
  }
  const headers = {
    apikey: env.SUPABASE_ANON_KEY,
    Authorization: `Bearer ${session.access_token}`,
  };
  const profileUrl = new URL('/rest/v1/profiles', database);
  profileUrl.searchParams.set('id', `eq.${session.user.id}`);
  profileUrl.searchParams.set('select', 'role');
  const profiles = await checkedJson(await call(profileUrl, { headers }), 'Pilot student profile');
  if (profiles.length !== 1 || profiles[0].role !== 'student') {
    throw new Error('The pilot account must have the student role.');
  }
  const preferencesUrl = new URL('/rest/v1/student_subject_preferences', database);
  preferencesUrl.searchParams.set('user_id', `eq.${session.user.id}`);
  preferencesUrl.searchParams.set('select', 'course_ids');
  await checkedJson(await call(preferencesUrl, { headers }), 'Student subject preferences');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await checkHostedPilot();
    console.log(
      'Pilot readiness passed for the confirmed student, subject preferences, sandbox price and webhook.'
    );
  } catch (error) {
    // This runner uses fixed diagnostic text. Fetch and JSON exceptions can
    // include response content, so keep their details out of terminal logs.
    console.error(
      error instanceof TypeError || error instanceof SyntaxError || error instanceof DOMException
        ? 'Pilot readiness failed while reading a service response.'
        : error.message
    );
    process.exitCode = 1;
  }
}
