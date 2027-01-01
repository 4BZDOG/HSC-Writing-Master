import type { Topic } from '../../../types';
import { isOwnSample } from '../../../utils/sampleAuthorship';

// IDs have already been reconciled against this course. Update supplied fields,
// preserving order and every omitted row. The ordinary topic import uses a
// longest-text rule, which would silently discard deliberate shorter edits.
function mergeRows<T extends { id: string }>(
  existing: T[],
  incoming: T[],
  combine: (current: T, edit: T) => T
) {
  const indexes = new Map(existing.map((row, i) => [row.id, i]));
  for (const row of incoming) {
    const index = indexes.get(row.id);
    if (index === undefined) {
      indexes.set(row.id, existing.length);
      existing.push(row);
    } else {
      existing[index] = combine(existing[index], row);
    }
  }
}

export function mergeAuditTopics(existing: Topic[], incoming: Topic[]) {
  mergeRows(existing, incoming, (topic, edit) => {
    mergeRows(topic.subTopics, edit.subTopics, (sub, nextSub) => {
      mergeRows(sub.dotPoints, nextSub.dotPoints, (point, nextPoint) => {
        mergeRows(point.prompts, nextPoint.prompts, (prompt, nextPrompt) => {
          const samples = prompt.sampleAnswers ?? [];
          mergeRows(samples, nextPrompt.sampleAnswers ?? [], (sample, next) =>
            isOwnSample(sample) ||
            sample.source === 'USER' ||
            sample.withheld ||
            sample.derivedFromStudent
              ? sample
              : { ...sample, ...next }
          );
          // The shared reconciler can match by question text. A newly
          // supplied practice row must never unhide an existing paper.
          return {
            ...prompt,
            ...nextPrompt,
            ...(prompt.isPastHSC ? { isPastHSC: true } : {}),
            sampleAnswers: samples,
          };
        });
        return { ...point, ...nextPoint, prompts: point.prompts };
      });
      return { ...sub, ...nextSub, dotPoints: sub.dotPoints };
    });
    return { ...topic, ...edit, subTopics: topic.subTopics };
  });
}
