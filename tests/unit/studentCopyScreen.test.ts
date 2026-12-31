import { beforeEach, describe, expect, it, vi } from 'vitest';

const runAiProxy = vi.fn();
vi.mock('../../api/_lib/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/_lib/providers')>()),
  runAiProxy: (...args: unknown[]) => runAiProxy(...args),
}));

import { screenStudentCopy } from '../../api/_lib/qualityScreen';

type Keys = Parameters<typeof screenStudentCopy>[1];
const keys = {} as Keys;

const reply = (json: Record<string, unknown>) => ({
  status: 200,
  body: { text: JSON.stringify(json) },
});
const clean = {
  score: 80,
  personal_details: false,
  safeguarding: false,
  hateful: false,
  summary: 'A clear answer.',
};

beforeEach(() => {
  runAiProxy.mockReset();
});

describe('the copy screen reads each flag', () => {
  it('passes a clean answer with every flag clear', async () => {
    runAiProxy.mockResolvedValueOnce(reply(clean));
    const verdict = await screenStudentCopy('An answer about federation.', keys);
    expect(verdict).toMatchObject({
      score: 80,
      personalDetails: false,
      safeguarding: false,
      hateful: false,
      instructionLike: false,
    });
  });

  it.each([
    ['personal details', { personal_details: true }, 'personalDetails'],
    ['safeguarding', { safeguarding: true }, 'safeguarding'],
    ['hateful or sexual language', { hateful: true }, 'hateful'],
  ])('reports a copy flagged for %s', async (_name, change, field) => {
    runAiProxy.mockResolvedValueOnce(reply({ ...clean, ...change }));
    const verdict = await screenStudentCopy('Some answer text.', keys);
    expect(verdict?.[field as 'personalDetails' | 'safeguarding' | 'hateful']).toBe(true);
  });

  it('holds the copy when a flag is missing or not a clear false', async () => {
    runAiProxy.mockResolvedValueOnce(reply({ score: 80, summary: 'Missing every flag.' }));
    const verdict = await screenStudentCopy('Some answer text.', keys);
    expect(verdict).toMatchObject({
      personalDetails: true,
      safeguarding: true,
      hateful: true,
    });
  });

  it('holds the copy when a flag is an unclear value rather than a false', async () => {
    runAiProxy.mockResolvedValueOnce(reply({ ...clean, hateful: 'maybe', safeguarding: 'unsure' }));
    const verdict = await screenStudentCopy('Some answer text.', keys);
    expect(verdict?.hateful).toBe(true);
    expect(verdict?.safeguarding).toBe(true);
  });

  it('gives no verdict when the reply is not usable, so the copy waits', async () => {
    runAiProxy.mockResolvedValueOnce({ status: 200, body: { text: 'not json at all' } });
    expect(await screenStudentCopy('Some answer text.', keys)).toBeNull();
  });

  it('asks about past harm, and leaves quoted language under study alone', async () => {
    runAiProxy.mockResolvedValueOnce(reply(clean));
    await screenStudentCopy('Some answer text.', keys);
    const request = runAiProxy.mock.calls[0][0] as {
      contents: { parts: Array<{ text: string }> };
    };
    const prompt = request.contents.parts[0].text;
    expect(prompt).toMatch(/now or in the past/);
    expect(prompt).toMatch(/under study/);
    expect(prompt).toMatch(/"hateful": boolean/);
  });
});
