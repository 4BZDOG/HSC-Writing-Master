import React from 'react';
import type { DiffEdit } from '../../utils/textDiff';

interface Props {
  edits: DiffEdit[];
  excluded: Set<number>;
  onChange: (next: Set<number>) => void;
  runs: string[];
  fontSize: number;
}

export default function RevisionBuilder({ edits, excluded, onChange, runs, fontSize }: Props) {
  const [lastEdit, setLastEdit] = React.useState<number | null>(null);
  const highlight = React.useRef<HTMLSpanElement>(null);
  const answer = runs.join('').trim();
  const edit = lastEdit === null ? undefined : edits[lastEdit];
  React.useEffect(() => {
    highlight.current?.scrollIntoView?.({ block: 'center' });
  }, [excluded]);
  const count = edits.length - excluded.size;
  const words = answer.match(/\S+/g)?.length ?? 0;
  return (
    <div className="grid flex-1 min-h-0 grid-rows-[minmax(0,2fr)_minmax(0,3fr)] md:grid-rows-1 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section
        aria-label="Draft preview"
        className="overflow-y-auto custom-scrollbar px-4 sm:px-8 pb-5"
      >
        <div className="sticky top-0 flex items-center justify-between gap-2 py-3 bg-[rgb(var(--color-bg-surface))] light:bg-white">
          <h3 className="font-bold text-slate-900 dark:text-white">Draft preview</h3>
          <span className="t-label text-slate-600 dark:text-slate-300" role="status">
            {words} {words === 1 ? 'word' : 'words'} · Unmarked
          </span>
        </div>
        <p
          className="max-w-prose font-serif leading-[1.8] whitespace-pre-wrap break-words text-slate-800 dark:text-slate-100"
          style={{ fontSize }}
        >
          {!answer ? (
            'Select an edit to restore text.'
          ) : !edit ? (
            answer
          ) : (
            <>
              {runs.slice(0, edit.start).join('')}
              <span
                ref={highlight}
                className="rounded-lg bg-[rgb(var(--next-rgb)/0.18)] underline decoration-[rgb(var(--next-rgb))] underline-offset-4"
              >
                {runs.slice(edit.start, edit.end + 1).join('') || (
                  <span
                    aria-hidden="true"
                    className="inline-block h-4 w-0.5 bg-[rgb(var(--next-rgb))]"
                  />
                )}
              </span>
              {runs.slice(edit.end + 1).join('')}
            </>
          )}
        </p>
      </section>
      <section
        aria-label="Choose edits"
        className="flex flex-col min-h-0 border-t md:border-t-0 md:border-l border-slate-300 dark:border-white/15 bg-surface-inset"
      >
        <div className="flex items-center justify-between gap-1 px-4 py-1 sm:py-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Keep edits ({count}/{edits.length})
          </h3>
          <button
            type="button"
            className="min-h-11 px-2 text-sm underline underline-offset-4 text-slate-700 dark:text-slate-200"
            onClick={() => {
              setLastEdit(null);
              onChange(excluded.size ? new Set() : new Set(edits.map((_, i) => i)));
            }}
          >
            {excluded.size ? 'Select all' : 'Clear all'}
          </button>
        </div>
        <ol className="overflow-y-auto custom-scrollbar px-3 sm:px-4 pb-5 space-y-2">
          {edits.map((edit, i) => {
            const included = !excluded.has(i);
            return (
              <li key={edit.start}>
                <label
                  className={`flex gap-3 cursor-pointer border p-3 rounded-xl text-sm leading-relaxed break-words ${included ? 'bg-white dark:bg-white/[0.05] border-slate-400 dark:border-white/25' : 'border-slate-300 dark:border-white/10'}`}
                >
                  <input
                    className="mt-0.5 shrink-0 h-5 w-5 accent-[rgb(var(--next-rgb))]"
                    type="checkbox"
                    checked={included}
                    onChange={() => {
                      const next = new Set(excluded);
                      if (included) next.add(i);
                      else next.delete(i);
                      setLastEdit(i);
                      onChange(next);
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block t-label mb-1 text-slate-600 dark:text-slate-300">
                      Edit {i + 1} · {edit.removed ? (edit.added ? 'Replace' : 'Remove') : 'Add'}
                    </span>
                    {edit.removed && (
                      <span className="block text-rose-800 dark:text-rose-300 line-through">
                        {edit.removed}
                      </span>
                    )}
                    {edit.added && (
                      <span className="block text-emerald-800 dark:text-emerald-200">
                        {edit.added}
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
