import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GraduationCap, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type { Course, User } from '../../types';
import type { ToastType } from '../../hooks/useToast';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useScrollLock } from '../../hooks/useScrollLock';
import { TOOL_CLOSE, TOOL_HEAD, toolIconTile } from '../../utils/adminChrome';
import { generateId } from '../../utils/idUtils';
import {
  buildClassOverview,
  classCourses,
  indexQuestions,
  questionText,
  type ClassAttempt,
  type ClassRecord,
} from '../../utils/classRecords';
import { makeAssignment } from '../../utils/assignments';
import {
  answersCsv,
  classReportHtml,
  classResultsCsv,
  reportFileName,
} from '../../utils/classReport';
import { agreementSummary, moderate } from '../../utils/moderation';
import { saveTextFile } from '../../utils/saveFile';
import { mergeWorkPack, parseWorkPack } from '../../utils/workPack';
import {
  deleteClass,
  listClassAttempts,
  listClasses,
  putClassAttempts,
  saveClass,
  saveClassWithAttempts,
  subscribeClassRecords,
} from '../../services/classRecordStore';
import ConfirmationModal from '../ConfirmationModal';
import AssignmentsPanel, { type AssignmentDraft } from './AssignmentsPanel';
import ModerateAnswer from './ModerateAnswer';
import ModerationPanel from './ModerationPanel';
import OverviewPanel from './OverviewPanel';
import ReportsPanel from './ReportsPanel';
import RevisionCard from './RevisionCard';
import StudentsPanel from './StudentsPanel';
import { HUB_BUTTON, HUB_CARD, HUB_INPUT, HUB_PRIMARY, HUB_SELECT } from './hubUi';

/**
 * The Teacher hub: a teacher's classes, what each has covered, the habits costing
 * it marks and who needs help.
 *
 * It reads class records kept on this device (services/classRecordStore.ts),
 * which students fill by handing in work packs. That works today, with or without
 * Supabase; once Supabase is set up, the same records can be filled from the
 * server instead (projectDocs/Plan-TeacherExperience.md).
 */

export interface TeacherHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  courses: Course[];
  showToast: (message: string, type: ToastType) => void;
}

type Tab = 'overview' | 'students' | 'assignments' | 'moderation' | 'reports';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'students', label: 'Students' },
  { id: 'assignments', label: 'Assignments' },
  { id: 'moderation', label: 'Moderation' },
  { id: 'reports', label: 'Reports' },
];

/** The teacher's records are keyed to their account, or to their local name offline. */
export const hubOwnerId = (user: User): string => user.accountId || `local:${user.username}`;

/** A course with questions to build the demo class from, Enterprise or Software first. */
const demoSourceCourse = (courses: Course[]): Course | null => {
  const hasQuestions = (c: Course) =>
    c.topics.some((t) => t.subTopics.some((s) => s.dotPoints.some((d) => d.prompts.length > 0)));
  return (
    courses.find((c) => /enterprise|software/i.test(c.name) && hasQuestions(c)) ??
    courses.find(hasQuestions) ??
    null
  );
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const TeacherHubModal: React.FC<TeacherHubModalProps> = ({
  isOpen,
  onClose,
  user,
  courses,
  showToast,
}) => {
  const ownerId = hubOwnerId(user);
  const [classes, setClasses] = useState<ClassRecord[] | null>(null);
  const [classId, setClassId] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<ClassAttempt[]>([]);
  const [tab, setTab] = useState<Tab>('overview');
  const [studentId, setStudentId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCourse, setNewCourse] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removeStudent, setRemoveStudent] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEscapeKey(isOpen, onClose);
  useScrollLock(isOpen);
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);

  // Classes, kept fresh while the hub is open.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const load = () =>
      listClasses(ownerId).then(
        (rows) => !cancelled && setClasses(rows),
        () => !cancelled && setClasses([])
      );
    load();
    const unsubscribe = subscribeClassRecords(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isOpen, ownerId]);

  // Keep a class chosen: the one picked, or the newest.
  useEffect(() => {
    if (!classes) return;
    if (!classId || !classes.some((c) => c.id === classId)) {
      setClassId(classes[0]?.id ?? null);
      setStudentId(null);
    }
  }, [classes, classId]);

  // The chosen class's attempts.
  useEffect(() => {
    if (!isOpen || !classId) {
      setAttempts([]);
      return;
    }
    let cancelled = false;
    const load = () =>
      listClassAttempts(classId).then(
        (rows) => !cancelled && setAttempts(rows),
        () => !cancelled && setAttempts([])
      );
    load();
    const unsubscribe = subscribeClassRecords(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isOpen, classId]);

  const record = classes?.find((c) => c.id === classId) ?? null;
  const places = useMemo(() => indexQuestions(courses), [courses]);
  const overview = useMemo(
    () => (record ? buildClassOverview(record, attempts, courses) : null),
    [record, attempts, courses]
  );

  // The courses the class works in: its own, or those its work touches, or all.
  const scopeCourses = useMemo(() => {
    const own = record ? classCourses(record, attempts, courses) : [];
    return own.length ? own : courses;
  }, [record, attempts, courses]);
  const now = Date.now();
  const agreement = useMemo(
    () => (record ? agreementSummary(attempts, record.students) : null),
    [record, attempts]
  );

  const copyText = useCallback(
    async (text: string) => {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('No clipboard');
        await navigator.clipboard.writeText(text);
        showToast('Copied. Paste it into a message to your students.', 'success');
      } catch {
        showToast('Could not copy here. Try again from a desktop browser.', 'error');
      }
    },
    [showToast]
  );

  const createAssignment = useCallback(
    (draft: AssignmentDraft): string | null => {
      if (!record) return 'Choose a class first.';
      const made = makeAssignment(draft, generateId('assignment'));
      if (!made.assignment) return made.error;
      const assignment = made.assignment;
      void saveClass({ ...record, assignments: [assignment, ...(record.assignments ?? [])] }).then(
        () => showToast(`Set ${assignment.title}.`, 'success'),
        () => showToast('Could not save the assignment on this device.', 'error')
      );
      return null;
    },
    [record, showToast]
  );

  const deleteAssignment = useCallback(
    async (id: string) => {
      if (!record) return;
      await saveClass({
        ...record,
        assignments: (record.assignments ?? []).filter((a) => a.id !== id),
      });
    },
    [record]
  );

  const downloadCsv = useCallback(
    (kind: 'results' | 'answers') => {
      if (!record || !overview) return;
      const text =
        kind === 'results'
          ? classResultsCsv(record, overview, attempts, Date.now())
          : answersCsv(record, attempts, places);
      saveTextFile(reportFileName(record, kind, 'csv', new Date()), text, 'text/csv;charset=utf-8');
    },
    [record, overview, attempts, places]
  );

  const openReport = useCallback(() => {
    if (!record || !overview) return;
    const html = classReportHtml(
      record,
      overview,
      attempts,
      user.displayName || user.username,
      Date.now()
    );
    const win = window.open('', '_blank');
    if (!win) {
      saveTextFile(reportFileName(record, 'report', 'html', new Date()), html, 'text/html');
      showToast('Saved the report to your downloads. Open it to print.', 'info');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  }, [record, overview, attempts, user.displayName, user.username, showToast]);

  const createClass = useCallback(async () => {
    const name = newName.trim();
    if (!name) return;
    const created: ClassRecord = {
      id: generateId('class'),
      ownerId,
      name,
      courseIds: newCourse ? [newCourse] : [],
      students: [],
      createdAt: new Date().toISOString(),
    };
    await saveClass(created);
    setClassId(created.id);
    setCreating(false);
    setNewName('');
    setNewCourse('');
    setTab('overview');
    showToast(`Created ${name}. Add your students' work packs to fill it in.`, 'success');
  }, [newName, newCourse, ownerId, showToast]);

  const loadDemo = useCallback(async () => {
    const existing = classes?.find((c) => c.demo);
    if (existing) {
      setClassId(existing.id);
      return;
    }
    const course = demoSourceCourse(courses);
    if (!course) {
      showToast('There is no course with questions to build a demo class from.', 'warning');
      return;
    }
    setBusy(true);
    try {
      const { buildDemoClass } = await import('../../utils/demoClass');
      const demo = buildDemoClass(course, ownerId, Date.now(), generateId);
      await saveClassWithAttempts(demo.record, demo.attempts);
      setClassId(demo.record.id);
      setTab('overview');
      showToast(
        `Loaded a demo class of ${demo.record.students.length} made-up students. Delete it whenever you like.`,
        'success'
      );
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Could not build the demo class.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  }, [classes, courses, ownerId, showToast]);

  const importPacks = useCallback(
    async (files: FileList | null) => {
      if (!record || !files?.length) return;
      setBusy(true);
      let next = record;
      const rollIds = new Set(record.students.map((s) => s.id));
      const known = new Set(attempts.filter((a) => rollIds.has(a.studentId)).map((a) => a.id));
      const added: ClassAttempt[] = [];
      const notes: string[] = [];
      const problems: string[] = [];
      for (const file of Array.from(files)) {
        let contents: string;
        try {
          contents = await file.text();
        } catch {
          problems.push(`${file.name}: This file could not be read.`);
          continue;
        }
        const { pack, error } = parseWorkPack(contents);
        if (!pack) {
          problems.push(`${file.name}: ${error}`);
          continue;
        }
        const merged = mergeWorkPack(next, known, pack, () => generateId('student'));
        next = merged.record;
        merged.attempts.forEach((a) => known.add(a.id));
        added.push(...merged.attempts);
        notes.push(
          `${merged.student.name}: ${plural(merged.attempts.length, 'new answer')}` +
            (merged.addedToRoll ? ' (added to the roll)' : '') +
            (merged.skipped ? `, ${merged.skipped} already here` : '')
        );
      }
      try {
        if (next !== record || added.length) await saveClassWithAttempts(next, added);
        if (notes.length) showToast(notes.join('. ') + '.', 'success');
        if (problems.length) showToast(problems.join(' '), 'error');
      } catch {
        showToast('Could not save the work packs on this device.', 'error');
      } finally {
        setBusy(false);
        if (fileRef.current) fileRef.current.value = '';
      }
    },
    [record, attempts, showToast]
  );

  const addStudent = useCallback(
    async (name: string) => {
      if (!record) return;
      if (record.students.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
        showToast(`${name} is already on the roll.`, 'info');
        return;
      }
      await saveClass({
        ...record,
        students: [...record.students, { id: generateId('student'), name }],
      });
    },
    [record, showToast]
  );

  const saveModeration = useCallback(
    async (attempt: ClassAttempt, mark: number | null, note: string) => {
      const next = moderate(attempt, mark, note, user.displayName || user.username);
      setAttempts((rows) => rows.map((a) => (a.id === next.id ? next : a)));
      try {
        await putClassAttempts([next]);
        showToast(mark === null ? 'Back to the AI’s mark.' : 'Your mark is saved.', 'success');
      } catch {
        showToast('Could not save your mark on this device.', 'error');
      }
    },
    [user.displayName, user.username, showToast]
  );

  const confirmRemoveStudent = useCallback(async () => {
    if (!record || !removeStudent) return;
    await saveClass({
      ...record,
      students: record.students.filter((s) => s.id !== removeStudent),
    });
    setRemoveStudent(null);
    setStudentId(null);
  }, [record, removeStudent]);

  const confirmDeleteClass = useCallback(async () => {
    if (!record) return;
    await deleteClass(record.id);
    setConfirmDelete(false);
    showToast(`Deleted ${record.name} from this device.`, 'success');
  }, [record, showToast]);

  const openStudent = (id: string) => {
    setTab('students');
    setStudentId(id);
  };

  if (!isOpen) return null;

  const removeName = record?.students.find((s) => s.id === removeStudent)?.name ?? '';
  const createForm = (
    <form
      className={`${HUB_CARD} space-y-3`}
      onSubmit={(e) => {
        e.preventDefault();
        void createClass();
      }}
    >
      <h3 className="t-display text-base text-primary">New class</h3>
      <div className="flex flex-col gap-2">
        <label className="sr-only" htmlFor="hub-class-name">
          Class name
        </label>
        <input
          id="hub-class-name"
          className={HUB_INPUT}
          placeholder="Class name, for example 12 Software Engineering"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <label className="sr-only" htmlFor="hub-class-course">
          Course the class studies
        </label>
        <select
          id="hub-class-course"
          className={HUB_SELECT}
          value={newCourse}
          onChange={(e) => setNewCourse(e.target.value)}
        >
          <option value="">Any course</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-2">
        <button type="submit" className={HUB_PRIMARY} disabled={!newName.trim()}>
          Create class
        </button>
        {classes && classes.length > 0 && (
          <button type="button" className={HUB_BUTTON} onClick={() => setCreating(false)}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );

  return createPortal(
    <>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Teacher hub"
        className="fixed inset-0 z-modal-elevated bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
        onClick={onClose}
      >
        <div
          className="bg-[rgb(var(--color-bg-surface))] rounded-surface shadow-lg w-full max-w-6xl border border-slate-300 dark:border-white/10 clip-stable animate-fade-in-up overflow-hidden flex flex-col h-[94vh] sm:h-[90vh]"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className={`px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-white/10 ${TOOL_HEAD} flex items-start justify-between gap-3 min-w-0`}
          >
            <div className="flex items-start gap-3 sm:gap-4 min-w-0">
              <div
                className={toolIconTile(
                  'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                )}
              >
                <GraduationCap className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xl font-bold text-primary">Teacher hub</h2>
                <p className="text-sm text-secondary">
                  What your class has covered, where it is losing marks, and who needs help
                </p>
              </div>
            </div>
            <button onClick={onClose} aria-label="Close" className={TOOL_CLOSE}>
              <X className="w-4 h-4" />
            </button>
          </div>

          {classes && classes.length > 0 && (
            <div className="px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-white/10 flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="hub-class">
                Class
              </label>
              <select
                id="hub-class"
                className={`${HUB_SELECT} font-semibold`}
                value={classId ?? ''}
                onChange={(e) => {
                  setClassId(e.target.value);
                  setStudentId(null);
                }}
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({plural(c.students.length, 'student')})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={HUB_PRIMARY}
                onClick={() => fileRef.current?.click()}
                disabled={busy || !record}
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Add work packs
              </button>
              <button type="button" className={HUB_BUTTON} onClick={() => setCreating(true)}>
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                New class
              </button>
              {!classes.some((c) => c.demo) && (
                <button type="button" className={HUB_BUTTON} onClick={loadDemo} disabled={busy}>
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Demo class
                </button>
              )}
              <button
                type="button"
                className={`${HUB_BUTTON} sm:ml-auto`}
                onClick={() => setConfirmDelete(true)}
                disabled={!record}
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Delete class
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                multiple
                className="hidden"
                aria-label="Work pack files"
                onChange={(e) => void importPacks(e.target.files)}
              />
            </div>
          )}

          {record && !creating && (
            <div
              role="tablist"
              aria-label="Teacher hub sections"
              className="px-4 sm:px-6 pt-2 flex gap-1 border-b border-slate-200 dark:border-white/10 overflow-x-auto"
            >
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => {
                    setTab(t.id);
                    setStudentId(null);
                  }}
                  className={`min-h-11 px-3 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--color-accent))] ${
                    tab === t.id
                      ? 'border-[rgb(var(--color-accent))] text-primary'
                      : 'border-transparent text-secondary can-hover:hover:text-primary'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 sm:p-6 bg-surface-inset">
            {classes === null ? (
              <p className="text-sm text-secondary">Loading your classes…</p>
            ) : classes.length === 0 || creating ? (
              <div
                className={
                  classes.length === 0
                    ? 'grid gap-5 lg:grid-cols-2 lg:items-start'
                    : 'max-w-2xl space-y-5'
                }
              >
                {classes.length === 0 && (
                  <div className={`${HUB_CARD} space-y-3`}>
                    <h3 className="t-display text-base text-primary">How the Teacher hub works</h3>
                    <ol className="list-decimal pl-5 space-y-1.5 text-sm leading-relaxed text-secondary">
                      <li>Create a class below.</li>
                      <li>
                        Each student opens their profile, goes to Stats and presses Save work pack,
                        then sends you the file (by email or Google Classroom, for example).
                      </li>
                      <li>
                        Press Add work packs and choose the files. You can add a new pack from the
                        same student at any time; answers you already have are not added twice.
                      </li>
                    </ol>
                    <p className="text-xs leading-relaxed text-secondary">
                      Your class records stay on this device. Once the app's online accounts are set
                      up, students' work will reach you without the files.
                    </p>
                    <button type="button" className={HUB_BUTTON} onClick={loadDemo} disabled={busy}>
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      Try it with a demo class first
                    </button>
                  </div>
                )}
                {createForm}
              </div>
            ) : record && overview ? (
              <>
                {record.demo && (
                  <p className="mb-4 text-xs text-secondary">
                    This is a demo class. The students and their answers are made up.
                  </p>
                )}
                {tab === 'overview' && (
                  <OverviewPanel
                    overview={overview}
                    roll={record.students.length}
                    onOpenStudent={openStudent}
                  />
                )}
                {tab === 'students' && (
                  <StudentsPanel
                    students={overview.students}
                    attempts={attempts}
                    places={places}
                    selectedId={studentId}
                    onSelect={setStudentId}
                    onAddStudent={(name) => void addStudent(name)}
                    onRemoveStudent={setRemoveStudent}
                    renderStudentExtras={(summary) => (
                      <RevisionCard
                        name={summary.student.name}
                        attempts={attempts.filter((a) => a.studentId === summary.student.id)}
                        courses={scopeCourses}
                        onCopy={(text) => void copyText(text)}
                      />
                    )}
                    renderAttemptExtras={(a) => (
                      <ModerateAnswer
                        attempt={a}
                        places={places}
                        onSave={(mark, note) => void saveModeration(a, mark, note)}
                      />
                    )}
                  />
                )}
                {tab === 'assignments' && (
                  <AssignmentsPanel
                    assignments={record.assignments ?? []}
                    students={record.students}
                    attempts={attempts}
                    courses={scopeCourses}
                    questionOf={(id) =>
                      places.get(id)?.prompt.question ??
                      questionText(
                        attempts.find((a) => a.promptId === id) ??
                          ({ promptId: id } as ClassAttempt),
                        places
                      )
                    }
                    now={now}
                    onCreate={createAssignment}
                    onDelete={(id) => void deleteAssignment(id)}
                    onCopy={(text) => void copyText(text)}
                    onOpenStudent={openStudent}
                  />
                )}
                {tab === 'reports' && (
                  <ReportsPanel
                    moderated={agreement?.moderated ?? 0}
                    answers={agreement?.answers ?? 0}
                    onClassCsv={() => downloadCsv('results')}
                    onAnswersCsv={() => downloadCsv('answers')}
                    onPrint={openReport}
                  />
                )}
                {tab === 'moderation' && (
                  <ModerationPanel
                    attempts={attempts}
                    students={record.students}
                    places={places}
                    onModerate={(a, mark, note) => void saveModeration(a, mark, note)}
                    onOpenStudent={openStudent}
                  />
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>
      {/* Outside the backdrop, so a click in a confirmation does not bubble to the
          backdrop's close handler through the React tree. */}
      <ConfirmationModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => void confirmDeleteClass()}
        title="Delete this class?"
        message={
          record
            ? `${record.name}, its roll and every answer in it will be deleted from this device. Students keep their own work.`
            : ''
        }
        confirmButtonText="Delete class"
        isDestructive
      />
      <ConfirmationModal
        isOpen={removeStudent !== null}
        onClose={() => setRemoveStudent(null)}
        onConfirm={() => void confirmRemoveStudent()}
        title="Remove from the class?"
        message={`${removeName} will come off the roll and out of this class's figures. Adding one of their work packs again puts them back.`}
        confirmButtonText="Remove"
        isDestructive
      />
    </>,
    document.body
  );
};

export default TeacherHubModal;
