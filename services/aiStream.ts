/**
 * The browser's end of the progress stream (api/_lib/progressStream.ts): one JSON object a
 * line, ending with the result a plain JSON response would have been.
 */

export const PROGRESS_STREAM_TYPE = 'application/x-ndjson';

/** What the server says about an answer that is still being written. */
export type AiStreamEvent =
  | {
      type: 'stage';
      stage: 'thinking' | 'writing' | 'rewriting';
      /** Criteria marked so far. */
      criteria?: number;
      /** Words written so far of the improved answer. */
      words?: number;
    }
  /** The whole marking, as JSON text, while its improved answer is still being written. */
  | { type: 'marking'; text: string };

export interface AiStreamResult {
  status: number;
  body: unknown;
}

/** True when the server answered with a stream. An older server, or a mock, answers in JSON. */
export const isProgressStream = (res: Response): boolean =>
  !!res.body && !!res.headers?.get?.('content-type')?.includes(PROGRESS_STREAM_TYPE);

/**
 * Reads the stream to its result, passing on each event. Throws when the connection ends
 * first; the caller's retry then sends the same submit id, so the server replays the answer
 * or says it is still being marked, and never charges it twice.
 */
export const readProgressStream = async (
  res: Response,
  onEvent: (event: AiStreamEvent) => void
): Promise<AiStreamResult> => {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let result: AiStreamResult | null = null;

  const take = (line: string): void => {
    if (!line.trim()) return;
    let event: { type?: unknown; status?: unknown; body?: unknown };
    try {
      event = JSON.parse(line);
    } catch {
      return; // A line cut off by a dropped connection. The missing result says so below.
    }
    if (event.type === 'result' && typeof event.status === 'number') {
      result = { status: event.status, body: event.body };
    } else if (event.type === 'stage' || event.type === 'marking') {
      try {
        onEvent(event as AiStreamEvent);
      } catch {
        /* showing progress must not break the marking */
      }
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      lines.forEach(take);
      if (done) break;
    }
  } catch {
    /* the connection dropped: fall through to the check below */
  }
  take(pending);
  if (!result) {
    throw Object.assign(new Error('The connection to the AI service was lost.'), { status: 503 });
  }
  return result;
};
