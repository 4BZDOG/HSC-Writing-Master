import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Gauge, Pencil, Wrench, X } from 'lucide-react';
import type { Prompt } from '../../../types';
import { diffWords, type DiffSegment } from '../../../utils/textDiff';
import { renderFormattedText } from '../../../utils/renderUtils';
import { useEscapeKey } from '../../../hooks/useEscapeKey';
import { SECTION_TITLE, TOOL_CLOSE, TOOL_RAIL, TOOL_WELL } from '../../../utils/adminChrome';
import AiErrorNotice from '../../AiErrorNotice';
import AiWaitLine from '../../AiWaitLine';
import { AUDIT_TONE } from './AuditPieces';
import { STANDARD_SCORE, type TreeNode, auditFilter, rowProblems } from './auditModel';
import type { Suggestion } from './suggestions';
import { STUDIO_PRIMARY, STUDIO_SECONDARY } from './studioButtons';

/**
 * One question, read and mended in place.
 *
 * The tree could only show the first words of a question, and nothing in the studio could change
 * them, so a curator who found a weak question had to leave, find it again in the workspace and
 * reword it there. This shows the whole question, says in words what is wrong with it, and puts
 * a proposed change beside what it replaces, to accept or not.
 */
interface QuestionPanelProps {
  node: TreeNode;
  /** The course and the dot point it sits under. */
  courseName: string;
  suggestion: Suggestion | null;
  /** This suggestion's place among those waiting, from 1. */
  position: number;
  waiting: number;
  canFix: boolean;
  /** What is running for this question. */
  busy: 'fix' | 'check' | null;
  /** Something else is running, so nothing here can start. */
  locked: boolean;
  error: string | null;
  onClose: () => void;
  onStep: (by: 1 | -1) => void;
  onAccept: () => void;
  onAcceptAll: () => void;
  onKeep: () => void;
  onFix: () => void;
  onCheck: () => void;
  onSave: (text: { question: string; scenario: string }) => void;
  onResolveFlag: () => void;
}

const BODY_TEXT =
  'text-[15px] leading-relaxed whitespace-pre-wrap text-slate-100 light:text-slate-900';
const CAPTION = 't-label text-slate-400 light:text-slate-600';

// Underlined and struck through as well as tinted, so the change does not rest on colour.
const MARK: Record<DiffSegment['op'], string> = {
  equal: '',
  insert:
    'bg-emerald-500/15 light:bg-emerald-200/80 text-emerald-200 light:text-emerald-900 underline decoration-2 underline-offset-[3px] px-0.5',
  delete:
    'bg-rose-500/10 light:bg-rose-200/80 text-rose-300 light:text-rose-800 line-through decoration-2 px-0.5',
};

const Side: React.FC<{ segments: DiffSegment[]; hide: DiffSegment['op'] }> = ({
  segments,
  hide,
}) => (
  <p className={BODY_TEXT}>
    {segments
      .filter((s) => s.op !== hide)
      .map((s, i) => {
        const text = hide === 'insert' ? (s.original ?? s.value) : s.value;
        // The space after a changed word stays outside its mark.
        const words = text.trimEnd();
        return (
          <React.Fragment key={i}>
            <span className={MARK[s.op]}>{words}</span>
            {text.slice(words.length)}
          </React.Fragment>
        );
      })}
  </p>
);

/** What is there now and what is proposed, one above the other, each with its own words marked. */
const Compare: React.FC<{ title: string; before: string; after: string }> = ({
  title,
  before,
  after,
}) => {
  const segments = useMemo(() => diffWords(before, after), [before, after]);
  return (
    <section aria-label={title}>
      <h4 className={`${SECTION_TITLE} mb-2`}>{title}</h4>
      <div
        className={`${TOOL_WELL} rounded-xl border border-white/10 light:border-slate-300 divide-y divide-white/10 light:divide-slate-300`}
      >
        <div className="px-4 py-3">
          <p className={`${CAPTION} mb-1`}>Now</p>
          {before.trim() ? (
            <Side segments={segments} hide="insert" />
          ) : (
            <p className="text-sm italic text-slate-400 light:text-slate-600">Nothing</p>
          )}
        </div>
        <div className="px-4 py-3">
          <p className={`${CAPTION} mb-1`}>Suggested</p>
          <Side segments={segments} hide="delete" />
        </div>
      </div>
    </section>
  );
};

const Block: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section>
    <h4 className={`${SECTION_TITLE} mb-2`}>{title}</h4>
    {children}
  </section>
);

const EDIT_BOX =
  'w-full rounded-xl border border-white/15 light:border-slate-400 bg-black/20 light:bg-surface px-3 py-2.5 text-base sm:text-[15px] leading-relaxed text-white light:text-slate-900 focus:outline-none focus:border-indigo-500';

const QuestionPanel: React.FC<QuestionPanelProps> = ({
  node,
  courseName,
  suggestion,
  position,
  waiting,
  canFix,
  busy,
  locked,
  error,
  onClose,
  onStep,
  onAccept,
  onAcceptAll,
  onKeep,
  onFix,
  onCheck,
  onSave,
  onResolveFlag,
}) => {
  const prompt = node.dataRef as Prompt;
  const [draft, setDraft] = useState<{ question: string; scenario: string } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const editing = draft !== null;

  // Another question starts at its top, and never with the last one's edit.
  useEffect(() => {
    setDraft(null);
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [node.id]);

  useEscapeKey(true, () => (editing ? setDraft(null) : onClose()));

  const problems = rowProblems(node);
  const flagged = problems.some((p) => p.filter === 'flagged');
  const after = suggestion?.after;
  const past = prompt.isPastHSC
    ? [
        'NESA HSC',
        prompt.hscYear,
        prompt.hscQuestionNumber && `Question ${prompt.hscQuestionNumber}`,
      ]
        .filter(Boolean)
        .join(' ')
    : '';
  const off = locked || busy !== null;

  return (
    <aside
      aria-label="Question"
      tabIndex={-1}
      data-question-panel
      className={`absolute inset-0 z-30 lg:static lg:z-auto lg:w-[28rem] 2xl:w-[38rem] shrink-0 flex flex-col outline-none lg:border-l border-white/10 light:border-slate-300 ${TOOL_RAIL}`}
    >
      <div className="flex items-center gap-2 pl-5 pr-3 py-2 border-b border-white/10 light:border-slate-300">
        <div className="min-w-0 flex-1">
          <p className={`${CAPTION} truncate`}>{courseName}</p>
          <p
            className="text-xs truncate text-slate-300 light:text-slate-700"
            title={node.dotPointText}
          >
            {node.dotPointText}
          </p>
        </div>
        {suggestion && waiting > 1 && (
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => onStep(-1)}
              aria-label="Previous suggestion"
              className={TOOL_CLOSE}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className={`${CAPTION} tabular-nums`}>
              {position} of {waiting}
            </span>
            <button
              type="button"
              onClick={() => onStep(1)}
              aria-label="Next suggestion"
              className={TOOL_CLOSE}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the question"
          className={TOOL_CLOSE}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div
        ref={bodyRef}
        className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 py-5 space-y-6"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={CAPTION}>{prompt.verb}</span>
          <span className={CAPTION}>
            {prompt.totalMarks} mark{prompt.totalMarks === 1 ? '' : 's'}
          </span>
          {past && <span className={CAPTION}>{past}</span>}
          {prompt.qualityScore !== undefined && (
            <span
              className={`t-label ${
                prompt.qualityScore >= STANDARD_SCORE
                  ? 'text-emerald-400 light:text-emerald-800'
                  : 'text-fuchsia-400 light:text-fuchsia-800'
              }`}
            >
              Standard {prompt.qualityScore} of 100
            </span>
          )}
        </div>

        {editing ? (
          <>
            <Block title="Question">
              <textarea
                aria-label="Question"
                autoFocus
                rows={5}
                value={draft.question}
                onChange={(e) => setDraft({ ...draft, question: e.target.value })}
                className={EDIT_BOX}
              />
            </Block>
            <Block title="Scenario">
              <textarea
                aria-label="Scenario"
                rows={9}
                value={draft.scenario}
                onChange={(e) => setDraft({ ...draft, scenario: e.target.value })}
                className={EDIT_BOX}
              />
            </Block>
          </>
        ) : (
          <>
            {after?.question !== undefined ? (
              <Compare title="Question" before={prompt.question} after={after.question} />
            ) : (
              <p className={`${BODY_TEXT} !text-base font-semibold`}>
                {renderFormattedText(prompt.question, undefined, prompt.verb)}
              </p>
            )}
            {after?.verb && (
              <Block title="Verb Tag">
                <p className="text-sm text-slate-200 light:text-slate-800">
                  {prompt.verb} becomes {after.verb}. The tag sets the highest band an answer can
                  reach, so the bands of its sample answers are worked out again.
                </p>
              </Block>
            )}
            {after?.scenario !== undefined ? (
              <Compare title="Scenario" before={prompt.scenario ?? ''} after={after.scenario} />
            ) : (
              prompt.scenario?.trim() && (
                <Block title="Scenario">
                  <div className="text-sm leading-relaxed text-slate-300 light:text-slate-800">
                    {renderFormattedText(prompt.scenario)}
                  </div>
                </Block>
              )
            )}
            {after?.markingCriteria !== undefined && (
              <Compare
                title="Marking Guide"
                before={prompt.markingCriteria ?? ''}
                after={after.markingCriteria}
              />
            )}
            {suggestion && suggestion.reasons.length > 0 && (
              <Block title="Why">
                <ul className="list-disc pl-5 space-y-1 text-sm text-slate-200 light:text-slate-800">
                  {suggestion.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </Block>
            )}
            {suggestion && suggestion.remaining.length > 0 && (
              <Block title="Still Not Right">
                <ul className="list-disc pl-5 space-y-1 text-sm text-amber-300 light:text-amber-800">
                  {suggestion.remaining.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </Block>
            )}
            <Block title={problems.length > 0 ? 'What Is Wrong' : 'Nothing Wrong Found'}>
              {problems.length > 0 ? (
                <ul className="space-y-2.5">
                  {problems.map((p) => (
                    <li key={`${p.label}-${p.detail}`} className="flex items-start gap-2.5">
                      <span
                        className={`t-label shrink-0 px-1.5 py-0.5 rounded-lg border ${AUDIT_TONE[auditFilter(p.filter).tone].badge}`}
                      >
                        {p.label}
                      </span>
                      <span className="text-sm leading-snug text-slate-200 light:text-slate-800">
                        {p.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-300 light:text-slate-700">
                  {prompt.isPastHSC
                    ? 'NESA wrote this question, so its wording and its terms are left alone.'
                    : prompt.qualityScore === undefined
                      ? 'The app’s own rules found nothing. Check Quality has the AI read it against the question standard.'
                      : 'It meets the question standard.'}
                </p>
              )}
            </Block>
            {!after?.markingCriteria && prompt.markingCriteria?.trim() && (
              <details className="group">
                <summary
                  className={`${SECTION_TITLE} cursor-pointer select-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                >
                  Marking Guide
                </summary>
                <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-slate-300 light:text-slate-800">
                  {prompt.markingCriteria}
                </p>
              </details>
            )}
          </>
        )}
      </div>

      <div className="border-t border-white/10 light:border-slate-300 px-5 py-3 space-y-3">
        {error && <AiErrorNotice title="That did not work" message={error} />}
        {busy ? (
          <AiWaitLine
            wait={busy === 'fix' ? 'refine' : 'quality'}
            steps={
              busy === 'fix'
                ? ['Reading the question and its faults…', 'Writing the repair…']
                : ['Reading it against the question standard…', 'Writing its score…']
            }
            className="min-h-11 sm:min-h-10"
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {editing ? (
              <>
                <button
                  type="button"
                  className={STUDIO_PRIMARY}
                  disabled={off || !draft.question.trim()}
                  onClick={() => {
                    onSave({ question: draft.question.trim(), scenario: draft.scenario.trim() });
                    setDraft(null);
                  }}
                >
                  <Check className="w-4 h-4" /> Save
                </button>
                <button type="button" className={STUDIO_SECONDARY} onClick={() => setDraft(null)}>
                  Cancel
                </button>
              </>
            ) : suggestion ? (
              <>
                <button type="button" className={STUDIO_PRIMARY} disabled={off} onClick={onAccept}>
                  <Check className="w-4 h-4" /> Accept
                </button>
                <button
                  type="button"
                  className={STUDIO_SECONDARY}
                  disabled={off}
                  onClick={onKeep}
                  title="Keep the question as it is, and stop listing its wording"
                >
                  Keep Original
                </button>
                {waiting > 1 && (
                  <button
                    type="button"
                    className={`${STUDIO_SECONDARY} ml-auto`}
                    disabled={off}
                    onClick={onAcceptAll}
                  >
                    Accept All ({waiting})
                  </button>
                )}
              </>
            ) : (
              <>
                {canFix && (
                  <button type="button" className={STUDIO_PRIMARY} disabled={off} onClick={onFix}>
                    <Wrench className="w-4 h-4" /> Fix This Question
                  </button>
                )}
                {!prompt.isPastHSC && (
                  <>
                    <button
                      type="button"
                      className={STUDIO_SECONDARY}
                      disabled={off}
                      onClick={onCheck}
                    >
                      <Gauge className="w-4 h-4" /> Check Quality
                    </button>
                    <button
                      type="button"
                      className={STUDIO_SECONDARY}
                      disabled={off}
                      onClick={() =>
                        setDraft({ question: prompt.question, scenario: prompt.scenario ?? '' })
                      }
                    >
                      <Pencil className="w-4 h-4" /> Edit
                    </button>
                  </>
                )}
                {flagged && (
                  <button
                    type="button"
                    className={STUDIO_SECONDARY}
                    disabled={off}
                    onClick={onResolveFlag}
                  >
                    Mark Report Resolved
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

export default QuestionPanel;
