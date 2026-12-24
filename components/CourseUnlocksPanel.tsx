import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { FlaskConical, KeyRound, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useScrollLock } from '../hooks/useScrollLock';
import { useCourseUnlockVersion } from '../hooks/useCourseUnlocks';
import type { ToastType } from '../hooks/useToast';
import type { User, UserRole } from '../types';
import { PLAN_LABELS, getUserPlan, type Plan } from '../services/entitlements';
import { PLAN_ORDER } from '../services/planPolicy';
import {
  courseAccessReason,
  courseUnlockFreeCourses,
  getOwnedCourseUnlocks,
  type CourseAccessReason,
} from '../services/courseAccess';
import {
  activeDemoUnlocks,
  courseUnlocksDemoMode,
  getDemoState,
  resetDemoState,
  setDemoFreeCourse,
  setDemoPlanOverride,
  subscribeDemoState,
  updateDemoSettings,
  type DemoState,
} from '../services/courseUnlockDemo';
import {
  grantCourseUnlock,
  loadUnlockAdminSnapshot,
  revokeCourseUnlock,
  setCatalogueUnlockRequired,
  testExpireNow,
  testRefundPurchase,
  type UnlockAdminResult,
  type UnlockAdminSnapshot,
  type UnlockRowView,
} from '../services/courseUnlockAdminService';
import { formatAudAmount } from '../services/livePrices';
import { SECTION_TITLE, TOOL_CLOSE, TOOL_HEAD, toolIconTile } from '../utils/adminChrome';
import BandSpinner from './BandSpinner';

/**
 * Course unlocks, for testing and for running them (projectDocs/course-unlocks.md).
 *
 * On the test site (courseUnlockDemo.ts) every knob in the plan can be turned here and
 * every outcome tried: which rule opens a course for each demo account, the catalogue,
 * the length of an unlock and its price, and the life of an unlock from test purchase
 * through grant, revoke, refund and expiry. Nothing leaves the browser.
 *
 * With Supabase it is an admin's view of the real tables: the catalogue, the newest
 * unlocks, and the grant and revoke RPCs. The env knobs are a deployment's and are shown,
 * not changed.
 */

interface CourseUnlocksPanelProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  courses: readonly { id: string; name: string }[];
  showToast: (message: string, type: ToastType) => void;
  /** Opens the unlock dialog for a course, as marking a locked course does. */
  onRequestUnlock: (courseId: string) => void;
}

type Tab = 'access' | 'unlocks' | 'catalogue' | 'settings';

/** The demo logins (services/authService.ts MOCK_USERS), plus a guest. */
const DEMO_ACCOUNTS: { username: string; role: UserRole; label: string }[] = [
  { username: 'user', role: 'user', label: 'Student (user)' },
  { username: 'teacher', role: 'teacher', label: 'Teacher (teacher)' },
  { username: 'admin', role: 'admin', label: 'Admin (admin)' },
  { username: 'parent', role: 'parent', label: 'Parent (parent)' },
  { username: 'guest', role: 'guest', label: 'Guest' },
];

const LENGTH_CHOICES: { days: number | null; label: string }[] = [
  { days: 1, label: '1 day' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '1 year' },
  { days: null, label: 'Never expires' },
];

const lengthLabel = (days: number | null): string =>
  LENGTH_CHOICES.find((c) => c.days === days)?.label ?? `${days} days`;

const dateText = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleDateString('en-AU', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Never';

/** Why a course is open or locked, in a sentence a tester can check against the plan. */
export const accessReasonText = (
  reason: CourseAccessReason,
  plan: Plan,
  expiresAt?: string | null
): string => {
  switch (reason) {
    case 'disabled':
      return 'Open: course unlocks are switched off';
    case 'staff':
      return 'Open: teachers and admins are never asked to unlock';
    case 'included-plan':
      return `Open: the ${PLAN_LABELS[plan]} plan includes every course`;
    case 'free-course':
      return 'Open: on the free courses list';
    case 'catalogue-free':
      return 'Open: the catalogue says it needs no unlock';
    case 'owned':
      return expiresAt
        ? `Open: unlocked until ${dateText(expiresAt)}`
        : 'Open: unlocked, no expiry';
    case 'locked':
      return 'Locked: marking needs an unlock';
  }
};

const STATUS_TEXT: Record<UnlockRowView['status'], string> = {
  active: 'Active',
  expired: 'Expired',
  revoked: 'Revoked',
  refunded: 'Refunded',
};

const STATUS_TONE: Record<UnlockRowView['status'], string> = {
  active:
    'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  expired:
    'bg-slate-100 text-slate-700 border-slate-300 dark:bg-white/5 dark:text-slate-300 dark:border-white/15',
  revoked:
    'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  refunded:
    'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
};

const CELL = 'px-3 py-2 align-middle text-sm text-[rgb(var(--color-text-primary))]';
const HEAD_CELL =
  'px-3 py-2 text-left t-label text-[rgb(var(--color-text-muted))] border-b border-slate-200 dark:border-white/10';
const SMALL_BUTTON =
  'min-h-11 sm:min-h-9 px-3 py-1.5 rounded-lg text-xs font-bold border border-edge text-[rgb(var(--color-text-secondary))] hover:text-[rgb(var(--color-text-primary))] hover:bg-[rgb(var(--color-bg-surface-inset))] transition-colors disabled:opacity-50';
const FIELD =
  'min-h-11 sm:min-h-10 px-3 py-2 rounded-lg text-base sm:text-sm bg-[rgb(var(--color-bg-surface-inset))] border border-edge text-[rgb(var(--color-text-primary))]';

/** A list longer than this gets a filter box. */
const FILTER_FROM = 10;

const noopSubscribe = () => () => {};
const readDemo = (): DemoState | null => (courseUnlocksDemoMode() ? getDemoState() : null);

const CourseUnlocksPanel: React.FC<CourseUnlocksPanelProps> = ({
  isOpen,
  onClose,
  user,
  courses,
  showToast,
  onRequestUnlock,
}) => {
  const demo = courseUnlocksDemoMode();
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);
  useEscapeKey(isOpen, onClose);
  useScrollLock(isOpen);

  // The test site's store, re-read on every change; null on a real deployment.
  const demoState = useSyncExternalStore(
    demo ? subscribeDemoState : noopSubscribe,
    readDemo,
    readDemo
  );
  // The signed-in viewer's own unlocks and the catalogue cache, as the picker sees them.
  useCourseUnlockVersion();

  const [tab, setTab] = useState<Tab>('access');
  const [viewAs, setViewAs] = useState<string>(() =>
    DEMO_ACCOUNTS.some((a) => a.username === user.username) ? user.username : 'user'
  );
  const [query, setQuery] = useState('');
  const [unlockQuery, setUnlockQuery] = useState('');
  const [snapshot, setSnapshot] = useState<UnlockAdminSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  // 'user' is a demo login. A live site has no such account by default, so the
  // grant form starts empty there rather than offering a real account by mistake.
  const [grantAccount, setGrantAccount] = useState(() => (demo ? 'user' : ''));
  const [grantCourse, setGrantCourse] = useState('');
  const [grantDays, setGrantDays] = useState<number | null>(null);
  const [priceDraft, setPriceDraft] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);

  // Each read takes a number and only the newest may write, so a slow first read
  // cannot land after the re-read that follows a change.
  const requestRef = useRef(0);
  const load = useCallback(async () => {
    const id = ++requestRef.current;
    setLoading(true);
    const next = await loadUnlockAdminSnapshot();
    if (id !== requestRef.current) return;
    // A failed re-read keeps the lists that were there. Emptied, they would say
    // that nobody holds an unlock.
    setSnapshot((prev) =>
      next.error && prev && prev.rows.length > 0
        ? { ...prev, error: `${next.error} The lists here are from before the last refresh.` }
        : next
    );
    setLoading(false);
  }, []);

  // A real deployment is read when the panel opens. The test site's store is live.
  useEffect(() => {
    if (isOpen) void load();
  }, [isOpen, load, demoState]);

  const courseName = useCallback(
    (id: string) => courses.find((c) => c.id === id)?.name ?? id,
    [courses]
  );

  const sortedCourses = useMemo(
    () => [...courses].sort((a, b) => a.name.localeCompare(b.name)),
    [courses]
  );
  const shownCourses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sortedCourses.filter((c) => c.name.toLowerCase().includes(q)) : sortedCourses;
  }, [sortedCourses, query]);

  const unlockRows = snapshot?.rows;
  const shownUnlocks = useMemo(() => {
    const rows = unlockRows ?? [];
    const q = unlockQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.accountLabel, r.accountUsername ?? '', courseName(r.courseId), STATUS_TEXT[r.status]].some(
        (text) => text.toLowerCase().includes(q)
      )
    );
  }, [unlockRows, unlockQuery, courseName]);

  if (!isOpen) return null;

  // The account the Access tab is checking, and what it holds.
  const viewedAccount = demo ? DEMO_ACCOUNTS.find((a) => a.username === viewAs) : null;
  const viewedUser: User =
    demo && viewedAccount && viewedAccount.username !== user.username
      ? ({
          ...user,
          username: viewedAccount.username,
          role: viewedAccount.role,
          displayName: viewedAccount.label,
          stripePlan: undefined,
        } as User)
      : user;
  const viewingSelf = viewedUser.username === user.username;
  const viewedOwned: ReadonlySet<string> = demo
    ? viewedUser.role === 'guest'
      ? new Set()
      : activeDemoUnlocks(viewedUser.username)
    : getOwnedCourseUnlocks();
  const ownPlan = getUserPlan(viewedUser);
  const override = demoState?.settings.planOverrides[viewedUser.username] ?? null;
  const planForCheck = override ?? ownPlan;
  const expiryOf = (courseId: string): string | null =>
    snapshot?.rows.find(
      (r) => r.accountId === viewedUser.username && r.courseId === courseId && r.status === 'active'
    )?.expiresAt ?? null;

  const report = (result: UnlockAdminResult, done: string) => {
    if (result.ok) showToast(done, 'success');
    else showToast(result.error ?? 'Nothing was changed.', 'error');
  };

  const run = async (
    action: () => Promise<UnlockAdminResult> | UnlockAdminResult,
    done: string
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      report(await action(), done);
    } catch (e) {
      report({ ok: false, error: e instanceof Error ? e.message : undefined }, done);
    } finally {
      // Always, or one dropped connection leaves every button here off until the page reloads.
      setBusy(false);
    }
    if (!demo) void load();
  };

  const sourceText = (r: UnlockRowView): string =>
    r.source === 'purchase' ? (demo ? 'Test purchase' : 'Bought') : 'Granted';

  const statusChip = (r: UnlockRowView) => (
    <span
      className={`t-label inline-block shrink-0 px-1.5 py-0.5 rounded-lg border ${STATUS_TONE[r.status]}`}
    >
      {STATUS_TEXT[r.status]}
    </span>
  );

  /** Ask, or stop asking, and keep keyboard focus on the button that replaces the one pressed. */
  const askToRevoke = (id: string | null, button: HTMLButtonElement) => {
    const actions = button.parentElement;
    setConfirmRevoke(id);
    requestAnimationFrame(() =>
      actions?.querySelector<HTMLButtonElement>('[data-revoke-focus]')?.focus()
    );
  };

  // Revoke takes a second press: on a real site it takes back something paid for.
  const rowActions = (r: UnlockRowView) => (
    <div className="flex flex-wrap sm:justify-end gap-2">
      {confirmRevoke === r.id ? (
        <>
          <button
            type="button"
            disabled={busy}
            className={`${SMALL_BUTTON} border-rose-500/60 text-rose-700 dark:text-rose-300`}
            onClick={() => {
              setConfirmRevoke(null);
              void run(
                () => revokeCourseUnlock(r.accountId, r.courseId),
                `${courseName(r.courseId)} revoked for ${r.accountLabel}.`
              );
            }}
          >
            Yes, revoke
          </button>
          <button
            type="button"
            data-revoke-focus
            className={SMALL_BUTTON}
            onClick={(e) => askToRevoke(null, e.currentTarget)}
          >
            Keep it
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={busy}
          data-revoke-focus
          className={SMALL_BUTTON}
          onClick={(e) => askToRevoke(r.id, e.currentTarget)}
        >
          Revoke
        </button>
      )}
      {demo && r.source === 'purchase' && confirmRevoke !== r.id && (
        <button
          type="button"
          disabled={busy}
          className={SMALL_BUTTON}
          onClick={() =>
            void run(
              () => testRefundPurchase(r.id),
              'Refunded in full, so the unlock is taken back.'
            )
          }
        >
          Refund
        </button>
      )}
      {demo && confirmRevoke !== r.id && (
        <button
          type="button"
          disabled={busy}
          className={SMALL_BUTTON}
          onClick={() => void run(() => testExpireNow(r.id), 'The unlock has expired.')}
        >
          Expire now
        </button>
      )}
    </div>
  );

  const freeList = courseUnlockFreeCourses();
  const catalogueFree = new Set(snapshot?.catalogueFree ?? []);
  const lockedCount = shownCourses.filter(
    (c) => courseAccessReason(c.id, viewedUser, viewedOwned) === 'locked'
  ).length;

  const tabs: { id: Tab; label: string }[] = [
    { id: 'access', label: 'Who can mark what' },
    { id: 'unlocks', label: 'Unlocks' },
    { id: 'catalogue', label: 'Catalogue' },
    ...(demo ? [{ id: 'settings' as const, label: 'Settings' }] : []),
  ];

  const search = (
    <label className="block mb-3">
      <span className="sr-only">Filter courses</span>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Filter courses"
        className={`${FIELD} w-full sm:w-72`}
      />
    </label>
  );

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="course-unlocks-panel-title"
      className="fixed inset-0 z-modal-elevated bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[rgb(var(--color-bg-surface))] rounded-surface shadow-lg w-full max-w-6xl border border-slate-300 dark:border-white/10 clip-stable animate-fade-in-up overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
        data-testid="course-unlocks-panel"
      >
        <div
          className={`px-5 sm:px-6 py-5 border-b border-slate-200 dark:border-white/10 ${TOOL_HEAD} flex items-start justify-between gap-3 min-w-0`}
        >
          <div className="flex items-start gap-3 sm:gap-4 min-w-0">
            <div
              className={`${toolIconTile(
                'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
              )} hidden sm:flex`}
            >
              {demo ? (
                <FlaskConical className="w-5 h-5" aria-hidden="true" />
              ) : (
                <KeyRound className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="course-unlocks-panel-title"
                className="text-xl font-bold text-[rgb(var(--color-text-primary))]"
              >
                Course unlocks
              </h2>
              <p className="text-sm text-[rgb(var(--color-text-muted))]">
                {demo
                  ? 'Test site: everything here is saved in this browser, and no payment is ever taken.'
                  : 'Which courses each account can be marked in, the catalogue, and unlocks bought or granted.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!demo && (
              <button
                type="button"
                onClick={() => {
                  if (!loading) void load();
                }}
                // Not `disabled`, which would drop keyboard focus out of the window.
                aria-disabled={loading || undefined}
                aria-busy={loading || undefined}
                aria-label="Refresh"
                className={`${TOOL_CLOSE} aria-disabled:cursor-default`}
              >
                {loading ? <BandSpinner size="sm" /> : <RefreshCw className="w-4 h-4" />}
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="Close" className={TOOL_CLOSE}>
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Course unlocks sections"
          className="flex shrink-0 gap-1 px-4 sm:px-6 pt-3 border-b border-slate-200 dark:border-white/10 overflow-x-auto"
        >
          {tabs.map((t, i) => (
            <button
              key={t.id}
              id={`course-unlocks-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls="course-unlocks-tabpanel"
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                const to =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? tabs.length - 1
                      : step
                        ? (i + step + tabs.length) % tabs.length
                        : -1;
                if (to < 0) return;
                e.preventDefault();
                setTab(tabs[to].id);
                document.getElementById(`course-unlocks-tab-${tabs[to].id}`)?.focus();
              }}
              className={`min-h-10 px-3 py-2 text-sm font-bold whitespace-nowrap border-b-2 -mb-px transition-colors ${
                tab === t.id
                  ? 'border-amber-500 text-[rgb(var(--color-text-primary))]'
                  : 'border-transparent text-[rgb(var(--color-text-muted))] hover:text-[rgb(var(--color-text-primary))]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div
          id="course-unlocks-tabpanel"
          role="tabpanel"
          aria-labelledby={`course-unlocks-tab-${tab}`}
          className="p-4 sm:p-6 overflow-y-auto custom-scrollbar"
        >
          {demo && demoState && !demoState.settings.enabled && (
            <p className="mb-4 p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-sm text-[rgb(var(--color-text-primary))]">
              Course unlocks are switched off in this browser, so every course is open. Turn them on
              in Settings.
            </p>
          )}
          {snapshot?.error && (
            <p
              role="alert"
              className="mb-4 p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-sm text-[rgb(var(--color-text-primary))]"
            >
              {snapshot.error}
            </p>
          )}

          {tab === 'access' && (
            <section aria-labelledby="unlocks-access">
              <h3 id="unlocks-access" className={`${SECTION_TITLE} mb-3`}>
                Who can mark what
              </h3>
              {demo ? (
                <div className="flex flex-wrap items-end gap-3 mb-3">
                  <label className="flex flex-col gap-1">
                    <span className="t-label text-[rgb(var(--color-text-muted))]">View as</span>
                    <select
                      value={viewAs}
                      onChange={(e) => setViewAs(e.target.value)}
                      className={FIELD}
                    >
                      {DEMO_ACCOUNTS.map((a) => (
                        <option key={a.username} value={a.username}>
                          {a.label}
                          {a.username === user.username ? ' (you)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(viewedUser.role === 'user' || viewedUser.role === 'parent') && (
                    <label className="flex flex-col gap-1">
                      <span className="t-label text-[rgb(var(--color-text-muted))]">
                        Plan for this check
                      </span>
                      <select
                        value={override ?? ''}
                        onChange={(e) =>
                          setDemoPlanOverride(
                            viewedUser.username,
                            (e.target.value || null) as Plan | null
                          )
                        }
                        className={FIELD}
                      >
                        <option value="">Account&apos;s own ({PLAN_LABELS[ownPlan]})</option>
                        {PLAN_ORDER.map((p) => (
                          <option key={p} value={p}>
                            {PLAN_LABELS[p]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              ) : (
                <p className="text-sm text-[rgb(var(--color-text-secondary))] mb-3">
                  As the server would decide it for you ({PLAN_LABELS[planForCheck]} plan).
                </p>
              )}
              <p className="text-sm text-[rgb(var(--color-text-secondary))] mb-3">
                {lockedCount === 0
                  ? 'Every course shown is open to this account.'
                  : `${lockedCount} of ${shownCourses.length} courses shown are locked for this account.`}
                {demo && viewedUser.role === 'guest'
                  ? ' A guest cannot buy an unlock: the dialog asks them to sign in first.'
                  : ''}
                {demo && !viewingSelf && lockedCount > 0
                  ? ` To try buying one, sign in as ${viewedAccount?.username ?? 'that account'}.`
                  : ''}
              </p>
              {search}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={HEAD_CELL}>Course</th>
                      <th className={HEAD_CELL}>Marking</th>
                      <th className={HEAD_CELL}>
                        <span className="sr-only">Action</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownCourses.map((c) => {
                      const reason = courseAccessReason(c.id, viewedUser, viewedOwned);
                      const locked = reason === 'locked';
                      return (
                        <tr
                          key={c.id}
                          className="border-b border-slate-100 dark:border-white/5"
                          data-testid={`access-row-${c.id}`}
                        >
                          <td className={CELL}>{c.name}</td>
                          <td
                            className={`${CELL} ${
                              locked
                                ? 'text-amber-800 dark:text-amber-300 font-semibold'
                                : 'text-[rgb(var(--color-text-secondary))]'
                            }`}
                          >
                            {accessReasonText(
                              reason,
                              planForCheck,
                              reason === 'owned' ? expiryOf(c.id) : null
                            )}
                          </td>
                          <td className={`${CELL} text-right`}>
                            {locked && viewingSelf && (
                              <button
                                type="button"
                                className={SMALL_BUTTON}
                                onClick={() => {
                                  onClose();
                                  onRequestUnlock(c.id);
                                }}
                              >
                                Try to unlock
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === 'unlocks' && (
            <section aria-labelledby="unlocks-rows">
              <h3 id="unlocks-rows" className={`${SECTION_TITLE} mb-3`}>
                Grant an unlock
              </h3>
              <form
                className="flex flex-wrap items-end gap-3 mb-6"
                onSubmit={(e) => {
                  e.preventDefault();
                  const course = grantCourse || sortedCourses[0]?.id;
                  if (!course) return;
                  const expiresAt =
                    grantDays === null
                      ? null
                      : new Date(Date.now() + grantDays * 24 * 60 * 60 * 1000).toISOString();
                  void run(
                    () => grantCourseUnlock(grantAccount, course, expiresAt),
                    `${courseName(course)} granted to ${grantAccount}.`
                  );
                }}
              >
                <label className="flex flex-col gap-1">
                  <span className="t-label text-[rgb(var(--color-text-muted))]">
                    {demo ? 'Account' : 'Username'}
                  </span>
                  {demo ? (
                    <select
                      value={grantAccount}
                      onChange={(e) => setGrantAccount(e.target.value)}
                      className={FIELD}
                    >
                      {DEMO_ACCOUNTS.filter((a) => a.role !== 'guest').map((a) => (
                        <option key={a.username} value={a.username}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={grantAccount}
                      onChange={(e) => setGrantAccount(e.target.value)}
                      className={FIELD}
                      autoComplete="off"
                    />
                  )}
                </label>
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="t-label text-[rgb(var(--color-text-muted))]">Course</span>
                  <select
                    value={grantCourse || sortedCourses[0]?.id || ''}
                    onChange={(e) => setGrantCourse(e.target.value)}
                    className={`${FIELD} max-w-xs`}
                  >
                    {sortedCourses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="t-label text-[rgb(var(--color-text-muted))]">Lasts</span>
                  <select
                    value={grantDays === null ? '' : String(grantDays)}
                    onChange={(e) => setGrantDays(e.target.value ? Number(e.target.value) : null)}
                    className={FIELD}
                  >
                    {LENGTH_CHOICES.map((c) => (
                      <option key={c.label} value={c.days === null ? '' : String(c.days)}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="submit"
                  disabled={busy || courses.length === 0}
                  className="min-h-11 sm:min-h-10 px-4 py-2 rounded-lg text-sm font-bold bg-amber-400 hover:bg-amber-300 text-slate-900 disabled:opacity-50"
                >
                  Grant
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mb-3">
                <h3 className={SECTION_TITLE}>
                  {demo ? 'Unlocks in this browser' : 'Newest unlocks'}
                </h3>
                {snapshot && snapshot.rows.length > FILTER_FROM && (
                  <input
                    type="search"
                    value={unlockQuery}
                    onChange={(e) => setUnlockQuery(e.target.value)}
                    placeholder="Filter by account, course or status"
                    aria-label="Filter by account, course or status"
                    className={`${FIELD} w-full sm:w-80`}
                  />
                )}
              </div>
              {snapshot?.error && snapshot.rows.length === 0 ? null : !snapshot ||
                snapshot.rows.length === 0 ? (
                <p className="text-sm text-[rgb(var(--color-text-secondary))]">
                  {loading
                    ? 'Loading…'
                    : demo
                      ? 'None yet. Buy one with the test checkout, or grant one above.'
                      : 'No unlocks yet.'}
                </p>
              ) : shownUnlocks.length === 0 ? (
                <p className="text-sm text-[rgb(var(--color-text-secondary))]">
                  None of the newest unlocks match that.
                </p>
              ) : (
                <>
                  {/* A phone gets one card per unlock: seven columns do not fit 375px. */}
                  <ul className="sm:hidden space-y-3">
                    {shownUnlocks.map((r) => (
                      <li
                        key={r.id}
                        className="rounded-xl border border-edge p-3"
                        data-testid="unlock-card"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[rgb(var(--color-text-primary))]">
                              {courseName(r.courseId)}
                            </p>
                            <p className="text-xs text-[rgb(var(--color-text-secondary))]">
                              {r.accountLabel}
                              {r.accountUsername && ` (${r.accountUsername})`} · {sourceText(r)}
                            </p>
                          </div>
                          {statusChip(r)}
                        </div>
                        <p className="text-xs text-[rgb(var(--color-text-muted))] mt-2">
                          {dateText(r.grantedAt)} to {dateText(r.expiresAt)}
                        </p>
                        {r.status === 'active' && <div className="mt-3">{rowActions(r)}</div>}
                      </li>
                    ))}
                  </ul>
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr>
                          <th className={HEAD_CELL}>Account</th>
                          <th className={HEAD_CELL}>Course</th>
                          <th className={HEAD_CELL}>How</th>
                          <th className={HEAD_CELL}>From</th>
                          <th className={HEAD_CELL}>Until</th>
                          <th className={HEAD_CELL}>Status</th>
                          <th className={HEAD_CELL}>
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {shownUnlocks.map((r) => (
                          <tr
                            key={r.id}
                            className="border-b border-slate-100 dark:border-white/5"
                            data-testid="unlock-row"
                          >
                            <td className={CELL}>
                              {r.accountLabel}
                              {r.accountUsername && (
                                <span className="block text-xs font-mono text-[rgb(var(--color-text-muted))]">
                                  {r.accountUsername}
                                </span>
                              )}
                            </td>
                            <td className={CELL}>{courseName(r.courseId)}</td>
                            <td className={CELL}>{sourceText(r)}</td>
                            <td className={`${CELL} whitespace-nowrap`}>{dateText(r.grantedAt)}</td>
                            <td className={`${CELL} whitespace-nowrap`}>{dateText(r.expiresAt)}</td>
                            <td className={CELL}>{statusChip(r)}</td>
                            <td className={`${CELL} text-right`}>
                              {r.status === 'active' && rowActions(r)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {!demo && (
                <p className="text-xs text-[rgb(var(--color-text-muted))] mt-3">
                  A refund in Stripe takes an unlock back by itself. Revoke here for anything else.
                </p>
              )}
            </section>
          )}

          {tab === 'catalogue' && (
            <section aria-labelledby="unlocks-catalogue">
              <h3 id="unlocks-catalogue" className={`${SECTION_TITLE} mb-1`}>
                Catalogue
              </h3>
              <p className="text-sm text-[rgb(var(--color-text-secondary))] mb-3">
                {demo
                  ? 'Untick "Needs an unlock" to make a course free in the catalogue. The free courses list is the deployment setting, which a real site changes in its environment.'
                  : 'Untick "Needs an unlock" to make a course free for everyone, with no redeploy. The free courses list is set in the environment.'}
              </p>
              {search}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={HEAD_CELL}>Course</th>
                      <th className={HEAD_CELL}>Needs an unlock</th>
                      <th className={HEAD_CELL}>On the free courses list</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownCourses.map((c) => (
                      <tr key={c.id} className="border-b border-slate-100 dark:border-white/5">
                        <td className={CELL}>{c.name}</td>
                        <td className={CELL}>
                          <input
                            type="checkbox"
                            className="w-5 h-5 accent-amber-500"
                            aria-label={`${c.name} needs an unlock`}
                            checked={!catalogueFree.has(c.id)}
                            disabled={busy || (!demo && !!snapshot?.error)}
                            onChange={(e) =>
                              void run(
                                () => setCatalogueUnlockRequired(c.id, e.target.checked),
                                e.target.checked
                                  ? `${c.name} needs an unlock again.`
                                  : `${c.name} is free in the catalogue.`
                              )
                            }
                          />
                        </td>
                        <td className={CELL}>
                          {demo ? (
                            <input
                              type="checkbox"
                              className="w-5 h-5 accent-amber-500"
                              aria-label={`${c.name} is on the free courses list`}
                              checked={freeList.includes(c.id)}
                              onChange={(e) => setDemoFreeCourse(c.id, e.target.checked)}
                            />
                          ) : freeList.includes(c.id) ? (
                            'Yes'
                          ) : (
                            'No'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === 'settings' && demo && demoState && (
            <section aria-labelledby="unlocks-settings" className="space-y-5 max-w-xl">
              <h3 id="unlocks-settings" className={SECTION_TITLE}>
                Settings for this browser
              </h3>
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  className="w-5 h-5 mt-0.5 accent-amber-500"
                  checked={demoState.settings.enabled}
                  onChange={(e) => updateDemoSettings({ enabled: e.target.checked })}
                />
                <span className="text-sm text-[rgb(var(--color-text-primary))]">
                  Course unlocks on
                  <span className="block text-xs text-[rgb(var(--color-text-muted))]">
                    COURSE_UNLOCKS_ENABLED. Off opens every course, to test other things.
                  </span>
                </span>
              </label>
              <fieldset>
                <legend className="text-sm text-[rgb(var(--color-text-primary))]">
                  Plans that include every course
                  <span className="block text-xs text-[rgb(var(--color-text-muted))]">
                    COURSE_UNLOCK_INCLUDED_PLANS. None ticked means everyone pays.
                  </span>
                </legend>
                <div className="flex gap-4 mt-2">
                  {PLAN_ORDER.map((p) => (
                    <label key={p} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="w-5 h-5 accent-amber-500"
                        checked={demoState.settings.includedPlans.includes(p)}
                        onChange={(e) => {
                          const rest = demoState.settings.includedPlans.filter((x) => x !== p);
                          updateDemoSettings({
                            includedPlans: e.target.checked
                              ? PLAN_ORDER.filter((x) => x === p || rest.includes(x))
                              : rest,
                          });
                        }}
                      />
                      {PLAN_LABELS[p]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="flex flex-col gap-1">
                <span className="text-sm text-[rgb(var(--color-text-primary))]">
                  How long a bought unlock lasts
                  <span className="block text-xs text-[rgb(var(--color-text-muted))]">
                    COURSE_UNLOCK_DURATION_DAYS. Now {lengthLabel(demoState.settings.durationDays)}.
                  </span>
                </span>
                <select
                  value={
                    demoState.settings.durationDays === null
                      ? ''
                      : String(demoState.settings.durationDays)
                  }
                  onChange={(e) =>
                    updateDemoSettings({
                      durationDays: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className={`${FIELD} w-48`}
                >
                  {LENGTH_CHOICES.map((c) => (
                    <option key={c.label} value={c.days === null ? '' : String(c.days)}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-sm text-[rgb(var(--color-text-primary))]">
                  Test price, in Australian dollars
                  <span
                    id="course-unlocks-price-hint"
                    className="block text-xs text-[rgb(var(--color-text-muted))]"
                  >
                    From A$1 to A$999. The Stripe price on a real site. Shown now as{' '}
                    {formatAudAmount(demoState.settings.priceAmount)}.
                  </span>
                </span>
                <input
                  type="number"
                  min={1}
                  max={999}
                  step={0.01}
                  inputMode="decimal"
                  // A draft while typing, so the box can be cleared and retyped; a valid
                  // figure is saved as it is typed, and leaving the box shows the saved one.
                  value={priceDraft ?? String(demoState.settings.priceAmount)}
                  onChange={(e) => {
                    setPriceDraft(e.target.value);
                    const value = Number(e.target.value);
                    if (e.target.value !== '' && value >= 1 && value <= 999) {
                      updateDemoSettings({ priceAmount: Math.round(value * 100) / 100 });
                    }
                  }}
                  onBlur={() => setPriceDraft(null)}
                  aria-describedby="course-unlocks-price-hint"
                  className={`${FIELD} w-32`}
                />
              </label>
              <div className="pt-2 border-t border-slate-200 dark:border-white/10">
                <button
                  type="button"
                  className={`${SMALL_BUTTON} inline-flex items-center gap-2`}
                  onClick={() => {
                    resetDemoState();
                    showToast('The test site is back to how it starts.', 'info');
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Reset settings and unlocks
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default CourseUnlocksPanel;
