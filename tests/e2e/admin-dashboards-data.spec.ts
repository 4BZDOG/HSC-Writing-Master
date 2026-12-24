import { test, expect, Page } from '@playwright/test';
import { AGREEMENT_VERSION, QUICK_START_VERSION } from '../../data/agreementVersion';
import { openHeaderTool } from './support/workspace';

/**
 * Admin dashboards with data in them, stubbed Supabase, supabase-chromium only
 * (dev server on port 3100, see playwright.config.ts).
 *
 * Until now the Usage, Billing and Course unlocks screens were only ever seen
 * empty, so their layouts with real rows were never checked. Every row below is
 * made up: no demo school, student or invoice here is a real one.
 *
 * What this guards:
 *  - The three dashboards render their rows, not just their empty states.
 *  - The widescreen card is wide (no narrow centred column at 1920px).
 *  - A registry model's spend is priced, so the engine table never reads $0.00.
 *  - On a live site the grant form starts empty. It used to start with `user`,
 *    a demo login, so a click on Grant could hit whichever real account had it.
 *  - Course unlock rows name the course, not its id.
 *  - Saving one limit leaves the AI usage page where it was, with whatever is typed
 *    elsewhere still in it. Each save used to swap the page for a loader and scroll to the top.
 *  - No AI usage table has to be scrolled sideways on a phone.
 */

const ADMIN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ADMIN = {
  id: ADMIN_ID,
  email: 'demo-admin@demo.invalid',
  role: 'admin',
  username: 'demo.admin',
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
};

const json = (body: unknown, status = 200) => ({
  status,
  headers: { 'content-type': 'application/json', ...CORS },
  body: JSON.stringify(body),
});

const authUserJson = (id: string, email: string) => ({
  id,
  aud: 'authenticated',
  role: 'authenticated',
  email,
  email_confirmed_at: '2026-01-01T00:00:00Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  identities: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const DAY_MS = 86_400_000;
const NOW = Date.now();
const iso = (offsetDays: number) => new Date(NOW + offsetDays * DAY_MS).toISOString();
const today = new Date(NOW).toISOString().slice(0, 10);

// Course ids are the bundled ones, so the course names resolve on screen.
const COURSE_EC = 'course-ec-01';
const COURSE_BIO = 'course-hsc-biology';

const USAGE_REPORT = [
  { username: 'demo.chen', role: 'student', day: today, calls: 14, limit: 5, override: 20 },
  { username: 'demo.bennett', role: 'teacher', day: today, calls: 69, limit: 200, override: null },
  { username: 'demo.admin', role: 'admin', day: today, calls: 9, limit: 500, override: null },
];

// Model strings must match services/aiModels.ts, or the engine table prices them at $0.00.
const MODEL_USAGE = [
  { model: 'gemini-3.1-pro-preview', day: today, calls: 238 },
  { model: 'claude-sonnet-4-6', day: today, calls: 119 },
  { model: 'gemini-3-flash-preview', day: today, calls: 357 },
];

const SCHOOLS = [
  {
    id: 'school-hills',
    name: 'Demo Hills High School',
    daily_ai_limit: 120,
    members: 46,
    used_today: 88,
    plan_status: 'active',
    plan_seats: 50,
    plan_period_end: iso(12),
    plan_cancel_at_period_end: false,
  },
  {
    id: 'school-coast',
    name: 'Demo Coast Secondary College',
    daily_ai_limit: null,
    members: 31,
    used_today: 14,
    plan_status: 'past_due',
    plan_seats: 40,
    plan_period_end: iso(-2),
    plan_cancel_at_period_end: false,
  },
];

const SEAT_MEASURES = {
  seats: 50,
  members: 46,
  active_users: 30,
  total_calls: 1800,
  calls_per_seat_per_day: 1.2,
  avg_calls_per_active_user_day: 5.1,
  p95_calls_per_user_day: 22,
  max_calls_per_user_day: 96,
  user_days_over_100: 0,
  seats_unused: 4,
};

const SUBSCRIPTIONS = [
  {
    id: 'sub_demo_plus_0001',
    status: 'active',
    plan: 'plus',
    seats: 1,
    current_period_end: iso(9),
    cancel_at_period_end: false,
    updated_at: iso(-1),
    last_event_at: iso(-2),
  },
  {
    id: 'sub_demo_school_01',
    status: 'past_due',
    plan: 'school',
    seats: 40,
    current_period_end: iso(-2),
    cancel_at_period_end: false,
    updated_at: iso(-8),
    last_event_at: iso(-8),
  },
];

const LICENCE_REQUESTS = [
  {
    id: 'request-demo-1',
    school_id: 'school-hills',
    seats: 10,
    billing_name: 'Finance Team',
    billing_email: 'finance@demo-hills.example',
    billing_address: {
      line1: '1 Example Road',
      city: 'Sample Hills',
      state: 'NSW',
      postcode: '2150',
    },
    abn: null,
    po_number: null,
    note: null,
    created_at: iso(-1),
    stripe_subscription_id: null,
    schools: { name: 'Demo Hills High School' },
  },
];

const INCIDENTS = [
  {
    id: 'incident-demo-1',
    kind: 'refund',
    user_id: 'user-demo-chen',
    school_id: null,
    subscription_ids: ['sub_demo_plus_0001'],
    detail: 'A full refund was issued through Stripe. The unlock should be revoked to match.',
    detected_at: iso(-2),
    schools: null,
  },
];

const UNLOCKS = [
  {
    id: 'unlock-demo-1',
    user_id: 'user-demo-chen',
    course_id: COURSE_EC,
    source: 'purchase',
    granted_at: iso(-3),
    expires_at: iso(362),
    revoked_at: null,
    profiles: { username: 'demo.chen', display_name: 'Chen Wei' },
  },
  {
    id: 'unlock-demo-2',
    user_id: 'user-demo-olivia',
    course_id: COURSE_BIO,
    source: 'grant',
    granted_at: iso(-20),
    expires_at: iso(10),
    revoked_at: null,
    profiles: { username: 'demo.olivia', display_name: null },
  },
];

const CATALOGUE = [
  { course_id: COURSE_EC, unlock_required: true },
  { course_id: COURSE_BIO, unlock_required: true },
];

type Reply = { status: number; headers: Record<string, string>; body: string };

const rpcBody = (name: string): Reply => {
  switch (name) {
    case 'get_ai_usage_report':
      return json(USAGE_REPORT);
    case 'get_ai_model_usage_report':
      return json(MODEL_USAGE);
    case 'get_ai_quota_status':
      return json({ used: 14, limit: 500, remaining: 486 });
    case 'list_schools':
      return json(SCHOOLS);
    case 'school_seat_usage':
      return json({
        days: 30,
        schools: SCHOOLS.map((s) => ({
          ...SEAT_MEASURES,
          id: s.id,
          name: s.name,
          seats: s.plan_seats,
          members: s.members,
        })),
        totals: SEAT_MEASURES,
      });
    case 'free_evaluation_limit':
      return json(5);
    case 'agreement_acceptance_report':
      return json([
        { username: 'demo.chen', role: 'student', accepted: true, accepted_at: iso(-1) },
        { username: 'demo.marcus', role: 'student', accepted: false, accepted_at: null },
      ]);
    case 'list_course_requests':
      return json([]);
    case 'get_signup_settings':
      return json({
        signups_enabled: true,
        allowed_email_domains: ['education.nsw.gov.au'],
        daily_signup_cap: 50,
        updated_at: iso(-1),
      });
    case 'my_course_unlocks':
    case 'withheld_sample_answers':
      return json([]);
    default:
      // A 204 leaves the RPC unset, which the client already treats as "not available".
      return { status: 204, headers: CORS, body: '' };
  }
};

const installStub = async (page: Page) => {
  await page.route('**://stub.supabase.test/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });

    if (url.pathname.endsWith('/auth/v1/token')) {
      return route.fulfill(
        json({
          access_token: `stub-access-${ADMIN.id}`,
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          refresh_token: 'stub-refresh',
          user: authUserJson(ADMIN.id, ADMIN.email),
        })
      );
    }
    if (url.pathname.endsWith('/auth/v1/user')) {
      return route.fulfill(json(authUserJson(ADMIN.id, ADMIN.email)));
    }
    if (url.pathname.endsWith('/auth/v1/logout')) {
      return route.fulfill({ status: 204, headers: CORS });
    }

    const match = url.pathname.match(/\/rest\/v1\/(rpc\/)?([a-z_]+)/);
    if (!match) return route.fulfill(json({ error: `Unstubbed: ${url.pathname}` }, 500));
    const isRpc = Boolean(match[1]);
    const name = match[2];

    if (isRpc) return route.fulfill(rpcBody(name));

    switch (name) {
      case 'profiles':
        if (method === 'PATCH') return route.fulfill({ status: 204, headers: CORS });
        return route.fulfill(
          json({
            username: ADMIN.username,
            display_name: 'Ms Bennett (Demo)',
            role: ADMIN.role,
            preferences: {},
            stats: {},
            agreement_version: AGREEMENT_VERSION,
            agreement_accepted_at: new Date().toISOString(),
            agreement_audience: 'teacher',
            quick_start_seen_version: QUICK_START_VERSION,
          })
        );
      case 'subscriptions':
        return route.fulfill(json(SUBSCRIPTIONS));
      case 'stripe_events':
        return route.fulfill(json([]));
      case 'licence_requests':
        return route.fulfill(json(LICENCE_REQUESTS));
      case 'billing_incidents':
        return route.fulfill(json(INCIDENTS));
      case 'course_unlocks':
        return route.fulfill(json(UNLOCKS));
      case 'course_catalogue':
        return route.fulfill(json(CATALOGUE));
      case 'ai_quota_limits':
        return route.fulfill(
          json([
            { role: 'admin', daily_limit: 500 },
            { role: 'teacher', daily_limit: 200 },
            { role: 'student', daily_limit: 5 },
            { role: 'parent', daily_limit: 5 },
          ])
        );
      default:
        return route.fulfill(json([]));
    }
  });
};

/**
 * Sign in as the stubbed admin. The first-run prompt offers the bundled
 * syllabuses; taking that offer gives the course pickers real course names.
 */
const login = async (page: Page) => {
  await page.goto('/');
  await page.fill('#username', ADMIN.email);
  await page.fill('#password', 'stub-password');
  await page.getByRole('button', { name: /sign in/i }).click();

  const importPrompt = page.getByRole('dialog', { name: /add syllabuses/i });
  await importPrompt.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {
    /* Already dismissed, or a build that doesn't offer it. */
  });
  if (await importPrompt.count()) {
    const addAll = importPrompt.getByRole('button', { name: /add \d+ syllabus/i });
    if (await addAll.count()) {
      await addAll.first().click();
    } else {
      await importPrompt.getByRole('button', { name: /skip for now/i }).click();
    }
    await expect(importPrompt).toHaveCount(0, { timeout: 15_000 });
  }
};

test.describe('Admin dashboards with data (stubbed Supabase)', () => {
  test.setTimeout(90_000);

  test.describe('at widescreen', () => {
    test.use({ viewport: { width: 1920, height: 1000 } });

    test('Billing overview shows its rows on a wide card', async ({ page }) => {
      await installStub(page);
      await login(page);
      await openHeaderTool(page, /billing overview/i);

      // The purchase-order request waiting for an approval decision.
      await expect(page.getByText('Finance Team', { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText('Full refund', { exact: true })).toBeVisible();

      // Widescreen first: the card should use the room, not sit as a narrow column.
      const card = page.locator('div.clip-stable').first();
      const box = await card.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(1000);
    });

    test('AI usage prices every engine row', async ({ page }) => {
      await installStub(page);
      await login(page);
      await openHeaderTool(page, /ai usage dashboard/i);

      const row = page.getByRole('row', { name: /Gemini 3\.1 Pro/ }).first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      await expect(row).not.toContainText('$0.00');
      await expect(page.getByRole('row', { name: /Claude Sonnet 4\.6/ }).first()).not.toContainText(
        '$0.00'
      );

      const card = page.locator('div.clip-stable').first();
      expect((await card.boundingBox())?.width ?? 0).toBeGreaterThan(1000);
    });

    test('AI usage keeps its place and unsaved edits when one limit is saved', async ({ page }) => {
      await installStub(page);
      await login(page);
      await openHeaderTool(page, /ai usage dashboard/i);

      const pool = page.getByLabel('Pooled daily limit for Demo Hills High School');
      await expect(pool).toBeVisible({ timeout: 20_000 });
      await page.getByLabel('Students daily limit').fill('75');
      await pool.fill('900');
      await pool.scrollIntoViewIfNeeded();
      const before = await pool.boundingBox();

      const reread = page.waitForResponse(/rpc\/get_ai_usage_report/);
      const save = page.getByLabel('Set pooled limit for Demo Hills High School');
      await save.click();
      await reread;
      await expect(page.getByRole('button', { name: 'Refresh', exact: true })).not.toHaveAttribute(
        'aria-busy',
        'true'
      );

      expect(Math.abs((await pool.boundingBox())!.y - before!.y)).toBeLessThan(4);
      await expect(save).toBeFocused();
      await expect(page.getByLabel('Students daily limit')).toHaveValue('75');
    });

    test('Course unlocks name the course and start the grant form empty on a live site', async ({
      page,
    }) => {
      await installStub(page);
      await login(page);
      await openHeaderTool(page, /course unlocks/i);

      await page
        .getByRole('tab', { name: 'Unlocks', exact: true })
        .or(page.getByRole('button', { name: 'Unlocks', exact: true }))
        .first()
        .click();

      const grantUsername = page.getByRole('textbox', { name: /^Username/ }).first();
      await expect(grantUsername).toHaveValue('');
      await expect(page.getByRole('cell', { name: 'Enterprise Computing' }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByRole('cell', { name: COURSE_EC })).toHaveCount(0);
    });
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('AI usage fits the screen, with nothing to scroll sideways', async ({ page }) => {
      await installStub(page);
      await login(page);
      await openHeaderTool(page, /ai usage dashboard/i);
      await expect(page.getByLabel('Pooled daily limit for Demo Hills High School')).toBeVisible({
        timeout: 20_000,
      });

      const card = page.locator('div.clip-stable').first();
      const tooWide = await card.evaluate((root) => {
        const edge = root.getBoundingClientRect().right;
        return [...root.querySelectorAll('table, input, select, button')]
          .filter((el) => el.getClientRects().length > 0)
          .filter((el) => el.getBoundingClientRect().right > edge)
          .map((el) => el.getAttribute('aria-label') ?? el.textContent?.slice(0, 40));
      });
      expect(tooWide).toEqual([]);
      const scrollers = await card.evaluate((root) =>
        [...root.querySelectorAll('table')]
          .map((table) => table.parentElement!)
          .filter((box) => box.scrollWidth > box.clientWidth + 1)
          .map((box) => box.textContent?.slice(0, 40))
      );
      expect(scrollers).toEqual([]);
    });
  });
});
