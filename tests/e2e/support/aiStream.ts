import type { Page } from '@playwright/test';

/**
 * Stands in for an AI call that reports its progress (api/_lib/progressStream.ts), one line at
 * a time, when the test says so. `page.route` can only answer all at once, so the page's own
 * `fetch` is replaced for `/api/gemini` alone. Call it before the app loads.
 */
export const controlAiStream = async (page: Page) => {
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    const encoder = new TextEncoder();
    const w = window as unknown as { __aiCalls: ReadableStreamDefaultController<Uint8Array>[] };
    w.__aiCalls = [];
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const { Accept } = (init?.headers ?? {}) as Record<string, string>;
      // Work that asks for no progress is work nobody is watching: it is never answered.
      if (url.includes('/api/gemini') && !Accept) return new Promise(() => {});
      if (!url.includes('/api/gemini')) return real(input, init);
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          controller.enqueue(encoder.encode('{"type":"stage","stage":"thinking"}\n'));
          w.__aiCalls.push(controller);
        },
      });
      return Promise.resolve(
        new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })
      );
    };
  });

  /** Sends one line of the latest call. The result is its last. */
  const send = async (line: { type: string; [key: string]: unknown }): Promise<void> => {
    await page.waitForFunction(
      () => (window as unknown as { __aiCalls: unknown[] }).__aiCalls.length > 0
    );
    await page.evaluate((text) => {
      const calls = (
        window as unknown as { __aiCalls: ReadableStreamDefaultController<Uint8Array>[] }
      ).__aiCalls;
      const call = calls[calls.length - 1];
      call.enqueue(new TextEncoder().encode(`${text}\n`));
      if (text.startsWith('{"type":"result"')) {
        call.close();
        calls.pop();
      }
    }, JSON.stringify(line));
  };
  /** The last line: the whole answer, as a plain reply would have carried it. */
  const finish = (answer: unknown): Promise<void> =>
    send({
      type: 'result',
      status: 200,
      body: {
        text: typeof answer === 'string' ? answer : JSON.stringify(answer),
        candidates: [{ finishReason: 'STOP' }],
      },
    });
  return { send, finish };
};
