import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronUp, Gauge, MessageSquareDiff, RefreshCw, UploadCloud, Wrench } from 'lucide-react';
import { AI_MODELS } from '../../../services/aiModels';
import { useEscapeKey } from '../../../hooks/useEscapeKey';
import { type FixKind, type FixTotals, describeFixes } from './repairPlan';
import { STUDIO_PRIMARY, STUDIO_SECONDARY, STUDIO_WAITING } from './studioButtons';

/**
 * What can be done with the ticked rows.
 *
 * This was a row of fourteen buttons and an engine picker, most of them greyed out at any one
 * time. Two of them are what the studio is for, Check Quality and Fix, and those stay on the
 * bar. The rest are in More. A button for something that is waiting (suggestions to read, a run
 * to retry, repairs to share) is there only while it is.
 */
interface ActionBarProps {
  selected: number;
  selectionSummary: string;
  onClearSelection: () => void;
  /** A question is being worked on in the panel, so no run can start. */
  busy: boolean;
  fixes: FixTotals;
  /** Questions Check Quality would read, and sample answers Re-mark would mark. */
  checks: number;
  remarks: number;
  onFix: (only: FixKind | null) => void;
  onCheck: () => void;
  onRemark: () => void;
  waiting: number;
  onReview: () => void;
  failed: number;
  failedLabel: string;
  onRetry: () => void;
  isLogOpen: boolean;
  onToggleLog: () => void;
  unshared: number;
  onShare: () => void;
  /** The one course or topic the selection comes down to, when it does. */
  fileTarget: string | null;
  courseName: string | null;
  gapCount: number;
  practiceGapCount: number;
  hasExportRows: boolean;
  selectedQuestionCount: number;
  onExport: (mode: 'whole' | 'selected' | 'noQuestions' | 'noPracticeQuestions') => void;
  onImport: () => void;
  onCopyInstructions: () => void;
  onHistory?: () => void;
  clearable: number | null;
  onClearQuestions: () => void;
  engine: string;
  onEngine: (id: string) => void;
}

const ONE_REPAIR: { kind: FixKind; label: string; title: string }[] = [
  { kind: 'questions', label: 'Write Questions', title: 'For each dot point that has none' },
  { kind: 'wording', label: 'Reword Questions', title: 'Proposed, for you to accept or not' },
  { kind: 'guides', label: 'Marking Guides', title: 'Write missing ones, propose better ones' },
  {
    kind: 'terms',
    label: 'Syllabus Terms',
    title: 'Remove what is not a term, add what is missing',
  },
  { kind: 'outcomes', label: 'Link Outcomes', title: 'For each question with none linked' },
  { kind: 'samples', label: 'Draft Samples', title: 'For each question with no sample answer' },
];

const MENU_ITEM =
  'w-full flex items-center justify-between gap-4 px-3 h-11 sm:h-9 rounded-lg text-left text-sm font-medium text-slate-200 light:text-slate-800 hover:bg-white/10 light:hover:bg-slate-200 disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const MENU_HEADING = 't-label px-3 pt-2 pb-1 text-slate-400 light:text-slate-600';
const count = (n: number) => n.toLocaleString('en-GB');

const MoreMenu: React.FC<ActionBarProps> = (props) => {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const engineId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  useEscapeKey(open, close);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>('button:not([disabled]), select')?.focus();
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const item = (
    label: string,
    n: number | null,
    enabled: boolean,
    title: string,
    run: () => void,
    tone = ''
  ) => (
    <button
      key={label}
      type="button"
      disabled={props.busy || !enabled}
      title={title}
      onClick={() => {
        close();
        run();
      }}
      className={`${MENU_ITEM} ${tone}`}
    >
      <span>{label}</span>
      {n !== null && <span className="font-mono text-xs tabular-nums">{count(n)}</span>}
    </button>
  );

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className={STUDIO_SECONDARY}
      >
        More
        <ChevronUp className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="More actions"
          className="fixed inset-x-3 bottom-20 sm:absolute sm:inset-x-auto sm:bottom-full sm:right-0 sm:mb-2 z-popover sm:w-72 max-h-[70vh] overflow-y-auto custom-scrollbar p-1.5 rounded-2xl shadow-lg animate-fade-in bg-surface-elevated border border-white/10 light:border-slate-500"
        >
          <p className={MENU_HEADING}>One repair only</p>
          {ONE_REPAIR.map(({ kind, label, title }) => {
            const n = props.fixes.kinds[kind];
            return item(label, n, n > 0, title, () => props.onFix(kind));
          })}
          {item(
            'Re-mark Samples',
            props.remarks,
            props.remarks > 0,
            'Mark every sample answer again, and set its band from its mark',
            props.onRemark
          )}
          <p className={MENU_HEADING}>Selection exports</p>
          <p className="px-3 pb-1 text-xs text-slate-400 light:text-slate-600">
            {props.courseName
              ? `${count(props.selectedQuestionCount)} checked ${props.selectedQuestionCount === 1 ? 'question' : 'questions'} will be included, along with checked empty dot points.`
              : 'Tick items in one course to export or import JSON.'}
          </p>
          {item(
            'Copy AI instructions',
            null,
            !!props.courseName,
            'Copy instructions for editing this Studio JSON with an AI',
            props.onCopyInstructions
          )}
          {item(
            'Export JSON',
            null,
            props.fileTarget !== null,
            props.fileTarget ? `Save "${props.fileTarget}" as a file` : 'Tick one topic or course',
            () => props.onExport('whole')
          )}
          <p className={MENU_HEADING}>Course-wide gaps only</p>
          {props.courseName && (
            <p className="px-3 pb-1 text-xs text-slate-400 light:text-slate-600">
              These exports scan all of {props.courseName} and contain only dot points with empty
              question lists.
            </p>
          )}
          {item(
            'Export No Questions JSON',
            props.courseName ? props.gapCount : null,
            props.gapCount > 0,
            'Save every empty dot point in this course',
            () => props.onExport('noQuestions')
          )}
          {props.practiceGapCount > props.gapCount && (
            <>
              {item(
                'Export No Practice JSON',
                props.practiceGapCount,
                true,
                'Include empty dot points and those with only past HSC questions',
                () => props.onExport('noPracticeQuestions')
              )}
              <p className="px-3 pb-1 text-xs text-slate-400 light:text-slate-600">
                No Practice also includes points with only past HSC questions. Paper content is
                excluded.
              </p>
            </>
          )}
          <p className={MENU_HEADING}>Import and publishing</p>
          {item(
            'Import JSON…',
            null,
            props.courseName !== null,
            props.courseName ? `Import into ${props.courseName}` : 'Tick items in one course',
            props.onImport
          )}
          {props.onHistory &&
            item(
              'Publishing history',
              null,
              props.courseName !== null,
              props.courseName
                ? 'Review or roll back shared changes for this course'
                : 'Tick items in one course',
              props.onHistory
            )}
          <label htmlFor={engineId} className={`${MENU_HEADING} block`}>
            AI for these runs
          </label>
          <select
            id={engineId}
            value={props.engine}
            onChange={(e) => props.onEngine(e.target.value)}
            className="mx-3 mb-2 w-[calc(100%-1.5rem)] bg-black/40 light:bg-slate-50 border border-white/10 light:border-slate-400 rounded-lg px-3 h-11 sm:h-9 text-base sm:text-sm text-white light:text-slate-900 cursor-pointer"
          >
            <option value="default">The app’s usual choice</option>
            {AI_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <div className="border-t border-white/10 light:border-slate-300 pt-1">
            {item(
              'Clear Questions',
              props.clearable,
              props.clearable !== null,
              'Delete every question under the ticked rows, and keep the syllabus',
              props.onClearQuestions,
              '!text-red-400 light:!text-red-700'
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const ActionBar: React.FC<ActionBarProps> = (props) => {
  const { selected, busy, fixes, checks, waiting, failed, unshared } = props;
  const does = describeFixes(fixes);
  return (
    /* The words sit beside the buttons, on the right, because notices dock at the bottom left
       and a run reports in one. */
    <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-3 py-3">
      <div className="min-w-0 w-full lg:w-auto lg:text-right">
        {selected === 0 ? (
          <p className="text-sm text-slate-300 light:text-slate-700">
            Click a question to read it. Tick a course, topic or question to check or fix it.
          </p>
        ) : (
          <>
            <p className="flex flex-wrap items-center lg:justify-end gap-x-3 text-sm font-semibold text-white light:text-slate-900">
              {props.selectionSummary}
              {props.courseName && props.hasExportRows && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => props.onExport('selected')}
                  title={`Download ${count(props.selectedQuestionCount)} checked questions and any checked empty dot points`}
                  className={STUDIO_SECONDARY}
                >
                  Export Selected JSON
                </button>
              )}
              <button
                type="button"
                onClick={props.onClearSelection}
                className="t-label text-slate-400 light:text-slate-600 hover:text-white light:hover:text-slate-900 underline underline-offset-2"
              >
                Clear Selection ({count(selected)})
              </button>
            </p>
            <p className="text-xs text-slate-300 light:text-slate-700">
              {does ? `Fix: ${does}` : 'Nothing here needs fixing.'}
            </p>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {waiting > 0 && (
          <button
            type="button"
            onClick={props.onReview}
            title="Read each suggested change beside what it replaces"
            className={STUDIO_WAITING}
          >
            <MessageSquareDiff className="w-4 h-4" /> Review Suggestions ({count(waiting)})
          </button>
        )}
        {(failed > 0 || props.isLogOpen) && (
          <button
            type="button"
            aria-expanded={props.isLogOpen}
            onClick={props.onToggleLog}
            className={STUDIO_SECONDARY}
          >
            {props.isLogOpen ? 'Hide Log' : 'Show Log'}
          </button>
        )}
        {failed > 0 && (
          <button
            type="button"
            onClick={props.onRetry}
            disabled={busy}
            title={`Run what failed in the last "${props.failedLabel}" run again`}
            className={STUDIO_WAITING}
          >
            <RefreshCw className="w-4 h-4" /> Retry Failed ({count(failed)})
          </button>
        )}
        {unshared > 0 && (
          <button
            type="button"
            onClick={props.onShare}
            disabled={busy}
            title="Send the changed questions to the shared library, where they wait for review"
            className={STUDIO_WAITING}
          >
            <UploadCloud className="w-4 h-4" /> Sync to Library ({count(unshared)})
          </button>
        )}
        <button
          type="button"
          onClick={props.onCheck}
          disabled={busy || checks === 0}
          title="Have the AI score each ticked question against the question standard. Past HSC questions are left out."
          className={STUDIO_SECONDARY}
        >
          <Gauge className="w-4 h-4" /> Check Quality ({count(checks)})
        </button>
        <button
          type="button"
          onClick={() => props.onFix(null)}
          disabled={busy || fixes.items === 0}
          title="Fill what is missing, and propose changes to what is not right"
          className={STUDIO_PRIMARY}
        >
          <Wrench className="w-4 h-4" /> Fix ({count(fixes.items)})
        </button>
        <MoreMenu {...props} />
      </div>
    </div>
  );
};

export default ActionBar;
