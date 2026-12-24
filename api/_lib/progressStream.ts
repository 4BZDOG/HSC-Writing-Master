/**
 * Sends a waiting browser the progress of an AI answer, then the answer, as one JSON object a
 * line (`application/x-ndjson`):
 *
 *   {"type":"stage","stage":"thinking"}
 *   {"type":"stage","stage":"writing","criteria":2}
 *   {"type":"marking","text":"{…the marking, without the improved answer…}"}
 *   {"type":"stage","stage":"rewriting","words":45}
 *   {"type":"result","status":200,"body":{…}}
 *
 * The last line is what a plain JSON response would have been, with its status, because the
 * real status was sent before the answer existed. Only a request that asks for this format
 * gets it. Every refusal is decided before the stream opens, so it keeps its own status.
 *
 * A stage says how far the answer has got and never quotes it. The marking does, so it goes
 * through `trim`, the same plan rules as the finished result (api/gemini.ts).
 */

import { createMarkingReader, createWordReader } from './answerProgress.js';

export const PROGRESS_STREAM_TYPE = 'application/x-ndjson';

/** The parts of the response this needs. `write` is absent on a host that cannot stream. */
export interface StreamableResponse {
  status: (code: number) => unknown;
  setHeader?: (name: string, value: string) => void;
  write?: (chunk: string) => unknown;
  flushHeaders?: () => void;
  end?: () => void;
}

export interface ProgressStream {
  onText: (chunk: string) => void;
  finish: (status: number, body: unknown) => void;
  /** The marking as the model wrote it, once whole. Not trimmed for the caller's plan. */
  marking: () => string | null;
  /** When the first words, and the whole marking, had been written, in ms from the start. */
  timing: () => { firstWordsMs?: number; markingMs?: number };
}

/** A line at least this often, so a phone or a proxy does not drop a quiet connection. */
const KEEP_ALIVE_MS = 10_000;
/** How many more words before the count is sent again. */
const WORD_STEP = 8;

export const wantsProgress = (accept: string | undefined): boolean =>
  !!accept?.includes(PROGRESS_STREAM_TYPE);

export const openProgressStream = (
  res: StreamableResponse,
  {
    marking,
    trim,
  }: {
    /** The answer is a marking: count its criteria, and send it before its improved answer. */
    marking: boolean;
    /** The marking as this caller's plan allows it, or null to keep it back. */
    trim: (markingText: string) => string | null;
  }
): ProgressStream | null => {
  if (!res.write || !res.end || !res.setHeader) return null;
  const started = Date.now();
  const reader = marking ? createMarkingReader() : createWordReader();
  let firstWordsMs: number | undefined;
  let markingMs: number | undefined;
  let sentStage = '';
  let sentCriteria = 0;
  let sentWords = 0;
  let open = true;

  // The student may have closed the page. The marking still finishes and is still saved.
  const send = (line: unknown): void => {
    if (!open) return;
    try {
      res.write?.(`${JSON.stringify(line)}\n`);
    } catch {
      open = false;
    }
  };

  res.status(200);
  res.setHeader('Content-Type', `${PROGRESS_STREAM_TYPE}; charset=utf-8`);
  // `no-transform` stops a proxy compressing the lines, which would hold them back.
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.flushHeaders?.();
  send({ type: 'stage', stage: 'thinking' });
  const keepAlive = setInterval(() => send({ type: 'ping' }), KEEP_ALIVE_MS);

  const report = (): void => {
    firstWordsMs ??= Date.now() - started;
    const { criteria, words, rewriting } = reader.progress();
    const stage = rewriting ? 'rewriting' : 'writing';
    if (rewriting && markingMs === undefined) {
      markingMs = Date.now() - started;
      const written = reader.marking();
      const allowed = written && trim(written);
      if (allowed) send({ type: 'marking', text: allowed });
    }
    const moved =
      stage !== sentStage || criteria !== sentCriteria || words >= sentWords + WORD_STEP;
    if (!moved) return;
    sentStage = stage;
    sentCriteria = criteria;
    sentWords = words;
    send({ type: 'stage', stage, ...(criteria ? { criteria } : {}), ...(words ? { words } : {}) });
  };

  return {
    onText: (chunk) => {
      try {
        reader.push(chunk);
        report();
      } catch {
        /* progress is a courtesy: it must not cost the student the answer */
      }
    },
    marking: reader.marking,
    finish: (status, body) => {
      clearInterval(keepAlive);
      send({ type: 'result', status, body });
      open = false;
      res.end?.();
    },
    timing: () => ({ firstWordsMs, markingMs }),
  };
};
