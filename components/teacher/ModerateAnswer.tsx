import React, { useId, useState } from 'react';
import type { ClassAttempt, QuestionPlace } from '../../utils/classRecords';
import { bandOf } from '../../utils/moderation';
import { HUB_BUTTON, HUB_INPUT, HUB_PRIMARY } from './hubUi';

/**
 * Under one answer: the answer itself and the AI's feedback to read, and the
 * teacher's own mark to set, change or take off.
 */
const ModerateAnswer: React.FC<{
  attempt: ClassAttempt;
  places: Map<string, QuestionPlace>;
  onSave: (mark: number | null, note: string) => void;
}> = ({ attempt, places, onSave }) => {
  const id = useId();
  const mod = attempt.moderation;
  const [editing, setEditing] = useState(false);
  const [mark, setMark] = useState(String(mod?.mark ?? attempt.result.overallMark));
  const [note, setNote] = useState(mod?.note ?? '');
  const parsed = Number(mark);
  const valid =
    mark.trim() !== '' && Number.isInteger(parsed) && parsed >= 0 && parsed <= attempt.totalMarks;

  const open = () => {
    setMark(String(mod?.mark ?? attempt.result.overallMark));
    setNote(mod?.note ?? '');
    setEditing(true);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    onSave(parsed, note);
    setEditing(false);
  };

  const criteria = attempt.result.criteria ?? [];

  return (
    <div className="space-y-2">
      {mod && !editing && (
        <div className="rounded-lg border border-emerald-300/60 dark:border-emerald-400/30 bg-emerald-50/60 dark:bg-emerald-400/10 px-3 py-2 text-sm">
          <p className="text-primary">
            <span className="font-semibold">
              Your mark: {mod.mark}/{attempt.totalMarks} (Band {bandOf(attempt, mod.mark, places)})
            </span>
            <span className="text-secondary">
              {' '}
              · The AI gave {attempt.result.overallMark}/{attempt.totalMarks}
            </span>
          </p>
          {mod.note && <p className="mt-1 text-secondary whitespace-pre-wrap">{mod.note}</p>}
        </div>
      )}

      {editing ? (
        <form onSubmit={save} className="space-y-2 rounded-lg bg-surface-inset p-3">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${id}-mark`} className="text-sm font-semibold text-primary">
              Your mark (out of {attempt.totalMarks})
            </label>
            <input
              id={`${id}-mark`}
              type="number"
              inputMode="numeric"
              min={0}
              max={attempt.totalMarks}
              step={1}
              value={mark}
              onChange={(e) => setMark(e.target.value)}
              className={`${HUB_INPUT} w-20`}
              aria-invalid={!valid}
            />
            {valid && (
              <span className="text-xs text-secondary">Band {bandOf(attempt, parsed, places)}</span>
            )}
          </div>
          <label htmlFor={`${id}-note`} className="sr-only">
            Note (optional)
          </label>
          <textarea
            id={`${id}-note`}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note for your records (optional)"
            className={`${HUB_INPUT} w-full`}
          />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={HUB_PRIMARY} disabled={!valid}>
              Save mark
            </button>
            <button type="button" className={HUB_BUTTON} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={HUB_BUTTON} onClick={open}>
            {mod ? 'Change your mark' : 'Moderate this mark'}
          </button>
          {mod && (
            <button type="button" className={HUB_BUTTON} onClick={() => onSave(null, '')}>
              Use the AI’s mark
            </button>
          )}
        </div>
      )}

      <details className="group text-sm">
        <summary className="cursor-pointer select-none text-secondary can-hover:hover:text-primary font-semibold min-h-11 sm:min-h-0 flex items-center">
          Read the answer and the AI’s marking
        </summary>
        <div className="mt-2 space-y-3 rounded-lg bg-surface-inset p-3">
          <p className="whitespace-pre-wrap leading-relaxed text-primary max-h-72 overflow-y-auto custom-scrollbar">
            {attempt.draft || 'The answer was not included.'}
          </p>
          {criteria.length > 0 && (
            <ul className="space-y-1">
              {criteria.map((c, i) => (
                <li key={i} className="flex justify-between gap-3 text-secondary">
                  <span className="min-w-0">{c.criterion}</span>
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    {c.mark}/{c.maxMark}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {attempt.result.overallFeedback && (
            <p className="text-secondary leading-relaxed">{attempt.result.overallFeedback}</p>
          )}
        </div>
      </details>
    </div>
  );
};

export default ModerateAnswer;
