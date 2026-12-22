import { test, expect, type BrowserContext, type Page } from '@playwright/test';
// Imported from data/agreementVersion.ts, not the content files (see contribution-loop.spec.ts).
import { AGREEMENT_VERSION, QUICK_START_VERSION } from '../../data/agreementVersion';

/**
 * Signed-in student onboarding and saved subject choices — runs ONLY in the
 * `supabase-chromium` project (Supabase-configured dev server on port 3100).
 *
 * The hosted pilot (projectDocs/GO-LIVE.md, "Hosted student pilot") needs a live
 * run with a confirmed student. This spec covers the client side of the same
 * acceptance criteria against a stateful stub, so a regression shows up in CI:
 *
 * - a signed-in student with no saved subjects is offered onboarding;
 * - choosing subjects writes `student_subject_preferences` for that account;
 * - a second browser (a fresh context, so no local copy) opens onboarding no
 *   more, and shows the saved choices under "My subjects".
 *
 * The database side (RLS on `student_subject_preferences`) is covered by
 * supabase/tests/student_subject_preferences_tests.sql via `npm run test:rls`.
 */

const STUDENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STUDENT_EMAIL = 'pilot-student@example.test';
const COURSE_UUID = 'c0000000-0000-4000-8000-000000000001';
const COURSE_LEGACY_ID = 'course-e2e-1';
const COURSE_NAME = 'E2E Course';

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

interface SubjectRow {
  user_id?: string;
  course_ids: string[];
  primary_course_id: string | null;
}

/** The account's server state, shared by every browser context the test opens. */
interface AccountStore {
  subjects: SubjectRow | null;
  /** Upserts received, so a test can assert what the app sent. */
  writes: SubjectRow[];
  /** When set, the next subject upsert fails with this status. */
  failNextWrite: number | null;
}

// One approved question, so the course counts as available and can be chosen.
const TOPIC_UUID = 'c0000000-0000-4000-8000-000000000002';
const SUB_UUID = 'c0000000-0000-4000-8000-000000000003';
const DOT_UUID = 'c0000000-0000-4000-8000-000000000004';
const PROMPT_UUID = 'c0000000-0000-4000-8000-000000000005';

const curriculumRows: Record<string, unknown[]> = {
  courses: [{ id: COURSE_UUID, legacy_id: COURSE_LEGACY_ID, name: COURSE_NAME, subject: 'TAS' }],
  course_outcomes: [
    { course_id: COURSE_UUID, code: 'O1', description: 'E2E outcome', position: 0 },
  ],
  topics: [
    {
      id: TOPIC_UUID,
      course_id: COURSE_UUID,
      legacy_id: 'topic-e2e-1',
      name: 'E2E Topic',
      position: 0,
      band_descriptors: [],
    },
  ],
  sub_topics: [
    {
      id: SUB_UUID,
      topic_id: TOPIC_UUID,
      legacy_id: 'sub-e2e-1',
      name: 'E2E SubTopic',
      position: 0,
    },
  ],
  dot_points: [
    {
      id: DOT_UUID,
      sub_topic_id: SUB_UUID,
      legacy_id: 'dp-e2e-1',
      description: 'E2E dot point',
      position: 0,
    },
  ],
  prompts: [
    {
      id: PROMPT_UUID,
      dot_point_id: DOT_UUID,
      legacy_id: 'prompt-e2e-1',
      question: 'Explain how the e2e onboarding works.',
      highlighted_question: null,
      total_marks: 5,
      verb: 'EXPLAIN',
      scenario: null,
      marking_criteria: 'E2E criteria',
      linked_outcomes: [],
      related_topics: [],
      prerequisite_knowledge: [],
      marker_notes: [],
      common_student_errors: [],
      keywords: [],
      target_performance_bands: [],
      estimated_time: null,
      is_past_hsc: false,
      hsc_year: null,
      hsc_question_number: null,
      status: 'approved',
    },
  ],
  sample_answers: [],
};

const authUser = {
  id: STUDENT_ID,
  aud: 'authenticated',
  role: 'authenticated',
  email: STUDENT_EMAIL,
  email_confirmed_at: '2026-01-01T00:00:00Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  identities: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

/**
 * Routes every request to the stub Supabase origin for one browser context. The
 * profile is an established student (agreement and quick start already done), so
 * the only first-run prompt left is subject onboarding.
 */
const installAccountStub = async (context: BrowserContext, store: AccountStore) => {
  await context.route('**://stub.supabase.test/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });

    if (url.pathname.endsWith('/auth/v1/token')) {
      return route.fulfill(
        json({
          access_token: `stub-access-${STUDENT_ID}`,
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          refresh_token: 'stub-refresh',
          user: authUser,
        })
      );
    }
    if (url.pathname.endsWith('/auth/v1/user')) return route.fulfill(json(authUser));
    if (url.pathname.endsWith('/auth/v1/logout'))
      return route.fulfill({ status: 204, headers: CORS });

    const restMatch = url.pathname.match(/\/rest\/v1\/(rpc\/)?([a-z_]+)/);
    if (restMatch) {
      const isRpc = Boolean(restMatch[1]);
      const table = restMatch[2];
      if (isRpc) return route.fulfill({ status: 204, headers: CORS });

      if (table === 'profiles') {
        if (method === 'PATCH') return route.fulfill({ status: 204, headers: CORS });
        return route.fulfill(
          json({
            username: 'pilot-student',
            display_name: 'Pilot Student',
            role: 'student',
            preferences: {},
            stats: {},
            agreement_version: AGREEMENT_VERSION,
            agreement_accepted_at: new Date().toISOString(),
            agreement_audience: 'student',
            quick_start_seen_version: QUICK_START_VERSION,
          })
        );
      }

      if (table === 'student_subject_preferences') {
        if (method === 'POST') {
          const body = request.postDataJSON() as SubjectRow;
          store.writes.push(body);
          if (store.failNextWrite !== null) {
            const status = store.failNextWrite;
            store.failNextWrite = null;
            return route.fulfill(json({ message: 'stub failure' }, status));
          }
          store.subjects = {
            course_ids: body.course_ids,
            primary_course_id: body.primary_course_id,
          };
          return route.fulfill({ status: 201, headers: CORS, body: '' });
        }
        // maybeSingle() unwraps a one-element array client-side; no row is an empty array.
        return route.fulfill(json(store.subjects ? [store.subjects] : []));
      }

      if (method === 'GET' && curriculumRows[table]) {
        return route.fulfill(json(curriculumRows[table]));
      }
      if (method === 'GET') return route.fulfill(json([]));
    }

    return route.fulfill(json({ error: `Unstubbed request: ${method} ${url.pathname}` }, 500));
  });
};

const signIn = async (page: Page) => {
  await page.goto('/');
  await page.fill('#username', STUDENT_EMAIL);
  await page.fill('#password', 'stub-password');
  await page.getByRole('button', { name: /sign in/i }).click();
};

test.describe('Signed-in student subject choices (stubbed Supabase)', () => {
  test.setTimeout(90_000);

  test('a new student chooses subjects, and a second device opens them without onboarding', async ({
    browser,
  }) => {
    const store: AccountStore = { subjects: null, writes: [], failNextWrite: null };

    // Device one: the first sign-in offers onboarding, and the choice is written to the account.
    const deviceOne = await browser.newContext();
    await installAccountStub(deviceOne, store);
    const pageOne = await deviceOne.newPage();
    await signIn(pageOne);

    const onboarding = pageOne.getByRole('dialog', { name: 'Choose your HSC subjects' });
    await expect(onboarding).toBeVisible({ timeout: 20_000 });
    await onboarding.getByRole('checkbox', { name: new RegExp(COURSE_NAME, 'i') }).check();
    const write = pageOne.waitForRequest(
      (req) =>
        req.method() === 'POST' && req.url().includes('/rest/v1/student_subject_preferences'),
      { timeout: 20_000 }
    );
    await onboarding.getByRole('button', { name: 'Continue to writing' }).click();
    const body = (await write).postDataJSON() as SubjectRow & { user_id: string };
    expect(body.user_id).toBe(STUDENT_ID);
    expect(body.course_ids).toEqual([COURSE_LEGACY_ID]);
    expect(body.primary_course_id).toBe(COURSE_LEGACY_ID);
    await expect(onboarding).toHaveCount(0);
    expect(store.subjects?.course_ids).toEqual([COURSE_LEGACY_ID]);
    await deviceOne.close();

    // Device two: no local copy, so the choice must come from the account. The
    // dialog title reads "My subjects" only once a saved selection has loaded.
    const deviceTwo = await browser.newContext();
    await installAccountStub(deviceTwo, store);
    const pageTwo = await deviceTwo.newPage();
    await signIn(pageTwo);

    await pageTwo.getByRole('button', { name: 'My subjects', exact: true }).click();
    const manage = pageTwo.getByRole('dialog', { name: 'My subjects' });
    await expect(
      manage.getByRole('checkbox', { name: new RegExp(COURSE_NAME, 'i') })
    ).toBeChecked();
    await expect(pageTwo.getByRole('dialog', { name: 'Choose your HSC subjects' })).toHaveCount(0);
    await deviceTwo.close();
  });

  test('a failed save keeps the choice on this device and asks for a second save', async ({
    browser,
  }) => {
    const store: AccountStore = { subjects: null, writes: [], failNextWrite: 500 };

    const context = await browser.newContext();
    await installAccountStub(context, store);
    const page = await context.newPage();
    await signIn(page);

    const onboarding = page.getByRole('dialog', { name: 'Choose your HSC subjects' });
    await expect(onboarding).toBeVisible({ timeout: 20_000 });
    await onboarding.getByRole('checkbox', { name: new RegExp(COURSE_NAME, 'i') }).check();
    await onboarding.getByRole('button', { name: 'Continue to writing' }).click();

    await expect(
      page.getByText('Subjects saved on this device. Save again in My subjects to sync them.')
    ).toBeVisible();
    expect(store.subjects).toBeNull();

    // Reloading keeps the device copy, and the dialog says it has not reached the account.
    await page.reload();
    await page.getByRole('button', { name: 'My subjects', exact: true }).click();
    const manage = page.getByRole('dialog', { name: 'My subjects' });
    await expect(
      manage.getByRole('checkbox', { name: new RegExp(COURSE_NAME, 'i') })
    ).toBeChecked();
    await expect(manage.getByText(/saved on this device/i)).toBeVisible();

    // The next save reaches the account, and the notice goes away. Saving closes
    // the dialog, so reopen it to check the notice has gone.
    await manage.getByRole('button', { name: 'Save subjects' }).click();
    await expect.poll(() => store.subjects?.course_ids).toEqual([COURSE_LEGACY_ID]);
    await page.getByRole('button', { name: 'My subjects', exact: true }).click();
    await expect(
      page.getByRole('dialog', { name: 'My subjects' }).getByText(/saved on this device/i)
    ).toHaveCount(0);
    await context.close();
  });
});
