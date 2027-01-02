import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { QuestionBaseline } from '../../../utils/auditImportPayload';
import type { Course, Topic } from '../../../types';
import {
  previewPublication,
  publishCourse,
  publicationHistory,
  rollbackPublication,
  type PublicationBatch,
  type PublicationPreview,
} from '../../../services/adminPublishService';
import { useEscapeKey } from '../../../hooks/useEscapeKey';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { useScrollLock } from '../../../hooks/useScrollLock';
import {
  creatorBackdrop,
  CREATOR_ALERT,
  CREATOR_BODY,
  CREATOR_CLOSE,
  CREATOR_FOOTER,
  CREATOR_HEADER,
  CREATOR_KICKER,
  CREATOR_PRIMARY_BUTTON,
  CREATOR_SECONDARY_BUTTON,
  CREATOR_SHELL,
  CREATOR_TITLE,
} from '../../../utils/creatorChrome';

interface Props {
  courseId: string;
  courseName: string;
  localCourse?: Course;
  /** Absent when opened from Publishing history. */
  topics?: Topic[];
  exportRevision?: number;
  questionBaseline?: QuestionBaseline;
  onClose: () => void;
  onPublished: (topics: Topic[], rowVersions?: QuestionBaseline) => void;
  onRolledBack: (batch: PublicationBatch) => Promise<void>;
}

const names = {
  topic: 'Topic',
  subTopic: 'Sub-topic',
  dotPoint: 'Dot point',
  prompt: 'Question',
  sampleAnswer: 'Sample answer',
};

const batchDate = (batch: PublicationBatch) => new Date(batch.createdAt).toLocaleString('en-AU');

function FieldValue({ label, value, other }: { label: string; value: unknown; other: unknown }) {
  const display = (input: unknown) =>
    input == null || input === ''
      ? '(empty)'
      : typeof input === 'string'
        ? input
        : JSON.stringify(input, null, 2);
  const words = display(value).split(/(\s+)/);
  const comparison = display(other).split(/(\s+)/);
  const max = Math.min(words.length, comparison.length);
  let start = 0;
  while (start < max && words[start] === comparison[start]) start++;
  let end = 0;
  while (
    end < max - start &&
    words[words.length - 1 - end] === comparison[comparison.length - 1 - end]
  )
    end++;

  return (
    <div className="min-w-0 rounded-lg bg-surface-light p-2">
      <span className="block text-xs font-semibold">{label}</span>
      <div className="whitespace-pre-wrap break-words">
        {words.slice(0, start).join('')}
        <mark>{words.slice(start, words.length - end).join('')}</mark>
        {words.slice(words.length - end).join('')}
      </div>
    </div>
  );
}

const ChangeList = ({ changes }: Pick<PublicationPreview, 'changes'>) => {
  const additions = changes.filter((change) => change.action === 'insert');
  const updates = changes.filter((change) => change.action === 'update');
  return (
    <>
      <p className="font-semibold tabular-nums">
        {additions.length} new · {updates.length} updated
      </p>
      {(
        [
          ['Additions', additions],
          ['Edits to existing items', updates],
        ] as const
      ).map(
        ([heading, group]) =>
          group.length > 0 && (
            <section key={heading} aria-label={heading}>
              <h3 className="font-semibold">
                {heading} ({group.length})
              </h3>
              <ul className="divide-y divide-slate-200 dark:divide-white/10">
                {group.map((change) => (
                  <li key={change.kind + change.id} className="py-2 break-words">
                    <span className="block text-xs font-semibold text-muted">
                      {change.action === 'insert' ? 'New' : 'Updated'} · {names[change.kind]}
                    </span>
                    {change.label || change.id}
                    {!!change.fields?.length && (
                      <details className="mt-2">
                        <summary className="cursor-pointer underline">View changed fields</summary>
                        <dl className="mt-2 space-y-2">
                          {change.fields.map(({ field, before, after }) => (
                            <div key={field}>
                              <dt className="font-medium capitalize">
                                {field.replaceAll('_', ' ')}
                              </dt>
                              <dd className="grid gap-2 sm:grid-cols-2">
                                <FieldValue label="Before" value={before} other={after} />
                                <FieldValue label="After" value={after} other={before} />
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )
      )}
    </>
  );
};

// Server-side conflict checks cannot see private work on this device.
// Removing an inserted branch would also remove every local descendant.
function wouldLoseLocalWork(batch: PublicationBatch, course?: Course): boolean {
  if (!course) return true;
  const inserted = new Set(
    batch.changes.filter((change) => change.action === 'insert').map((change) => change.id)
  );
  for (const topic of course.topics) {
    for (const sub of topic.subTopics) {
      if (inserted.has(topic.id) && !inserted.has(sub.id)) return true;
      for (const point of sub.dotPoints) {
        if (inserted.has(sub.id) && !inserted.has(point.id)) return true;
        for (const prompt of point.prompts) {
          const removing = inserted.has(prompt.id);
          if (inserted.has(point.id) && !removing) return true;
          if (
            removing &&
            (prompt.userDraft || prompt.draftElapsedSeconds || prompt.pendingSampleAnswersId)
          )
            return true;
          for (const answer of prompt.sampleAnswers ?? []) {
            if (removing && !inserted.has(answer.id)) return true;
            if (
              inserted.has(answer.id) &&
              (answer.savedAt != null ||
                answer.source === 'USER' ||
                answer.derivedFromStudent ||
                answer.withheld)
            )
              return true;
          }
        }
      }
    }
  }
  return false;
}

export default function PublicationDialog({
  courseId,
  courseName,
  localCourse,
  topics,
  exportRevision,
  questionBaseline,
  onClose,
  onPublished,
  onRolledBack,
}: Props) {
  const [preview, setPreview] = useState<PublicationPreview | null>(null);
  const [history, setHistory] = useState<PublicationBatch[] | null>(null);
  const [batch, setBatch] = useState<PublicationBatch | null>(null);
  const blocked = batch && wouldLoseLocalWork(batch, localCourse);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const baselineConflicts = preview?.baselineConflicts;
  const usedQuestionBaseline = questionBaseline !== undefined && baselineConflicts !== undefined;
  const stale = usedQuestionBaseline
    ? baselineConflicts.length > 0
    : preview?.revision != null && exportRevision != null && preview.revision !== exportRevision;
  const close = () => {
    if (!busy) onClose();
  };
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  useEscapeKey(true, close);
  useScrollLock(true);

  useEffect(() => {
    let cancelled = false;
    async function read() {
      try {
        if (topics) {
          const result = questionBaseline
            ? await previewPublication(courseId, topics, questionBaseline)
            : await previewPublication(courseId, topics);
          if (!cancelled) setPreview(result);
        } else {
          const result = await publicationHistory(courseId);
          if (!cancelled) setHistory(result);
        }
      } catch (err) {
        if (!cancelled)
          setError(err instanceof Error ? err.message : 'Unable to load the shared changes.');
      }
    }
    void read();
    return () => {
      cancelled = true;
    };
  }, [courseId, topics, questionBaseline]);

  async function confirm() {
    if (busy || error || blocked || (stale && !reviewed)) return;
    setBusy(true);
    try {
      if (batch) {
        await rollbackPublication(courseId, batch.batchId);
        await onRolledBack(batch);
      } else if (topics && preview?.changes.length) {
        const receipt = questionBaseline
          ? await publishCourse(courseId, topics, preview.token, questionBaseline)
          : await publishCourse(courseId, topics, preview.token);
        if (!receipt.verified) throw new Error('The database did not verify this publication.');
        onPublished(topics, receipt.rowVersions);
      }
    } catch (err) {
      // A failed request can mean the server committed but the reply was
      // interrupted. Never let a second click resubmit the same preview.
      const reason = err instanceof Error ? err.message : 'Unable to confirm the operation.';
      setError(`${reason} Check Publishing history before trying again.`);
      setBusy(false);
    }
  }

  return (
    <div className={creatorBackdrop('z-critical')} onClick={close}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="publication-title"
        className={`${CREATOR_SHELL} max-w-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className={CREATOR_HEADER}>
          <div className="min-w-0 flex-1">
            <p className={CREATOR_KICKER}>{courseName}</p>
            <h2 id="publication-title" className={CREATOR_TITLE}>
              {topics
                ? 'Preview shared changes'
                : batch
                  ? 'Roll back this publication?'
                  : 'Publishing history'}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            className={CREATOR_CLOSE}
            onClick={close}
            aria-label="Close"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>
        <div className={`${CREATOR_BODY} space-y-3 text-sm`}>
          {history && !batch && (
            <p>
              <a
                href="https://github.com/4BZDOG/HSC-Writing-Master/actions/workflows/backup-publications.yml"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline underline-offset-2"
              >
                Back up publications to GitHub
              </a>{' '}
              opens the manual workflow in a new tab. Choose a course file or leave it blank for all
              courses. Review the changes before merging.
            </p>
          )}
          {error ? (
            <p role="alert" className={CREATOR_ALERT}>
              {error}
            </p>
          ) : preview ? (
            preview.changes.length ? (
              <>
                <p>
                  Publishing makes these changes available to everyone who can access this course,
                  without a separate approval. You can undo this batch in Publishing history.
                </p>
                {stale && (
                  <div className={CREATOR_ALERT}>
                    <p>
                      {usedQuestionBaseline
                        ? 'Review the flagged questions and samples. They have changed since export or their original versions could not be verified.'
                        : 'The shared library has changed since the version used by this export. Check the current values before publishing.'}
                    </p>
                    {usedQuestionBaseline && (
                      <ul className="mt-2 list-disc ps-5">
                        {baselineConflicts.map(({ id, label, kind, reason }) => (
                          <li key={id}>
                            {names[kind]} · {label} (
                            {reason === 'changed' ? 'changed' : 'original version unavailable'})
                          </li>
                        ))}
                      </ul>
                    )}
                    <label className="mt-2 flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={reviewed}
                        onChange={(event) => setReviewed(event.target.checked)}
                      />
                      I’ve reviewed the current values
                    </label>
                  </div>
                )}
                {!usedQuestionBaseline && !stale && (
                  <p className="text-muted">
                    Question versions are unavailable for this file. Compare its edits with the
                    current values below.
                  </p>
                )}
                <ChangeList changes={preview.changes} />
              </>
            ) : (
              <p role="status">The shared database already matches this file.</p>
            )
          ) : batch ? (
            <>
              <p>
                This reverses the changes published on {batchDate(batch)} for everyone. If a changed
                item has since been edited, the rollback will stop.
              </p>
              {blocked && (
                <p role="alert" className={CREATOR_ALERT}>
                  Rolling back could remove a draft, private answer or other local work. Save those
                  items separately and resolve the conflict first.
                </p>
              )}
              <ChangeList changes={batch.changes} />
            </>
          ) : history ? (
            history.length ? (
              <ul className="space-y-3">
                {history.map((item) => (
                  <li
                    key={item.batchId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/10 p-3"
                  >
                    <div>
                      <p className="font-semibold">{batchDate(item)}</p>
                      <p className="text-muted">
                        {item.count} {item.count === 1 ? 'change' : 'changes'} ·{' '}
                        {item.batchId.slice(0, 8)}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={CREATOR_SECONDARY_BUTTON}
                      onClick={() => setBatch(item)}
                    >
                      Review rollback
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No publications are available to roll back for this course.</p>
            )
          ) : (
            <p role="status">Checking the shared database…</p>
          )}
        </div>
        <footer className={CREATOR_FOOTER}>
          <button
            type="button"
            disabled={busy}
            className={CREATOR_SECONDARY_BUTTON}
            onClick={() => (batch && !error ? setBatch(null) : close())}
          >
            {batch && !error ? 'Back' : 'Close'}
          </button>
          {!error && (batch || !!preview?.changes.length) && (
            <button
              type="button"
              disabled={busy || !!blocked || (stale && !reviewed)}
              className={CREATOR_PRIMARY_BUTTON}
              onClick={() => void confirm()}
            >
              {busy ? 'Saving and verifying…' : batch ? 'Confirm rollback' : 'Publish to everyone'}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
