import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { LONG_PROVIDER_TIMEOUT_MS, PROVIDER_TIMEOUT_MS } from '../../api/_lib/providerTimeout';
import { CLAIM_LEASE_SECONDS } from '../../api/_lib/submissionClaims';

/**
 * The limits on one AI call nest, and each outer one has to be the longer. When the function
 * was stopped first, the browser got a page it could not read; when a claim lapsed first, a
 * second marking could start beside one still running.
 */
const functions: Record<string, { maxDuration: number }> = JSON.parse(
  readFileSync('vercel.json', 'utf8')
).functions;
// Vercel applies the first pattern that matches.
const limitFor = (file: string): number =>
  Object.entries(functions).find(
    ([pattern]) => pattern === file || (pattern === 'api/*.ts' && /^api\/[^/]+\.ts$/.test(file))
  )![1].maxDuration;

describe('AI time limits', () => {
  it('leaves the marking function time to answer after the model runs out of its own', () => {
    expect(limitFor('api/gemini.ts') * 1000).toBeGreaterThanOrEqual(
      LONG_PROVIDER_TIMEOUT_MS + 10_000
    );
  });

  it('leaves every other function time after the shorter limit', () => {
    expect(limitFor('api/screen-contribution.ts') * 1000).toBeGreaterThanOrEqual(
      PROVIDER_TIMEOUT_MS + 5_000
    );
  });

  it('holds a submit’s claim for longer than the function can run', () => {
    expect(CLAIM_LEASE_SECONDS).toBeGreaterThan(limitFor('api/gemini.ts'));
  });
});

describe('thinking limits', () => {
  // A call that does not say how long to think gets the model's longest, and on a short task
  // that is most of the wait.
  const source = readFileSync('services/geminiService.ts', 'utf8');
  const requests = source.split(/const request = \{/).slice(1);

  it('finds the requests', () => {
    expect(requests.length).toBeGreaterThan(15);
  });

  it.each(requests.map((text, i) => [i, text] as const))('request %i says how long', (_, text) => {
    const request = text.slice(0, text.search(/generateContentWithRetry\(|\n};\n/));
    // The page reader of last resort: a web search, on a site with no page reader of its own.
    if (request.includes('googleSearch')) return;
    expect(request).toMatch(
      /thinkingConfig: (\{ thinkingBudget: \d+ \}|LIGHT_THINKING|WRITING_THINKING)/
    );
  });
});
