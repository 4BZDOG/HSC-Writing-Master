import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { ToastType } from '../../hooks/useToast';
import { createPortal } from 'react-dom';
import {
  X,
  BarChart3,
  RefreshCw,
  Users,
  Layers,
  Gauge,
  Info,
  AlertTriangle,
  UserPlus,
} from 'lucide-react';
import {
  fetchClassAnalytics,
  fetchClassCohort,
  fetchMyClasses,
  type ClassAnalytics,
  type ClassCohort,
  type TeachingClass,
} from '../../services/responseService';
import { isCurriculumRemote } from '../../services/curriculumService';
import {
  enrolInClass,
  fetchClassMembers,
  removeFromClass,
  type ClassMember,
} from '../../services/classService';
import ConfirmationModal from '../ConfirmationModal';
import { commandTerms } from '../../data/commandTerms';
import { getTierBandConfig } from '../../utils/renderUtils';
import { rankByWeakness, formatBand, formatMarkFrac, NO_TIER } from '../../utils/classAnalytics';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useScrollLock } from '../../hooks/useScrollLock';
import type { PromptVerb } from '../../types';
import DataLoading from '../DataLoading';
import CohortBreakdown from './CohortBreakdown';
import { TOOL_CLOSE, TOOL_HEAD, toolIconTile } from '../../utils/adminChrome';
import BandSpinner from '../BandSpinner';

interface ClassInsightsModalProps {
  isOpen: boolean;
  onClose: () => void;
  showToast: (message: string, type: ToastType) => void;
}

const WINDOWS = [30, 90, 365] as const;
type Dimension = 'verb' | 'topic' | 'student';
const DIMENSIONS: { id: Dimension; label: string }[] = [
  { id: 'verb', label: 'By verb' },
  { id: 'topic', label: 'By topic' },
  { id: 'student', label: 'By student' },
];

/** Cognitive tier for a verb, or null when it isn't a known command term.
 *  The RPC returns free-form verb strings (incl. "Unspecified"); the Map is
 *  keyed by PromptVerb, so an unknown key simply misses and yields null. */
const tierOf = (verb: string): number | null => commandTerms.get(verb as PromptVerb)?.tier ?? null;

const StatTile: React.FC<{ icon: React.ReactNode; label: string; value: string; sub?: string }> = ({
  icon,
  label,
  value,
  sub,
}) => (
  <div className="flex-1 min-w-[140px] p-4 rounded-xl bg-[rgb(var(--color-bg-surface-inset))]/40 light:bg-surface border border-slate-200 dark:border-white/10">
    <div className="t-label flex items-center gap-2 text-[rgb(var(--color-text-muted))] light:text-slate-600 mb-1.5">
      {icon}
      {label}
    </div>
    <div className="text-2xl font-black text-[rgb(var(--color-text-primary))] light:text-slate-900 tabular-nums">
      {value}
    </div>
    {sub && (
      <div className="text-[10px] text-[rgb(var(--color-text-dim))] light:text-slate-600 mt-0.5">
        {sub}
      </div>
    )}
  </div>
);

/** Marks-lost bar; amber past a third, red past two-thirds. The number is
 *  always alongside as text, so state is never colour-alone. A null percentage
 *  means the row has no mark data — shown as an em dash, never as 0%, because
 *  "nothing known" is not "nothing lost". */
const StruggleBar: React.FC<{ pct: number | null }> = ({ pct }) => {
  if (pct == null) {
    return (
      <div className="flex items-center gap-2 min-w-[120px]">
        <span className="text-xs text-[rgb(var(--color-text-dim))] light:text-slate-600 italic">
          no marks recorded
        </span>
      </div>
    );
  }
  const tone = pct >= 66 ? 'bg-red-500' : pct >= 33 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div className="flex items-center gap-2 min-w-[120px]">
      <div className="flex-1 h-1.5 rounded-full bg-black/40 light:bg-slate-200 overflow-hidden border border-white/5 light:border-slate-300">
        <div className={`h-full ${tone} transition-all`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-9 text-right font-mono text-xs font-bold text-[rgb(var(--color-text-secondary))] light:text-slate-700 tabular-nums">
        {pct}%
      </span>
    </div>
  );
};

/**
 * Teacher/admin view of where a cohort is struggling: cohort headline numbers
 * and a per-command-verb table ranked weakest-first by the share of available
 * marks lost. (Band ≤ 3 is shown for reference but is NOT the ranking key — a
 * question's band is capped at its verb's cognitive tier, so low-tier verbs read
 * 100% however well they were answered. See utils/classAnalytics.ts.) Reads the
 * reviewer-gated get_class_analytics RPC, which aggregates
 * persisted responses server-side — no raw student work is transferred. Gated
 * to reviewers + Supabase mode.
 */
const ClassInsightsModal: React.FC<ClassInsightsModalProps> = ({ isOpen, onClose, showToast }) => {
  const remote = isCurriculumRemote();
  const [isLoading, setIsLoading] = useState(true);
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
  const [dimension, setDimension] = useState<Dimension>('verb');
  const [data, setData] = useState<ClassAnalytics | null>(null);
  const [cohort, setCohort] = useState<ClassCohort | null>(null);
  const [classes, setClasses] = useState<TeachingClass[]>([]);
  // null = every class the caller teaches (an admin's whole database).
  const [classId, setClassId] = useState<string | null>(null);
  // Monotonic id of the newest in-flight load; see `load` below.
  const requestSeq = useRef(0);

  /**
   * Roll management. `enrol_in_class` is open to a class's own staff — the
   * schema's words: "once an admin has made you the owner, managing your roll
   * is your job" — and no client had ever called it, so a teacher could see the
   * shape of a cohort they had no way to assemble.
   *
   * Add-only, because the database has no removal function; a button cannot
   * rely on one that does not exist on every deployment.
   */
  const [rollOpen, setRollOpen] = useState(false);
  const [rollUser, setRollUser] = useState('');
  const [rollClassId, setRollClassId] = useState('');
  const [rollRole, setRollRole] = useState<'student' | 'co_teacher'>('student');
  const [isEnrolling, setIsEnrolling] = useState(false);
  // Bumped after a successful enrolment so the class list (and its student
  // counts) refetches without reloading the analytics underneath it.
  const [rollReloadKey, setRollReloadKey] = useState(0);
  // The roll of whichever class the panel is managing. `list_my_classes` gives
  // a count and no names, so without this a teacher removing someone would be
  // typing a username blind.
  const [members, setMembers] = useState<ClassMember[] | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ClassMember | null>(null);

  /** The class the roll controls act on — the only one, or the chosen one. */
  const rollTargetId = rollClassId || (classes.length === 1 ? classes[0].id : '');

  useEffect(() => {
    if (!rollOpen || !rollTargetId) {
      setMembers(null);
      return;
    }
    let cancelled = false;
    fetchClassMembers(rollTargetId)
      .then((rows) => {
        if (!cancelled) setMembers(rows);
      })
      .catch(() => {
        // Non-fatal: a database predating §24 has no `list_class_members`, so
        // the roll is simply not shown and enrolment still works.
        if (!cancelled) setMembers(null);
      });
    return () => {
      cancelled = true;
    };
  }, [rollOpen, rollTargetId, rollReloadKey]);

  const handleRemove = async () => {
    if (!removeTarget || !rollTargetId) return;
    const { username } = removeTarget;
    setRemoveTarget(null);
    setIsEnrolling(true);
    try {
      await removeFromClass(rollTargetId, username);
      showToast(`${username} removed from the class.`, 'success');
      setRollReloadKey((k) => k + 1);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'The removal failed.', 'error');
    } finally {
      setIsEnrolling(false);
    }
  };

  const handleEnrol = async () => {
    const username = rollUser.trim();
    const targetClass = rollTargetId;
    if (!targetClass) {
      showToast('Pick the class to enrol them in.', 'info');
      return;
    }
    if (!username) {
      showToast('Enter the student\u2019s username.', 'info');
      return;
    }
    setIsEnrolling(true);
    try {
      await enrolInClass(targetClass, username, rollRole);
      const name = classes.find((c) => c.id === targetClass)?.name ?? 'your class';
      showToast(
        `${username} enrolled in \u201c${name}\u201d as ${rollRole === 'co_teacher' ? 'a co-teacher' : 'a student'}.`,
        'success'
      );
      setRollUser('');
      setRollReloadKey((k) => k + 1);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'The enrolment failed.', 'error');
    } finally {
      setIsEnrolling(false);
    }
  };

  useEscapeKey(isOpen, onClose);
  useScrollLock(isOpen);

  const load = useCallback(async () => {
    if (!remote) {
      setIsLoading(false);
      return;
    }
    // Every control here — window, class, dimension — retriggers the fetch, and
    // a teacher clicking through them leaves several in flight at once. Without
    // a sequence guard the LAST RESPONSE wins rather than the last request, so a
    // slow 7-day call can land after a fast 90-day one and paint 7-day numbers
    // under a "90 days" heading. On the class picker the same race mislabels one
    // class's cohort as another's, which on a panel whose entire purpose is
    // per-class scoping is a correctness failure, not a flicker.
    const seq = ++requestSeq.current;
    const current = () => seq === requestSeq.current;

    setIsLoading(true);
    try {
      // The per-student breakdown is a heavier payload, so it is only fetched
      // while that dimension is actually on screen.
      const [analytics, breakdown] = await Promise.all([
        fetchClassAnalytics(days, classId),
        dimension === 'student' ? fetchClassCohort(days, classId) : Promise.resolve(null),
      ]);
      if (!current()) return;
      setData(analytics);
      if (breakdown) setCohort(breakdown);
    } catch (e) {
      // A superseded request's failure is not the user's problem — the request
      // they are actually waiting on is still running.
      if (!current()) return;
      showToast(e instanceof Error ? e.message : 'Failed to load class analytics.', 'error');
    } finally {
      // Only the newest request may clear the spinner; an older one finishing
      // first would otherwise report "done" while the live call is still out.
      if (current()) setIsLoading(false);
    }
  }, [remote, days, classId, dimension, showToast]);

  // Drop the previous class's payloads the moment the scope changes, so the
  // spinner shows rather than one class's figures sitting under another's name
  // while the new request is in flight — or indefinitely, if it fails.
  useEffect(() => {
    setData(null);
    setCohort(null);
  }, [classId]);

  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);

  // The class list is independent of the window/dimension controls, so it loads
  // once per open rather than on every filter change.
  useEffect(() => {
    if (!isOpen || !remote) return;
    let cancelled = false;
    fetchMyClasses()
      .then((rows) => {
        if (!cancelled) {
          setClasses(rows);
          // Preselect when there is no choice to make.
          if (rows.length === 1) setRollClassId(rows[0].id);
        }
      })
      .catch(() => {
        /* Non-fatal: without a list the view stays on "all my classes". */
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, remote, rollReloadKey]);

  const rows = useMemo(() => {
    if (dimension === 'student') return [];
    const source = dimension === 'verb' ? data?.byVerb : data?.byTopic;
    return rankByWeakness(source ?? [], dimension === 'verb' ? tierOf : NO_TIER);
  }, [data, dimension]);
  const totals = data?.totals;

  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);

  if (!isOpen) return null;

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Class insights"
      className="fixed inset-0 z-modal-elevated bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[rgb(var(--color-bg-surface))] rounded-surface shadow-lg w-full max-w-3xl border border-slate-300 dark:border-white/10 clip-stable animate-fade-in-up overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`px-6 py-5 border-b border-slate-200 dark:border-white/10 ${TOOL_HEAD} flex items-start justify-between gap-3 sm:gap-4 min-w-0`}
        >
          <div className="flex items-start gap-3 sm:gap-4 min-w-0">
            <div
              className={toolIconTile(
                'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30'
              )}
            >
              <BarChart3 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xl font-bold text-[rgb(var(--color-text-primary))] light:text-slate-900">
                Class insights
              </h2>
              <p className="text-sm text-[rgb(var(--color-text-muted))] light:text-slate-600">
                Where the cohort is struggling, by verb or topic
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={load}
              disabled={isLoading || !remote}
              aria-busy={isLoading || undefined}
              aria-label="Refresh"
              className="w-11 h-11 sm:w-9 sm:h-9 shrink-0 rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/50 light:bg-slate-200 hover:bg-white/10 light:hover:bg-slate-300 transition-all flex items-center justify-center disabled:opacity-50"
            >
              {isLoading ? (
                <BandSpinner size="sm" />
              ) : (
                <RefreshCw
                  className="w-4 h-4 text-[rgb(var(--color-text-muted))]"
                  aria-hidden="true"
                />
              )}
            </button>
            <button onClick={onClose} aria-label="Close" className={TOOL_CLOSE}>
              <X className="w-4 h-4 text-[rgb(var(--color-text-muted))]" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6 custom-scrollbar space-y-6 light:bg-surface-inset">
          {!remote ? (
            <div className="text-center py-16">
              <Info className="w-12 h-12 text-[rgb(var(--color-text-muted))] mx-auto mb-3" />
              <p className="text-[rgb(var(--color-text-secondary))] light:text-slate-600 font-medium">
                Class analytics requires Supabase.
              </p>
              <p className="text-xs text-[rgb(var(--color-text-muted))] light:text-slate-600 max-w-sm mx-auto mt-1">
                Student responses are only persisted centrally in Supabase mode, so there is nothing
                to aggregate in local mode.
              </p>
            </div>
          ) : (
            <>
              {/* Class scope selector — only when the caller teaches more than
                  one, since a single class needs no choosing. */}
              {/* Roll management, and the reason the panel might be empty.

                  A teacher sees a student's work because that student is
                  enrolled in a class the teacher owns — `visible_student_ids`
                  resolves the whole cohort through class membership. With no
                  class, every number below is a true zero that no amount of
                  student work will change, so saying so is the only useful
                  thing this panel can do in that state. */}
              {classes.length === 0 ? (
                <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-[rgb(var(--color-bg-surface-inset))]/40 light:bg-surface p-4">
                  <p className="text-sm font-semibold text-[rgb(var(--color-text-primary))] light:text-slate-800">
                    You do not teach a class yet
                  </p>
                  <p className="text-xs text-[rgb(var(--color-text-muted))] light:text-slate-600 mt-1 max-w-xl leading-relaxed">
                    These figures count the students enrolled in classes you own, so until a class
                    exists they will stay at zero however much work your students do. An
                    administrator creates classes in the Usage Dashboard and names the teacher who
                    owns each one; once yours is here, you can add students to it from this panel.
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="t-label text-[rgb(var(--color-text-dim))] light:text-slate-600">
                    Roll
                  </span>
                  <button
                    onClick={() => setRollOpen((open) => !open)}
                    aria-expanded={rollOpen}
                    className="px-3 py-1 min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 rounded-lg text-xs font-bold border transition-all bg-[rgb(var(--color-bg-surface-inset))]/50 light:bg-slate-100 text-[rgb(var(--color-text-muted))] border-[rgb(var(--color-border-secondary))]/40 light:border-slate-300 hover:text-[rgb(var(--color-text-primary))] flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {rollOpen ? 'Close' : 'Add a student'}
                  </button>
                  {rollOpen && (
                    <>
                      <input
                        type="text"
                        placeholder="username"
                        aria-label="Username to enrol"
                        value={rollUser}
                        onChange={(e) => setRollUser(e.target.value)}
                        className="w-36 text-xs rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-slate-50 border border-[rgb(var(--color-border-secondary))]/40 light:border-slate-300 px-2 py-1.5 outline-none focus:border-[rgb(var(--color-accent))]/60"
                      />
                      {classes.length > 1 && (
                        <select
                          aria-label="Class to enrol them in"
                          value={rollClassId}
                          onChange={(e) => setRollClassId(e.target.value)}
                          className="text-xs rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-slate-50 border border-[rgb(var(--color-border-secondary))]/40 light:border-slate-300 px-2 py-1.5 outline-none focus:border-[rgb(var(--color-accent))]/60 text-[rgb(var(--color-text-secondary))] light:text-slate-700"
                        >
                          <option value="">choose class…</option>
                          {classes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <select
                        aria-label="Role to enrol them with"
                        value={rollRole}
                        onChange={(e) => setRollRole(e.target.value as 'student' | 'co_teacher')}
                        className="text-xs rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-slate-50 border border-[rgb(var(--color-border-secondary))]/40 light:border-slate-300 px-2 py-1.5 outline-none focus:border-[rgb(var(--color-accent))]/60 text-[rgb(var(--color-text-secondary))] light:text-slate-700"
                      >
                        <option value="student">as a student</option>
                        <option value="co_teacher">as a co-teacher</option>
                      </select>
                      <button
                        onClick={handleEnrol}
                        disabled={isEnrolling}
                        className="px-3 py-1 rounded-lg bg-emerald-500/10 text-emerald-500 light:text-emerald-800 border border-emerald-500/30 hover:bg-emerald-500/20 text-xs font-bold transition-all disabled:opacity-50"
                      >
                        {isEnrolling ? 'Enrolling…' : 'Enrol'}
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* The roll itself. Shown only while the controls are open, so it
                  does not push the analytics down the page for the teacher who
                  came to read them. */}
              {rollOpen && members !== null && (
                <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-[rgb(var(--color-bg-surface-inset))]/40 light:bg-surface p-3">
                  {members.length === 0 ? (
                    <p className="text-xs text-[rgb(var(--color-text-muted))] light:text-slate-600">
                      Nobody is enrolled yet. Add a student above and they will appear in these
                      figures once their work is marked.
                    </p>
                  ) : (
                    <>
                      <p className="t-label text-[rgb(var(--color-text-dim))] light:text-slate-600 mb-2">
                        {members.length} on the roll
                      </p>
                      <ul className="flex flex-wrap gap-1.5">
                        {members.map((m) => (
                          <li
                            key={m.username}
                            className="flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg bg-[rgb(var(--color-bg-surface))] light:bg-white border border-[rgb(var(--color-border-secondary))]/50 light:border-slate-200 text-xs"
                          >
                            <span className="text-[rgb(var(--color-text-secondary))] light:text-slate-700">
                              {m.display_name}
                            </span>
                            {m.role === 'co_teacher' && (
                              <span className="t-label text-[rgb(var(--color-accent))]">
                                co-teacher
                              </span>
                            )}
                            <button
                              onClick={() => setRemoveTarget(m)}
                              disabled={isEnrolling}
                              aria-label={`Remove ${m.username} from the class`}
                              title={`Remove ${m.username} from the class`}
                              className="p-1 rounded-lg text-[rgb(var(--color-text-dim))] hover:text-red-500 hover:bg-red-500/10 transition-colors disabled:opacity-40"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}

              {classes.length > 1 && (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="t-label text-[rgb(var(--color-text-dim))] light:text-slate-600">
                    Class
                  </span>
                  <button
                    onClick={() => setClassId(null)}
                    className={`px-3 py-1 min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 rounded-lg text-xs font-bold border transition-all ${
                      classId === null
                        ? 'bg-[rgb(var(--color-accent))]/15 text-[rgb(var(--color-accent))] light:text-[rgb(var(--color-accent-dark))] border-[rgb(var(--color-accent))]/30'
                        : 'bg-[rgb(var(--color-bg-surface-inset))]/50 light:bg-slate-100 text-[rgb(var(--color-text-muted))] border-[rgb(var(--color-border-secondary))]/40 light:border-slate-300 hover:text-[rgb(var(--color-text-primary))]'
                    }`}
                  >
                    All my classes
                  </button>
                  {classes.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => setClassId(c.id)}
                      title={`${c.school} · ${c.students} student${c.students === 1 ? '' : 's'}`}
                      className={`px-3 py-1 min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 rounded-lg text-xs font-bold border transition-all ${
                        classId === c.id
                          ? 'bg-[rgb(var(--color-accent))]/15 text-[rgb(var(--color-accent))] light:text-[rgb(var(--color-accent-dark))] border-[rgb(var(--color-accent))]/30'
                          : 'bg-[rgb(var(--color-bg-surface-inset))]/50 light:bg-slate-100 text-[rgb(var(--color-text-muted))] border-[rgb(var(--color-border-secondary))]/40 light:border-slate-300 hover:text-[rgb(var(--color-text-primary))]'
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}

              {/* Window + dimension selectors */}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <div className="flex items-center gap-2">
                  <span className="t-label text-[rgb(var(--color-text-dim))] light:text-slate-600">
                    Window
                  </span>
                  {WINDOWS.map((w) => (
                    <button
                      key={w}
                      onClick={() => setDays(w)}
                      className={`px-3 py-1 min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 rounded-lg text-xs font-bold border transition-all ${
                        days === w
                          ? 'bg-[rgb(var(--color-accent))]/15 text-[rgb(var(--color-accent))] light:text-[rgb(var(--color-accent-dark))] border-[rgb(var(--color-accent))]/30'
                          : 'bg-[rgb(var(--color-bg-surface-inset))]/50 light:bg-slate-100 text-[rgb(var(--color-text-muted))] border-[rgb(var(--color-border-secondary))]/40 light:border-slate-300 hover:text-[rgb(var(--color-text-primary))]'
                      }`}
                    >
                      {w === 365 ? '1y' : `${w}d`}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <span className="t-label text-[rgb(var(--color-text-dim))] light:text-slate-600">
                    Break down
                  </span>
                  {DIMENSIONS.map((d) => (
                    <button
                      key={d.id}
                      onClick={() => setDimension(d.id)}
                      className={`px-3 py-1 min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 rounded-lg text-xs font-bold border transition-all ${
                        dimension === d.id
                          ? 'bg-[rgb(var(--color-accent))]/15 text-[rgb(var(--color-accent))] light:text-[rgb(var(--color-accent-dark))] border-[rgb(var(--color-accent))]/30'
                          : 'bg-[rgb(var(--color-bg-surface-inset))]/50 light:bg-slate-100 text-[rgb(var(--color-text-muted))] border-[rgb(var(--color-border-secondary))]/40 light:border-slate-300 hover:text-[rgb(var(--color-text-primary))]'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              {isLoading ? (
                <DataLoading label="Loading class insights" />
              ) : (
                <>
                  {/* Headline numbers */}
                  <div className="flex flex-wrap gap-3">
                    <StatTile
                      icon={<Layers className="w-3.5 h-3.5" />}
                      label="Attempts"
                      value={String(totals?.total_attempts ?? 0)}
                      sub={
                        totals?.unique_questions != null && totals.repeat_attempts != null
                          ? `${totals.unique_questions} distinct questions · ${totals.repeat_attempts} repeat attempts`
                          : `marked responses · last ${days === 365 ? 'year' : `${days} days`}`
                      }
                    />
                    <StatTile
                      icon={<Users className="w-3.5 h-3.5" />}
                      label="Active Students"
                      value={String(totals?.active_students ?? 0)}
                      sub="submitted at least one"
                    />
                    <StatTile
                      icon={<Gauge className="w-3.5 h-3.5" />}
                      label="Avg Band"
                      value={formatBand(totals?.avg_band ?? null)}
                      sub="across all attempts"
                    />
                    <StatTile
                      icon={<Gauge className="w-3.5 h-3.5" />}
                      label="Marks Achieved"
                      value={formatMarkFrac(totals?.avg_mark_frac)}
                      sub="mean share of available marks"
                    />
                  </div>

                  {dimension === 'student' ? (
                    <CohortBreakdown
                      cohort={cohort ?? { byStudent: [], weekly: [], daily: [], weeks: 0 }}
                      days={days}
                      tierOf={tierOf}
                    />
                  ) : (
                    /* Per-dimension weakness table */
                    <section>
                      <h3 className="t-section !normal-case !tracking-normal !text-sm text-[rgb(var(--color-text-muted))] light:text-slate-600 mb-3 flex items-center gap-2">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {dimension === 'verb' ? 'Struggle by command verb' : 'Struggle by topic'}
                      </h3>
                      {rows.length === 0 ? (
                        <p className="text-sm text-[rgb(var(--color-text-muted))] light:text-slate-600 italic py-4">
                          No marked responses in this window yet.
                        </p>
                      ) : (
                        <div className="rounded-xl border border-slate-200 dark:border-white/10 light:bg-surface overflow-x-auto">
                          <table className="w-full text-left text-sm min-w-[500px]">
                            <thead className="t-label bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-[rgb(var(--color-bg-surface-inset))] text-[rgb(var(--color-text-muted))] light:text-slate-600">
                              <tr>
                                <th className="px-4 py-2.5">
                                  {dimension === 'verb' ? 'Verb' : 'Topic'}
                                </th>
                                <th className="px-4 py-2.5 text-right">Attempts</th>
                                <th className="px-4 py-2.5 text-right">Students</th>
                                <th className="px-4 py-2.5 text-right">Avg Band</th>
                                <th className="px-4 py-2.5 text-right">Band ≤ 3</th>
                                <th className="px-4 py-2.5">Marks lost</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[rgb(var(--color-border-secondary))]/30 light:divide-slate-200">
                              {rows.map((r) => {
                                const cfg = r.tier ? getTierBandConfig(r.tier) : null;
                                return (
                                  <tr
                                    key={r.label}
                                    className="hover:bg-[rgb(var(--color-bg-surface-light))]/10 light:hover:bg-slate-50"
                                  >
                                    <td className="px-4 py-2.5">
                                      <span className="text-[rgb(var(--color-text-primary))] light:text-slate-800 font-semibold">
                                        {r.label}
                                      </span>
                                      {cfg && (
                                        <span
                                          className={`ml-2 px-1.5 py-0.5 rounded-lg border text-[9px] font-bold ${cfg.bg} ${cfg.text} ${cfg.border}`}
                                        >
                                          B{r.tier}
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[rgb(var(--color-text-secondary))] light:text-slate-700">
                                      {r.attempts}
                                    </td>
                                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[rgb(var(--color-text-secondary))] light:text-slate-700">
                                      {r.students}
                                    </td>
                                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[rgb(var(--color-text-secondary))] light:text-slate-700">
                                      {formatBand(r.avg_band)}
                                    </td>
                                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[rgb(var(--color-text-dim))] light:text-slate-600">
                                      {r.lowBandPct}%
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <StruggleBar pct={r.markLostPct} />
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                      <p className="mt-2 text-[10px] text-[rgb(var(--color-text-dim))] light:text-slate-600">
                        Ranked weakest-first by the share of available marks lost. Band ≤ 3 is shown
                        for reference only: a question&rsquo;s band is capped at its verb&rsquo;s
                        tier, so low-tier verbs sit at 100% however well they were answered.
                        Aggregated server-side and scoped to the classes you teach — individual
                        student work is never shown here.
                      </p>
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Removal is destructive and not undoable from here — re-enrolling is a
          different action with a different result (a student's earlier work
          rejoins the cohort, but their place in it was gone in between). The
          shared confirmation names who, and where from. */}
      <ConfirmationModal
        isOpen={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        onConfirm={handleRemove}
        title="Remove from the class?"
        message={
          removeTarget
            ? `${removeTarget.display_name} (${removeTarget.username}) will come off this class's roll. Their marked work is kept, but it stops counting towards this class's figures and you will no longer see their progress. You can enrol them again.`
            : ''
        }
        confirmButtonText="Remove"
        isDestructive
      />
    </div>,
    document.body
  );
};

export default ClassInsightsModal;
