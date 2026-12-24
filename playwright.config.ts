import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

// The Playwright Actions container runs as root but GitHub sets HOME to a
// directory owned by pwuser. Firefox refuses to start with that mismatch.
// Set the runner's home only in that container, leaving local browsers alone.
if (
  process.env.GITHUB_ACTIONS === 'true' &&
  process.getuid?.() === 0 &&
  process.env.HOME === '/github/home'
) {
  process.env.HOME = '/root';
}

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// require('dotenv').config();

/**
 * See https://playwright.dev/docs/test-configuration.
 */
/**
 * The projects a local `PW_FAST=1` run keeps. CI no longer reads this: it runs
 * one job per project from `scripts/e2eMatrix.mjs`, which names the same set
 * for a pull request (`tests/unit/e2eMatrix.test.ts` pins that they agree).
 */
const FAST_PROJECTS = new Set([
  'chromium',
  'Mobile Safari',
  'supabase-chromium',
  'test-site-chromium',
]);

/** Specs that need the stubbed Supabase server (port 3100); only the supabase-chromium project runs them. */
const SUPABASE_STUB_SPECS =
  /contribution-loop|class-analytics-ranking|signed-in-subjects|account-draft-sync|admin-dashboards-data/;

/**
 * Specs that need the test-site build (port 3200): no Supabase, with the course
 * unlock test site switched on. Only the test-site-chromium project runs them.
 */
const TEST_SITE_SPECS = /student-subject-onboarding/;

/** Specs that need a dev server other than the default one. Every other project skips them. */
const SPECIAL_SERVER_SPECS = [SUPABASE_STUB_SPECS, TEST_SITE_SPECS];

/**
 * Which dev servers to start. A CI leg runs one project, so it needs one server
 * (`PW_SERVERS=default` or `supabase`); unset starts both, which is what a local
 * run of the whole suite wants.
 */
const wantsServer = (kind: 'default' | 'supabase' | 'test-site'): boolean => {
  const wanted = process.env.PW_SERVERS;
  return !wanted || wanted.split(',').includes(kind);
};

type WebServer = Extract<NonNullable<PlaywrightTestConfig['webServer']>, unknown[]>[number];

/**
 * What the tests run against: the dev server, or (`PW_TARGET=build`, which CI
 * sets) a production build served by `vite preview`.
 *
 * The dev server sends the app as about 360 separate modules on every page
 * load, and nearly every test starts with one. The build sends 16 files. It is
 * also what ships, so a fault that only the bundler introduces fails here.
 * Locally the dev server stays the default: it reloads as you edit.
 */
const testsBuild = process.env.PW_TARGET === 'build';

/** One server on `port`. Vite bakes VITE_* in when it serves or builds, so each set of flags needs its own. */
const appServer = (kind: string, port: number, env: Record<string, string> = {}): WebServer => {
  const outDir = `node_modules/.e2e-build/${kind}`;
  return {
    command: testsBuild
      ? `npx vite build --outDir ${outDir} --emptyOutDir --logLevel warn && npx vite preview --outDir ${outDir} --port ${port} --strictPort`
      : `npm run dev -- --port ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    // The build comes first, so allow longer than the default minute.
    timeout: 180_000,
    // The dev server always allows the demo accounts; a build has to be told to.
    env: testsBuild ? { VITE_ENABLE_DEMO_AUTH: 'true', ...env } : env,
  };
};

/* The default mock-mode app, a Supabase-configured one (the stub URL never
   resolves, and the specs intercept every request to it), and the course unlock
   test site (the Pages build's mode) with no Supabase. */
const webServers: WebServer[] = [];
if (wantsServer('default')) webServers.push(appServer('default', 3000));
if (wantsServer('supabase')) {
  webServers.push(
    appServer('supabase', 3100, {
      VITE_SUPABASE_URL: 'https://stub.supabase.test',
      VITE_SUPABASE_ANON_KEY: 'stub-anon-key',
    })
  );
}
if (wantsServer('test-site')) {
  webServers.push(
    appServer('test-site', 3200, {
      VITE_COURSE_UNLOCKS_ENABLED: 'true',
      VITE_COURSE_UNLOCKS_DEMO: 'true',
    })
  );
}

export default defineConfig({
  testDir: './tests/e2e',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /**
   * CI ran this suite one test at a time, which was most of why a review round
   * felt like it stalled on E2E. Measured on a 4-vCPU runner, the Chromium
   * project alone: 2m12s at one worker, 1m23s at two, 1m13s at three — and CI
   * runs three projects.
   *
   * Two is the default because the runner is also hosting both Vite dev
   * servers, and a starved worker fails as a timeout rather than as slowness,
   * which costs a retry and wipes out the saving. PW_WORKERS dials it up
   * without a code change if the runner turns out to have the headroom.
   *
   * Nothing here shares state between tests — each worker gets its own browser
   * context, so IndexedDB and the login session are already isolated.
   */
  workers: process.env.CI ? Number(process.env.PW_WORKERS || 2) : undefined,
  /**
   * On CI the log is the first place anyone looks, and the HTML report only
   * exists as a downloadable artefact. `list` puts every test's result and its
   * duration in the log as it finishes, so a slow or failing spec is readable
   * where the failure is reported; the HTML report is still written for the
   * trace viewer. Locally the HTML report alone is what people open.
   */
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'html',
  /* Name the slowest specs at the end of the run, so a leg that has become the
     long pole of the pipeline says which tests made it so. */
  reportSlowTests: { max: 10, threshold: 45_000 },
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    /* Recorded from the retry on, not from the first attempt. `retain-on-failure`
       records EVERY test and throws the recording away when it passes, which is
       encoding work on the runner for the ninety-odd percent of tests that never
       needed it. A failure is retried, so its video exists where it is needed. */
    video: 'on-first-retry',
  },

  /* Configure projects for major browsers.

     PW_FAST trims the matrix to the two that earn their place on a pull
     request — Chromium, and Mobile Safari for the WebKit engine and the
     narrow layouts where this app's chrome actually differs — plus the
     Supabase project, which is Chromium too. Firefox, desktop WebKit and
     Mobile Chrome still run in full on every push to main, so nothing ships
     without them; they just stop costing six of the pipeline's eight minutes
     on every review round. See ALWAYS_PROJECTS below. */
  projects: (
    [
      {
        name: 'chromium',
        use: {
          ...devices['Desktop Chrome'],
          launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
            ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
            : {},
        },
        testIgnore: SPECIAL_SERVER_SPECS,
      },

      {
        name: 'firefox',
        use: { ...devices['Desktop Firefox'] },
        testIgnore: SPECIAL_SERVER_SPECS,
      },

      {
        name: 'webkit',
        use: { ...devices['Desktop Safari'] },
        testIgnore: SPECIAL_SERVER_SPECS,
      },

      /* Test against mobile viewports. */
      {
        name: 'Mobile Chrome',
        use: { ...devices['Pixel 5'] },
        testIgnore: SPECIAL_SERVER_SPECS,
      },
      {
        name: 'Mobile Safari',
        use: { ...devices['iPhone 12'] },
        testIgnore: SPECIAL_SERVER_SPECS,
      },

      /* Supabase-mode app (second dev server below) with every Supabase/AI call
       stubbed via page.route — exercises the shared-library contribution loop
       UI without a live backend. Chromium only: the flows are not
       browser-sensitive and one deterministic run keeps CI fast.
       PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH lets environments with a
       preinstalled Chromium (but a different Playwright build pin) run the
       spec without downloading browsers; unset in CI. */
      {
        name: 'supabase-chromium',
        use: {
          ...devices['Desktop Chrome'],
          baseURL: 'http://localhost:3100',
          launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
            ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
            : {},
        },
        testMatch: SUPABASE_STUB_SPECS,
      },

      /* The course unlock test site (port 3200, see webServers above): the
       demo onboarding flow with unlocks on and no Supabase. Its own server keeps
       the flags away from every other demo test. */
      {
        name: 'test-site-chromium',
        use: {
          ...devices['Desktop Chrome'],
          baseURL: 'http://localhost:3200',
          launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
            ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
            : {},
        },
        testMatch: TEST_SITE_SPECS,
      },
    ] as const
  ).filter((project) => !process.env.PW_FAST || FAST_PROJECTS.has(project.name)),

  webServer: webServers,
});
