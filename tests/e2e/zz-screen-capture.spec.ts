import { test, type Page } from '@playwright/test';
import { clearOnboarding, openFirstQuestion, prepareApp } from './support/workspace';

/**
 * TEMPORARY, never to be merged: pictures of the signed-in screens, attached to
 * the Playwright report. Sessions are seeded in storage with made-up accounts.
 */
const SHOTS = process.env.SHOTS_DIR ?? '';
test.skip(!SHOTS, 'Only the temporary capture workflow runs this');

/** Every word of this course is made up. No real question may appear in a picture. */
const question = (id: string, text: string) => ({
  id,
  question: text,
  verb: 'EXPLAIN',
  totalMarks: 4,
  scenario: 'A made-up community garden keeps its planting records on paper.',
  markingCriteria:
    '4 marks: Explains two sample features in context\n2 marks: Outlines one feature',
  keywords: ['records', 'database'],
  linkedOutcomes: ['SAMPLE-1'],
  markerNotes: ['Sample note.'],
  commonStudentErrors: ['Sample error.'],
  sampleAnswers: [
    { id: `${id}-a`, source: 'AI', mark: 3, band: 4, answer: 'A made-up answer.', feedback: 'Ok.' },
  ],
});
const SAMPLE_COURSE = [
  {
    id: 'sample-course',
    name: 'Sample Course',
    outcomes: [{ code: 'SAMPLE-1', description: 'a made-up outcome', year: 'year12' }],
    topics: [
      {
        id: 't1',
        name: 'Sample topic',
        year: 'year12',
        subTopics: [
          {
            id: 's1',
            name: 'Sample sub-topic',
            dotPoints: [
              {
                id: 'd1',
                description: 'sample record keeping',
                prompts: [
                  question('q1', 'Explain how a database could help the community garden.'),
                  question('q2', 'Explain how the garden could protect its member records.'),
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 300_000 });

const price = (amount: number, interval: string) => ({
  amount,
  currency: 'aud',
  interval,
  display: `A$${amount}`,
  taxBehavior: 'inclusive',
});

const open = async (page: Page, role: 'user' | 'teacher' | 'admin' | 'parent') => {
  await prepareApp(page);
  await page.route('**/courseData/*.json', (route) => {
    const url = route.request().url();
    if (url.endsWith('manifest.json')) return route.fallback();
    return url.includes('HSCEnterpriseComputing')
      ? route.fulfill({ json: SAMPLE_COURSE })
      : route.abort();
  });
  await page.route('**/api/prices', (route) =>
    route.fulfill({
      json: {
        prices: {
          plusMonthly: price(12.99, 'month'),
          plusYearly: price(99, 'year'),
          schoolSeat: price(15, 'year'),
          testMode: true,
        },
      },
    })
  );
  await page.addInitScript((r) => {
    if (localStorage.getItem('hsc-ai-auth-user-v2')) return;
    localStorage.setItem(
      'hsc-ai-auth-user-v2',
      JSON.stringify({
        username: `sample-${r}`,
        role: r,
        displayName: `Sample ${r}`,
        ...(r === 'teacher' || r === 'admin' ? { schoolId: 's1', schoolName: 'Sample High' } : {}),
        preferences: {},
        stats: {
          questionsAnswered: 4,
          totalWordsWritten: 900,
          averageBand: 3.5,
          streakDays: 2,
          lastActive: Date.now(),
          experiencePoints: 120,
          level: 2,
        },
      })
    );
  }, role);
  await page.addInitScript((course) => {
    if (!localStorage.getItem('hsc-ai-evaluator-courses'))
      localStorage.setItem('hsc-ai-evaluator-courses', JSON.stringify(course));
  }, SAMPLE_COURSE);
  await page.goto('/');
  await clearOnboarding(page);
};

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/${name}.jpg`, type: 'jpeg', quality: 70 });
};

/** Runs a step without letting one missing control lose the other pictures. */
const attempt = async (name: string, step: () => Promise<void>) => {
  try {
    await step();
  } catch (error) {
    console.log(`capture skipped: ${name}: ${String(error).split('\n')[0]}`);
  }
};

const click = (page: Page, name: RegExp) =>
  page.getByRole('button', { name }).first().click({ timeout: 8000 });

const closeAll = async (page: Page) => {
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
};

const tab = (page: Page, name: RegExp) =>
  page.getByRole('tab', { name }).or(page.getByRole('button', { name })).first();

test('student upgrade and subjects', async ({ page }) => {
  await open(page, 'user');
  await shot(page, 'student-home-with-course');
  await attempt('upgrade', async () => {
    await page.reload();
    await click(page, /upgrade to/i);
    await shot(page, 'student-upgrade');
  });
});

test('teacher hub', async ({ page }) => {
  await open(page, 'admin');
  await page.reload();
  await click(page, /admin tools/i);
  await page
    .getByRole('button', { name: /teacher hub/i })
    .first()
    .click({ timeout: 8000 });
  await shot(page, 'hub-empty');
  await click(page, /demo class/i);
  await shot(page, 'hub-overview');
  for (const name of ['Students', 'Assignments', 'Moderation', 'Reports']) {
    await attempt(name, async () => {
      await tab(page, new RegExp(`^${name}`, 'i')).click({ timeout: 8000 });
      await shot(page, `hub-${name.toLowerCase()}`);
    });
  }
});

test('writing screen', async ({ page }) => {
  await open(page, 'user');
  await openFirstQuestion(page);
  await shot(page, 'writing');
  await page.locator('textarea').first().fill('A database keeps the planting records in one place so members can search them.');
  await shot(page, 'writing-draft');
});
