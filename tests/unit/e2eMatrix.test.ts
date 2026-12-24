import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/**
 * The E2E matrix is what turns one twenty-to-fifty-minute job into a handful of
 * parallel ones, and it is easy to break quietly: a project left out of it is a
 * browser that stops being tested while CI stays green, and a name that drifts
 * from `playwright.config.ts` is a leg that selects zero tests and passes.
 *
 * So these pin the matrix against the two things it has to agree with — the
 * Playwright config's own project list, and the workflow that consumes it.
 */

type Leg = {
  project: string;
  engine: string;
  servers: string;
  shard: number;
  shards: number;
  workers: number;
  name: string;
  slug: string;
};

/** Runs the real script, as the workflow does, and parses what it prints. */
const matrixFor = (event: string): Leg[] =>
  JSON.parse(execFileSync('node', ['scripts/e2eMatrix.mjs', event], { encoding: 'utf8' })).include;

const config = readFileSync('playwright.config.ts', 'utf8');
const workflow = readFileSync('.github/workflows/build.yml', 'utf8');

/** The project names declared in `playwright.config.ts`. */
const configProjects = [...config.matchAll(/^\s{8}name: '([^']+)',/gm)].map((m) => m[1]);

const installDeps = readFileSync('.github/actions/install-deps/action.yml', 'utf8');

describe('the shared install step', () => {
  // `actions/cache` alone saves when the job ends: ten minutes later for a browser
  // leg, never for a cancelled run, and with the test build inside node_modules.
  it('saves node_modules straight after installing it', () => {
    const steps = ['actions/cache/restore@', 'npm ci --legacy-peer-deps\n', 'actions/cache/save@'];
    const at = steps.map((step) => installDeps.indexOf(step));
    expect(at.every((position) => position >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(installDeps).not.toMatch(/actions\/cache@/);
  });
});

describe('the E2E matrix', () => {
  it('names exactly the projects the Playwright config declares', () => {
    const everything = [...new Set(matrixFor('push').map((leg) => leg.project))];
    expect(everything.sort()).toEqual([...configProjects].sort());
    // Guards the regex above: a config with no projects would pass trivially.
    expect(configProjects.length).toBeGreaterThanOrEqual(6);
  });

  it('runs every browser on a push to main', () => {
    const projects = new Set(matrixFor('push').map((leg) => leg.project));
    for (const name of configProjects) expect(projects.has(name)).toBe(true);
  });

  it('runs the same trimmed set on a pull request as the config does for PW_FAST', () => {
    const fast = config.match(/FAST_PROJECTS = new Set\(\[([^\]]+)\]\)/);
    expect(fast, 'FAST_PROJECTS not found in playwright.config.ts').not.toBeNull();
    const configured = [...fast![1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    const pr = [...new Set(matrixFor('pull_request').map((leg) => leg.project))].sort();
    expect(pr).toEqual(configured);
  });

  it('gives every project all of its shards, numbered from 1', () => {
    for (const event of ['pull_request', 'push']) {
      const legs = matrixFor(event);
      for (const project of new Set(legs.map((leg) => leg.project))) {
        const mine = legs.filter((leg) => leg.project === project);
        const total = mine[0].shards;
        expect(mine.map((leg) => leg.shard)).toEqual(
          Array.from({ length: total }, (_, i) => i + 1)
        );
        expect(mine.every((leg) => leg.shards === total)).toBe(true);
      }
    }
  });

  it('keeps every leg name and report name unique and artefact-safe', () => {
    const legs = matrixFor('push');
    expect(new Set(legs.map((leg) => leg.name)).size).toBe(legs.length);
    expect(new Set(legs.map((leg) => leg.slug)).size).toBe(legs.length);
    // upload-artifact rejects a slash, and a space makes the name awkward to use.
    for (const leg of legs) expect(leg.slug).toMatch(/^[a-z0-9-]+$/);
  });

  it('tells every leg how many tests to run at once, and the workflow passes it on', () => {
    for (const leg of matrixFor('push')) {
      expect(leg.workers, leg.name).toBeGreaterThanOrEqual(1);
      // The hosted runner has four vCPUs, and one of them serves the app.
      expect(leg.workers, leg.name).toBeLessThanOrEqual(3);
    }
    expect(workflow).toContain('PW_WORKERS: ${{ matrix.workers }}');
  });

  it('points each special project at its own dev server and the rest at the default one', () => {
    const servers: Record<string, string> = {
      'supabase-chromium': 'supabase',
      'test-site-chromium': 'test-site',
    };
    for (const leg of matrixFor('push')) {
      expect(leg.servers).toBe(servers[leg.project] ?? 'default');
    }
  });

  it('installs the engine each project actually launches', () => {
    const expected: Record<string, string> = {
      chromium: 'chromium',
      'Mobile Chrome': 'chromium',
      'supabase-chromium': 'chromium',
      firefox: 'firefox',
      webkit: 'webkit',
      'Mobile Safari': 'webkit',
      'test-site-chromium': 'chromium',
    };
    for (const leg of matrixFor('push')) expect(leg.engine).toBe(expected[leg.project]);
  });
});

describe('the workflow that consumes it', () => {
  it('keeps a job named "E2E Tests" that the deploy waits on', () => {
    // The old single job had this name; anything that waits on it by name (a
    // required status check) has to keep finding it.
    expect(workflow).toMatch(/e2e-gate:\n\s+name: E2E Tests/);
    expect(workflow).toMatch(/needs: \[lint, build, test, rls, e2e-gate, security\]/);
  });

  it('reports the gate even when a leg fails or is cancelled', () => {
    const gate = workflow.slice(workflow.indexOf('  e2e-gate:'), workflow.indexOf('  security:'));
    expect(gate).toMatch(/if: always\(\)/);
  });

  it('makes nothing but the deploy wait for lint', () => {
    const waiting = [...workflow.matchAll(/^    needs: (.*)$/gm)].filter((m) =>
      /\blint\b/.test(m[1])
    );
    expect(waiting).toHaveLength(1);
    expect(waiting[0][1]).toContain('e2e-gate');
  });

  it('gives every job that does real work a time limit', () => {
    // The default is six hours, and a run on main that hangs holds up the next one.
    const jobs = workflow
      .slice(workflow.indexOf('\njobs:\n'))
      .split(/^  (?=[a-z0-9-]+:\n)/m)
      .slice(1);
    const unlimited = jobs
      .filter((job) => !/^    timeout-minutes: \d+$/m.test(job))
      .map((job) => job.slice(0, job.indexOf(':')));
    expect(jobs.length).toBeGreaterThanOrEqual(9);
    expect(unlimited).toEqual([]);
  });

  it('tests the production build, not the dev server', () => {
    expect(workflow).toMatch(/PW_TARGET: build/);
    expect(config).toContain("process.env.PW_TARGET === 'build'");
  });

  it('checks the coverage floor on the merged unit suite, under the old name', () => {
    expect(workflow).toMatch(
      /\n  test:\n\s+name: Unit Tests\n\s+runs-on: ubuntu-latest\n\s+needs: unit\n/
    );
    const merge = workflow.match(/run: (.*--merge-reports.*)/);
    expect(merge?.[1]).toContain('test:coverage');
    expect(merge?.[1]).not.toContain('thresholds');
    // Every shard that is asked for has to exist, or part of the suite never runs.
    const shards = workflow.match(/shard: \[([\d, ]+)\]/)?.[1].split(',').length;
    expect(workflow).toContain(`--shard=\${{ matrix.shard }}/${shards}`);
  });

  it('lets one failing browser leave the others running', () => {
    expect(workflow).toMatch(/fail-fast: false/);
  });
});
