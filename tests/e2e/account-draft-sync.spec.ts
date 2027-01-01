import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
// Imported from data/agreementVersion.ts, not the content files (see contribution-loop.spec.ts).
import { AGREEMENT_VERSION, QUICK_START_VERSION } from '../../data/agreementVersion';

/**
 * Account draft sync (#619), in a real browser against a stateful Supabase stub.
 *
 * Runs ONLY in the `supabase-chromium` project (port 3100, see playwright.config.ts). Each
 * "device" is a fresh browser context, so it has no local copy and only the account can
 * tell it what was written. The stub mirrors save_response_draft and keep_response_draft_copy
 * closely enough to test the client: the revision check, keep-both copies, and time that only
 * goes up. The database rules are checked separately by supabase/tests/response_draft_tests.sql.
 */

const COURSE_UUID = 'c0000000-0000-4000-8000-000000000001';
const TOPIC_UUID = 'c0000000-0000-4000-8000-000000000002';
const SUB_UUID = 'c0000000-0000-4000-8000-000000000003';
const DOT_UUID = 'c0000000-0000-4000-8000-000000000004';
const PROMPT_UUID = 'c0000000-0000-4000-8000-000000000005';
const COURSE_LEGACY_ID = 'course-e2e-1';
const PROMPT_LEGACY_ID = 'prompt-e2e-1';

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

interface Persona {
  id: string;
  email: string;
  username: string;
  displayName: string;
}

const STUDENT: Persona = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  email: 'draft-student@example.test',
  username: 'draft-student',
  displayName: 'Draft Student',
};

const OTHER: Persona = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  email: 'next-student@example.test',
  username: 'next-student',
  displayName: 'Next Student',
};

interface DraftRow {
  prompt_app_id: string;
  draft: string;
  elapsed_seconds: number;
  rev: number;
  updated_at: string;
}

interface CopyRow {
  id: string;
  prompt_app_id: string;
  draft: string;
  elapsed_seconds: number;
  kept_at: string;
}

/** One account's server state, shared by every device signed in as it. */
interface AccountStore {
  subjects: { course_ids: string[]; primary_course_id: string | null } | null;
  drafts: Map<string, DraftRow>;
  copies: CopyRow[];
}

/** A browser context: which account it is signed in as, and whether it can reach the account. */
interface Device {
  persona: Persona;
  online: boolean;
  stores: Map<string, AccountStore>;
}

const storeFor = (device: Device): AccountStore => {
  let store = device.stores.get(device.persona.id);
  if (!store) {
    // Subjects are chosen already, so onboarding does not sit over the writing area.
    store = {
      subjects: { course_ids: [COURSE_LEGACY_ID], primary_course_id: COURSE_LEGACY_ID },
      drafts: new Map(),
      copies: [],
    };
    device.stores.set(device.persona.id, store);
  }
  return store;
};

const authUser = (persona: Persona) => ({
  id: persona.id,
  aud: 'authenticated',
  role: 'authenticated',
  email: persona.email,
  email_confirmed_at: '2026-01-01T00:00:00Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  identities: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

// One approved question on a course the student has chosen.
const curriculumRows: Record<string, unknown[]> = {
  courses: [{ id: COURSE_UUID, legacy_id: COURSE_LEGACY_ID, name: 'E2E Course', subject: 'TAS' }],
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
      legacy_id: PROMPT_LEGACY_ID,
      question: 'Explain how drafts follow a student between devices.',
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

/** save_response_draft, as the database function behaves (schema §37). */
const saveDraft = (store: AccountStore, body: Record<string, unknown>) => {
  const now = new Date().toISOString();
  const id = String(body.p_prompt);
  const text = String(body.p_text ?? '');
  const elapsed = Math.max(0, Number(body.p_elapsed ?? 0));
  const baseRev = Number(body.p_base_rev ?? 0);
  const keepCopy = Boolean(body.p_keep_copy);
  const held = store.drafts.get(id);
  if (!held) {
    store.drafts.set(id, {
      prompt_app_id: id,
      draft: text,
      elapsed_seconds: elapsed,
      rev: 1,
      updated_at: now,
    });
    return { status: 'saved', rev: 1, elapsedSeconds: elapsed };
  }
  if (held.rev !== baseRev && !keepCopy) {
    return {
      status: 'conflict',
      rev: held.rev,
      draft: held.draft,
      elapsedSeconds: held.elapsed_seconds,
      updatedAt: held.updated_at,
    };
  }
  if (held.draft === text && elapsed <= held.elapsed_seconds) {
    return { status: 'saved', rev: held.rev, elapsedSeconds: held.elapsed_seconds };
  }
  if (keepCopy && held.draft !== text && held.draft !== '') {
    store.copies.push({
      id: randomUUID(),
      prompt_app_id: id,
      draft: held.draft,
      elapsed_seconds: held.elapsed_seconds,
      kept_at: now,
    });
  }
  held.draft = text;
  held.elapsed_seconds = Math.max(held.elapsed_seconds, elapsed);
  held.rev += 1;
  held.updated_at = now;
  return { status: 'saved', rev: held.rev, elapsedSeconds: held.elapsed_seconds };
};

/** Routes every request to the stub Supabase origin for one browser context. */
const installStub = async (context: BrowserContext, device: Device) => {
  await context.route('**://stub.supabase.test/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });

    // A device that is offline cannot reach the account's drafts.
    if (!device.online && url.pathname.includes('response_draft')) {
      return route.abort('internetdisconnected');
    }

    if (url.pathname.endsWith('/auth/v1/token')) {
      return route.fulfill(
        json({
          access_token: `stub-access-${device.persona.id}`,
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          refresh_token: 'stub-refresh',
          user: authUser(device.persona),
        })
      );
    }
    if (url.pathname.endsWith('/auth/v1/user')) {
      return route.fulfill(json(authUser(device.persona)));
    }
    if (url.pathname.endsWith('/auth/v1/logout')) {
      return route.fulfill({ status: 204, headers: CORS });
    }

    const rpc = url.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (rpc) {
      const body = request.postDataJSON() as Record<string, unknown>;
      const store = storeFor(device);
      if (rpc[1] === 'save_response_draft') return route.fulfill(json(saveDraft(store, body)));
      if (rpc[1] === 'keep_response_draft_copy') {
        const id = randomUUID();
        store.copies.push({
          id,
          prompt_app_id: String(body.p_prompt),
          draft: String(body.p_text ?? ''),
          elapsed_seconds: Math.max(0, Number(body.p_elapsed ?? 0)),
          kept_at: new Date().toISOString(),
        });
        return route.fulfill(json(id));
      }
    }

    const table = url.pathname.match(/\/rest\/v1\/([a-z_]+)/)?.[1];
    if (table === 'profiles') {
      if (method === 'PATCH') return route.fulfill({ status: 204, headers: CORS });
      return route.fulfill(
        json({
          username: device.persona.username,
          display_name: device.persona.displayName,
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
      const store = storeFor(device);
      return route.fulfill(json(store.subjects ? [store.subjects] : []));
    }
    if (table === 'response_drafts' && method === 'GET') {
      return route.fulfill(json([...storeFor(device).drafts.values()]));
    }
    if (table === 'response_draft_copies') {
      const store = storeFor(device);
      if (method === 'GET') return route.fulfill(json(store.copies));
      if (method === 'DELETE') {
        const id = url.searchParams.get('id')?.replace(/^eq\./, '');
        store.copies = store.copies.filter((copy) => copy.id !== id);
        return route.fulfill({ status: 204, headers: CORS });
      }
    }
    if (method === 'GET' && table && curriculumRows[table]) {
      return route.fulfill(json(curriculumRows[table]));
    }
    if (method === 'GET' && table) return route.fulfill(json([]));

    return route.fulfill(json({ error: `Unstubbed request: ${method} ${url.pathname}` }, 500));
  });
};

/** A desktop window at the width the writing card is designed for, at the retina scale a person sees. */
const openDevice = async (browser: import('@playwright/test').Browser, device: Device) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  await installStub(context, device);
  const page = await context.newPage();
  await page.addInitScript(
    (path) => window.localStorage.setItem('hsc-ai-evaluator-path', JSON.stringify(path)),
    {
      courseId: COURSE_LEGACY_ID,
      topicId: 'topic-e2e-1',
      subTopicId: 'sub-e2e-1',
      dotPointId: 'dp-e2e-1',
      promptId: PROMPT_LEGACY_ID,
    }
  );
  return { context, page };
};

const submitCredentials = async (page: Page, persona: Persona) => {
  await page.fill('#username', persona.email);
  await page.fill('#password', 'stub-password');
  await page.getByRole('button', { name: /sign in/i }).click();
};

/** Opens the app in a fresh load, then signs in. */
const signIn = async (page: Page, persona: Persona) => {
  await page.goto('/');
  await submitCredentials(page, persona);
};

const answerBox = (page: Page) => page.getByRole('textbox', { name: 'Your response', exact: true });

const conflictPanel = (page: Page) =>
  page.getByRole('region', { name: 'This response changed on another device' });

const guestNotice = (page: Page) => page.getByRole('region', { name: 'Your guest response' });

/** Opens the app as a guest, writes a response, and follows "Sign in for AI marking". */
const writeAsGuestThenSignIn = async (page: Page, words: string) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try it as a guest' }).click();
  await page.getByRole('button', { name: /let me look around/i }).click();
  // The first-visit guide is lazy, so it can arrive after the writing area does.
  await expect(answerBox(page)).toBeVisible({ timeout: 30_000 });
  const guide = page.getByRole('dialog');
  await guide.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
  if (await guide.count()) await page.keyboard.press('Escape');
  await answerBox(page).fill(words);
  await page.getByRole('button', { name: 'Sign in for AI marking' }).click();
  await expect(page.getByTestId('guest-draft-waiting')).toBeVisible();
};

test.describe('A guest response at sign-in (stubbed Supabase)', () => {
  test.setTimeout(120_000);

  test('is offered to the student who signs in, and saved to their account once accepted', async ({
    browser,
  }) => {
    const device: Device = { persona: STUDENT, online: true, stores: new Map() };
    const { context, page } = await openDevice(browser, device);
    await writeAsGuestThenSignIn(page, 'Words from the guest session.');
    // Google and Microsoft sign-in leave the page and come back to a fresh load.
    await page.reload();
    await expect(page.getByTestId('guest-draft-waiting')).toBeVisible();

    await submitCredentials(page, STUDENT);
    await expect(guestNotice(page)).toBeVisible({ timeout: 30_000 });
    await expect(answerBox(page)).toHaveValue('');
    await guestNotice(page).getByRole('button', { name: 'See the words' }).click();
    const dialog = page.getByRole('dialog', { name: 'Is this your writing?' });
    await expect(dialog).toContainText('Words from the guest session.');
    await dialog.getByRole('button', { name: 'Use these words' }).click();

    await expect(answerBox(page)).toHaveValue('Words from the guest session.');
    await expect(guestNotice(page)).toHaveCount(0);
    await expect
      .poll(() => storeFor(device).drafts.get(PROMPT_LEGACY_ID)?.draft, { timeout: 30_000 })
      .toBe('Words from the guest session.');
    await context.close();
  });

  test('goes below a response the account already has', async ({ browser }) => {
    const device: Device = { persona: STUDENT, online: true, stores: new Map() };
    storeFor(device).drafts.set(PROMPT_LEGACY_ID, {
      prompt_app_id: PROMPT_LEGACY_ID,
      draft: 'Already in the account.',
      elapsed_seconds: 60,
      rev: 1,
      updated_at: new Date().toISOString(),
    });
    const { context, page } = await openDevice(browser, device);
    await writeAsGuestThenSignIn(page, 'Added as a guest.');
    await submitCredentials(page, STUDENT);
    await expect(answerBox(page)).toHaveValue('Already in the account.', { timeout: 30_000 });
    await guestNotice(page).getByRole('button', { name: 'See the words' }).click();
    await page.getByRole('button', { name: 'Add below my response' }).click();
    await expect(answerBox(page)).toHaveValue('Already in the account.\n\nAdded as a guest.');
    await context.close();
  });

  test('never reaches the account of another student on the same computer', async ({ browser }) => {
    const device: Device = { persona: STUDENT, online: true, stores: new Map() };
    const { context, page } = await openDevice(browser, device);
    await writeAsGuestThenSignIn(page, 'Student one wrote this.');
    await submitCredentials(page, STUDENT);
    await expect(guestNotice(page)).toBeVisible({ timeout: 30_000 });

    // Signed out without choosing: the offer goes with them.
    await page.getByRole('button', { name: 'Open your profile' }).click();
    await page.getByRole('button', { name: 'Log Out', exact: true }).click();
    await expect(page.locator('#username')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('guest-draft-waiting')).toHaveCount(0);

    device.persona = OTHER;
    await submitCredentials(page, OTHER);
    await expect(answerBox(page)).toBeVisible({ timeout: 30_000 });
    await expect(answerBox(page)).toHaveValue('');
    await expect(guestNotice(page)).toHaveCount(0);
    expect(JSON.stringify([...storeFor(device).drafts.values()])).not.toContain('Student one');
    await context.close();
  });

  test('comes before choosing subjects for a new student, who can leave it out', async ({
    browser,
  }) => {
    const device: Device = { persona: STUDENT, online: true, stores: new Map() };
    storeFor(device).subjects = null;
    const { context, page } = await openDevice(browser, device);
    await writeAsGuestThenSignIn(page, 'Somebody else wrote this.');
    await submitCredentials(page, STUDENT);
    await guestNotice(page)
      .getByRole('button', { name: 'See the words' })
      .click({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Leave it out' }).click();
    await expect(guestNotice(page)).toHaveCount(0);
    await expect(answerBox(page)).toHaveValue('');
    expect(storeFor(device).drafts.size).toBe(0);

    // The subjects are offered on the next visit, and the words are not.
    await page.reload();
    await expect(page.getByRole('dialog', { name: /subjects/i })).toBeVisible({ timeout: 30_000 });
    await expect(guestNotice(page)).toHaveCount(0);
    await context.close();
  });
});

test.describe('Account draft sync (stubbed Supabase)', () => {
  test.setTimeout(180_000);

  test('a draft follows the student to a second device, and a conflict keeps both versions', async ({
    browser,
  }) => {
    const stores = new Map<string, AccountStore>();
    const laptop: Device = { persona: STUDENT, online: true, stores };
    const phone: Device = { persona: STUDENT, online: true, stores };

    const a = await openDevice(browser, laptop);
    await signIn(a.page, STUDENT);
    await expect(answerBox(a.page)).toBeVisible({ timeout: 30_000 });
    await answerBox(a.page).fill('First draft from the laptop.');
    await expect
      .poll(() => storeFor(laptop).drafts.get(PROMPT_LEGACY_ID)?.draft, { timeout: 30_000 })
      .toBe('First draft from the laptop.');

    // A second device with no local copy gets the draft from the account.
    const b = await openDevice(browser, phone);
    await signIn(b.page, STUDENT);
    await expect(answerBox(b.page)).toHaveValue('First draft from the laptop.', {
      timeout: 30_000,
    });

    // The phone goes offline. The laptop changes the response, and the phone types too.
    phone.online = false;
    await answerBox(a.page).fill('Revised on the laptop.');
    await expect
      .poll(() => storeFor(laptop).drafts.get(PROMPT_LEGACY_ID)?.rev, { timeout: 30_000 })
      .toBe(2);
    await answerBox(b.page).fill('Offline words on the train.');
    await expect(answerBox(b.page)).toHaveValue('Offline words on the train.');

    // Back online, the phone finds the laptop's newer text and its own change: a conflict.
    phone.online = true;
    await b.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(conflictPanel(b.page)).toBeVisible({ timeout: 45_000 });
    // The notice is one line: the words the student is writing stay on show under it.
    await expect(answerBox(b.page)).toBeInViewport();
    await b.page.getByRole('button', { name: 'Compare versions' }).click();
    const versions = b.page.getByRole('dialog', { name: 'Choose a version' });
    await expect(versions).toContainText('Offline words on the train.');
    await expect(versions).toContainText('Revised on the laptop.');

    // Keeping this device's words sets the laptop's revision aside as a copy.
    await versions.getByRole('button', { name: "Keep this device's version" }).click();
    await expect
      .poll(() => storeFor(phone).copies.map((copy) => copy.draft), { timeout: 30_000 })
      .toEqual(['Revised on the laptop.']);
    expect(storeFor(phone).drafts.get(PROMPT_LEGACY_ID)?.draft).toBe('Offline words on the train.');
    await expect(
      b.page.getByRole('region', { name: 'Kept copies of this response' })
    ).toBeVisible();
    await expect(conflictPanel(b.page)).toHaveCount(0);

    // The laptop picks the account's words up when it is next opened, and sees the copy.
    await a.page.reload();
    await expect(answerBox(a.page)).toHaveValue('Offline words on the train.', {
      timeout: 30_000,
    });
    await expect(a.page.getByRole('region', { name: 'Kept copies of this response' })).toBeVisible({
      timeout: 30_000,
    });

    await a.context.close();
    await b.context.close();
  });

  test('signing out and signing in as another student shows no earlier draft', async ({
    browser,
  }) => {
    const stores = new Map<string, AccountStore>();
    const device: Device = { persona: STUDENT, online: true, stores };
    storeFor(device).drafts.set(PROMPT_LEGACY_ID, {
      prompt_app_id: PROMPT_LEGACY_ID,
      draft: 'Student one private words.',
      elapsed_seconds: 120,
      rev: 1,
      updated_at: new Date().toISOString(),
    });

    const { context, page } = await openDevice(browser, device);
    await signIn(page, STUDENT);
    await expect(answerBox(page)).toHaveValue('Student one private words.', { timeout: 30_000 });

    // Sign out from the profile, on the same browser.
    await page.getByRole('button', { name: 'Open your profile' }).click();
    await page.getByRole('button', { name: 'Log Out', exact: true }).click();
    await expect(page.locator('#username')).toBeVisible({ timeout: 30_000 });

    // The next student, on the same page: no reload between the two sign-ins. A reload right
    // after sign-out races the app's own write-back of the cached user, which is not what this
    // test is about.
    device.persona = OTHER;
    await submitCredentials(page, OTHER);
    await expect(answerBox(page)).toBeVisible({ timeout: 30_000 });
    await expect(answerBox(page)).toHaveValue('');
    await expect(conflictPanel(page)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Kept copies of this response' })).toHaveCount(0);

    await context.close();
  });

  test('a sign-in that ends in another tab is said, and the words reach the account after it', async ({
    browser,
  }) => {
    const device: Device = { persona: STUDENT, online: true, stores: new Map() };
    const { context, page } = await openDevice(browser, device);
    await signIn(page, STUDENT);
    await expect(answerBox(page)).toBeVisible({ timeout: 30_000 });
    await answerBox(page).fill('Saved while signed in.');
    await expect
      .poll(() => storeFor(device).drafts.get(PROMPT_LEGACY_ID)?.draft, { timeout: 30_000 })
      .toBe('Saved while signed in.');

    // Log Out in a second tab takes the session both tabs share.
    const other = await context.newPage();
    await other.goto('/');
    await other.getByRole('button', { name: 'Open your profile' }).click({ timeout: 30_000 });
    await other.getByRole('button', { name: 'Log Out', exact: true }).click();
    await expect(other.locator('#username')).toBeVisible({ timeout: 30_000 });
    await other.close();

    const notice = page.getByRole('alert').filter({ hasText: "You've been signed out." });
    await expect(notice).toBeVisible();

    // The page stays usable, and asks the account for nothing while signed out.
    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('response_draft')) asked.push(request.url());
    });
    await answerBox(page).fill('Written after the sign-in ended.');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(5_000);
    expect(asked).toEqual([]);
    expect(storeFor(device).drafts.get(PROMPT_LEGACY_ID)?.draft).toBe('Saved while signed in.');

    // Words typed a moment before pressing the button are kept too.
    await answerBox(page).fill('Written after the sign-in ended, to the last word.');
    await notice.getByRole('button', { name: 'Sign in again' }).click();
    await submitCredentials(page, STUDENT);
    await expect(answerBox(page)).toHaveValue(
      'Written after the sign-in ended, to the last word.',
      { timeout: 30_000 }
    );
    await expect(notice).toHaveCount(0);
    await expect
      .poll(() => storeFor(device).drafts.get(PROMPT_LEGACY_ID)?.draft, { timeout: 30_000 })
      .toBe('Written after the sign-in ended, to the last word.');
    await context.close();
  });
});
