import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import type { ToastType } from '../../hooks/useToast';
import { createPortal } from 'react-dom';
import {
  X,
  Gauge,
  RefreshCw,
  Users,
  Zap,
  BatteryMedium,
  TrendingUp,
  Info,
  Check,
  RotateCcw,
  Download,
  DollarSign,
  School,
  Plus,
  ScrollText,
  Compass,
  GraduationCap,
} from 'lucide-react';
import {
  fetchMyQuotaStatus,
  fetchRoleQuotas,
  fetchUsageReport,
  fetchModelUsageReport,
  fetchSchools,
  createSchool,
  setSchoolQuota,
  assignUserSchool,
  setRoleQuota,
  setUserQuotaOverride,
  fetchFreeEvaluationLimit,
  setFreeEvaluationLimit,
  LIVE_LICENCE_STATUSES,
  type QuotaStatus,
  type QuotaRole,
  QUOTA_ROLES,
  type UsageReportRow,
  type ModelUsageRow,
  type SchoolRow,
} from '../../services/quotaService';
import {
  fetchCourseDemand,
  setCourseRequestStatus,
  type CourseDemandRow,
  type CourseRequestStatus,
} from '../../services/courseDemandService';
import { isCurriculumRemote } from '../../services/curriculumService';
import { createClass, enrolInClass } from '../../services/classService';
import { fetchMyClasses, type TeachingClass } from '../../services/responseService';
import { getSelectionSnapshot, subscribeAiConfig } from '../../services/aiConfig';
import { estCostForModelId, getModelById, getModelByProviderModel } from '../../services/aiModels';
import { SECTION_TITLE, TOOL_CLOSE, TOOL_HEAD, toolIconTile } from '../../utils/adminChrome';
import { CSV_BOM } from '../../utils/csv';
import {
  usageReportToCsv,
  estimateCostRange,
  formatCostRange,
  formatUsd,
  aggregateModelCosts,
} from '../../utils/usageReport';
import { fetchAcceptanceReport, type AcceptanceRow } from '../../services/agreementService';
import { AGREEMENT_VERSION } from '../../data/legalContent';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useScrollLock } from '../../hooks/useScrollLock';
import DataLoading from '../DataLoading';
import SignupLimitsSection from './SignupLimitsSection';
import StaffRegistrationQueue from './StaffRegistrationQueue';
import BandSpinner from '../BandSpinner';

interface UsageDashboardProps {
  isOpen: boolean;
  onClose: () => void;
  showToast: (message: string, type: ToastType) => void;
}

const ROLE_LABEL: Record<QuotaRole, string> = {
  admin: 'Admin',
  teacher: 'Teacher',
  student: 'Student',
  parent: 'Parent',
};

const ROLE_TONE: Record<QuotaRole, string> = {
  admin: 'bg-indigo-500/10 border-indigo-500/30 text-indigo-400 light:text-indigo-700',
  teacher: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 light:text-emerald-800',
  student: 'bg-sky-500/10 border-sky-500/30 text-sky-400 light:text-sky-700',
  parent: 'bg-amber-500/10 border-amber-500/30 text-amber-400 light:text-amber-800',
};

/** UTC date string (yyyy-mm-dd) — the same day-bucket the server counts in. */
const utcDay = (offsetDays = 0): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - offsetDays);
  return d.toISOString().slice(0, 10);
};

/** A UTC day bucket as a date. Read in UTC as well, or a browser west of Greenwich shows the
 *  day before the one the calls were counted in. */
const dayLabel = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/** When the day's budgets start again, on the reader's own clock ("11:00 am" in Sydney). */
const localResetTime = (): string => {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
};

const count = (n: number): string => n.toLocaleString('en-AU');
const countWord = (n: number, one: string, many = `${one}s`): string =>
  `${count(n)} ${n === 1 ? one : many}`;

/** A whole, non-negative limit as typed, or null when it is anything else. */
const parseLimit = (text: string): number | null =>
  /^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : null;

const withoutKey = (drafts: Record<string, string>, key: string): Record<string, string> =>
  Object.fromEntries(Object.entries(drafts).filter(([k]) => k !== key));

/** How many people the "Usage today" table lists before "Show all". A school's worth of
 *  accounts is hundreds of rows, and every other section sits below this one. */
const PEOPLE_SHOWN = 10;
/** How many names "Yet to accept" lists before "and N more". */
const NAMES_SHOWN = 30;

const INK = 'text-primary light:text-slate-900';
const INK_SOFT = 'text-secondary light:text-slate-700';
const QUIET = 'text-muted light:text-slate-600';
const HELP = `text-xs ${QUIET}`;
const COUNT_CHIP =
  'px-1.5 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-400 light:text-indigo-700 text-xs font-bold not-italic tabular-nums';

/** A field is 44px on a phone, with 16px type so iOS does not zoom the page to it. */
const FIELD =
  'min-h-11 sm:min-h-9 px-3 py-1.5 text-base sm:text-sm rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-white border border-edge text-primary light:text-slate-900 outline-none focus:border-[rgb(var(--color-accent))]/60';
const FIELD_SELECT = `${FIELD} min-w-0 max-w-full`;
/** Number boxes go without the browser's up and down arrows: they take the room of two digits. */
const FIGURES =
  'text-right font-mono [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
/** The limit box inside a table row, which is a step smaller from `md` so the row stays low. */
const ROW_FIELD = `w-16 md:w-20 min-h-11 md:min-h-8 px-2 py-1 text-base md:text-xs rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-white border border-edge text-primary light:text-slate-900 outline-none focus:border-[rgb(var(--color-accent))]/60 ${FIGURES}`;

/**
 * A button that is waiting is `aria-disabled`, never `disabled`: disabling the button that was
 * just pressed drops keyboard focus out of the window. `run` refuses a second press.
 */
const INERT = 'aria-disabled:opacity-50 aria-disabled:cursor-not-allowed';
const BUTTON = `min-h-11 sm:min-h-9 px-4 py-1.5 rounded-lg border text-sm font-bold transition-all inline-flex items-center justify-center gap-1.5 ${INERT}`;
const ICON_BUTTON = `w-11 h-11 md:w-8 md:h-8 shrink-0 rounded-lg border transition-all inline-flex items-center justify-center ${INERT}`;
const TONE_SET =
  'bg-emerald-500/10 text-emerald-500 light:text-emerald-800 border-emerald-500/30 hover:bg-emerald-500/20';
const TONE_ACCENT =
  'bg-[rgb(var(--color-accent))]/15 text-[rgb(var(--color-accent))] light:text-[rgb(var(--color-accent-dark))] border-[rgb(var(--color-accent))]/30 hover:bg-[rgb(var(--color-accent))]/25';
const TONE_QUIET =
  'bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-slate-100 text-muted border-edge hover:text-primary';

const TABLE_BOX =
  'rounded-xl border border-slate-200 dark:border-white/10 light:bg-surface overflow-x-auto';
const TABLE_HEAD = `t-label bg-[rgb(var(--color-bg-surface-inset))]/60 light:bg-slate-100 ${QUIET}`;
const TABLE_ROWS = 'divide-y divide-slate-200 dark:divide-white/10';
const ROW_HOVER = 'hover:bg-[rgb(var(--color-bg-surface-light))]/10 light:hover:bg-slate-50';
const CELL = 'px-3 sm:px-4 py-2.5';
const DIGITS = `font-mono tabular-nums ${INK_SOFT}`;
const NUMBER = `text-right ${DIGITS}`;

/**
 * A table too wide for a phone. Below `md` each row is laid out as a small card, so nothing
 * has to be scrolled sideways to be read or pressed; from `md` it is an ordinary table.
 */
const STACK_TABLE = 'block md:table w-full text-left text-sm';
const STACK_HEAD = `${TABLE_HEAD} hidden md:table-header-group`;
const STACK_BODY = `block md:table-row-group ${TABLE_ROWS}`;
const STACK_CELL = 'p-0 md:px-4 md:py-2.5';

const StatTile: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
}> = ({ icon, label, value, sub }) => (
  <div className="p-4 rounded-xl bg-[rgb(var(--color-bg-surface-inset))]/40 light:bg-surface light:shadow-sm border border-slate-200 dark:border-white/10">
    <div className={`t-label flex items-center gap-2 ${QUIET} mb-1.5`}>
      {icon}
      {label}
    </div>
    <div className={`text-2xl font-black ${INK} tabular-nums`}>{value}</div>
    {sub && <div className={`${HELP} mt-0.5`}>{sub}</div>}
  </div>
);

/** Bounded usage meter; status tint only at the meaningful thresholds and the
 *  numbers are always alongside as text, so state is never colour-alone. */
const UsageMeter: React.FC<{ used: number; limit: number }> = ({ used, limit }) => {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
  const tone =
    pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-[rgb(var(--color-accent))]';
  return (
    <div className="flex items-center gap-3 md:min-w-[150px]">
      <div className="flex-1 h-1.5 rounded-full bg-black/40 light:bg-slate-200 overflow-hidden border border-white/5 light:border-slate-300">
        <div className={`h-full ${tone} transition-all`} style={{ width: `${pct}%` }} />
      </div>
      <span
        className={`font-mono text-xs font-bold ${INK_SOFT} tabular-nums whitespace-nowrap md:min-w-[5rem] text-right`}
      >
        {count(used)}/{count(limit)}
      </span>
    </div>
  );
};

/** Stripe's words for a licence that is not live, in the app's. */
const LICENCE_WORDS: Record<string, string> = {
  none: 'no licence',
  canceled: 'cancelled',
  incomplete: 'checkout not completed',
  incomplete_expired: 'checkout not completed',
};

/**
 * A school's seat licence at a glance: is it live, and are more people using it
 * than were paid for?
 *
 * The over-seat warning is the reason this cell exists. Seats are the billed
 * quantity and membership is not capped per login, so a school can quietly grow
 * past what it bought — which is a conversation to have early and politely, not
 * a discovery to make at renewal. `plan_seats === undefined` means the RPC
 * predates the licence columns, which is "unknown", not "no licence".
 */
const LicenceCell: React.FC<{ school: SchoolRow }> = ({ school }) => {
  const live =
    school.plan_status !== undefined && LIVE_LICENCE_STATUSES.includes(school.plan_status);
  if (!live) {
    return (
      <span className={`${HELP} italic`}>
        {school.plan_status === undefined
          ? 'unknown'
          : (LICENCE_WORDS[school.plan_status] ?? school.plan_status)}
      </span>
    );
  }
  const seats = school.plan_seats ?? 0;
  const overSeats = seats > 0 && school.members > seats;
  const failing = school.plan_status === 'past_due';
  // "Renews" is only true while the licence is actually renewing. Stripe
  // keeps a cancelling subscription at status 'active' to the very end of
  // the period, so this row used to promise a renewal on the exact date
  // the whole school would drop back to the free tier. A date already gone
  // is not a renewal to come either: a failing payment leaves it behind.
  const endMs = school.plan_period_end ? Date.parse(school.plan_period_end) : NaN;
  const endWord = school.plan_cancel_at_period_end
    ? 'cancelled, ends'
    : endMs < Date.now()
      ? 'was due'
      : 'renews';
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      <span className="inline-flex flex-wrap items-center gap-x-1.5 font-bold">
        <span
          className={`w-1.5 h-1.5 shrink-0 rounded-full ${failing ? 'bg-amber-500' : 'bg-emerald-500'}`}
        />
        <span className={`${INK_SOFT} font-mono tabular-nums whitespace-nowrap`}>
          {countWord(seats, 'seat')}
        </span>
        {failing && (
          <span className="text-amber-500 light:text-amber-700 whitespace-nowrap">
            payment failing
          </span>
        )}
      </span>
      {overSeats && (
        <span className="font-bold text-amber-500 light:text-amber-700">
          {count(school.members - seats)} over — top up seats
        </span>
      )}
      {Number.isFinite(endMs) && (
        <span
          className={
            school.plan_cancel_at_period_end
              ? 'font-bold text-amber-500 light:text-amber-700'
              : QUIET
          }
        >
          {endWord}{' '}
          {new Date(endMs).toLocaleDateString('en-AU', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })}
        </span>
      )}
    </div>
  );
};

/** A limit box with its tick, and a clear button when there is something to clear. */
const LimitEditor: React.FC<{
  value: string;
  onChange: (value: string) => void;
  onSet: () => void;
  onClear?: () => void;
  busy: boolean;
  labels: { field: string; set: string; clear: string };
  titles: { set: string; clear: string };
}> = ({ value, onChange, onSet, onClear, busy, labels, titles }) => (
  <div className="flex items-center gap-1.5 justify-end">
    <input
      type="number"
      min={0}
      inputMode="numeric"
      aria-label={labels.field}
      placeholder="none"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSet();
      }}
      className={ROW_FIELD}
    />
    <button
      type="button"
      onClick={onSet}
      aria-disabled={busy || undefined}
      aria-label={labels.set}
      title={titles.set}
      className={`${ICON_BUTTON} ${TONE_SET}`}
    >
      <Check className="w-3.5 h-3.5" aria-hidden="true" />
    </button>
    {onClear ? (
      <button
        type="button"
        onClick={(e) => {
          // This button goes once the limit does, so focus moves to the box beside it first.
          if (!busy) e.currentTarget.parentElement?.querySelector('input')?.focus();
          onClear();
        }}
        aria-disabled={busy || undefined}
        aria-label={labels.clear}
        title={titles.clear}
        className={`${ICON_BUTTON} ${TONE_QUIET}`}
      >
        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    ) : (
      // Holds the clear button's place, so the boxes line up down the column.
      <span className="hidden md:block w-8 shrink-0" aria-hidden="true" />
    )}
  </div>
);

const SCHOOL_FAILED = 'The school update failed.';

/** What an admin can say about a requested course. 'new' is where every request starts. */
const DEMAND_CHOICES: { status: CourseRequestStatus; label: string }[] = [
  { status: 'planned', label: 'Planned' },
  { status: 'available', label: 'Available' },
  { status: 'declined', label: 'Declined' },
];

type FreshState = 'loading' | 'ready' | 'failed';

/**
 * Admin dashboard for monitoring and adjusting AI usage: headline numbers,
 * a 7-day call trend, per-user usage for today with INLINE override editing,
 * and the group (role) daily limits. All adjustments go through the
 * admin-gated RPCs; enforcement itself lives in the proxy + database.
 *
 * Only the first read after opening shows the loader. A change re-reads behind
 * the page, so the admin keeps their place, their focus and anything typed in
 * another section. For the same reason what is typed is held as a draft over
 * the stored value and never copied from it: a re-read cannot overwrite it.
 */
const UsageDashboard: React.FC<UsageDashboardProps> = ({ isOpen, onClose, showToast }) => {
  const remote = isCurriculumRemote();
  // The usage report, the admin's own quota and the group limits: 'ready' once they have
  // been read since opening, and it stays so when a later refresh fails.
  const [figures, setFigures] = useState<FreshState>('loading');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const busyRef = useRef(false);
  // Each read takes a number and only the newest may write, so a slow first read
  // cannot land after the re-read that follows a change.
  const requestRef = useRef(0);
  // Pressing Refresh also asks the two sections that keep their own data to read again.
  const [refreshKey, setRefreshKey] = useState(0);
  const [report, setReport] = useState<UsageReportRow[]>([]);
  const [modelUsage, setModelUsage] = useState<ModelUsageRow[]>([]);
  const [myStatus, setMyStatus] = useState<QuotaStatus | null>(null);
  const [savedLimits, setSavedLimits] = useState<Partial<Record<QuotaRole, number>>>({});
  const [limitDrafts, setLimitDrafts] = useState<Partial<Record<QuotaRole, string>>>({});
  // Per-row override drafts, keyed by username.
  const [overrideDrafts, setOverrideDrafts] = useState<Record<string, string>>({});
  const [peopleFilter, setPeopleFilter] = useState('');
  const [showEveryone, setShowEveryone] = useState(false);
  // Fallback editor for users with no usage row today.
  const [extraUser, setExtraUser] = useState('');
  const [extraLimit, setExtraLimit] = useState('');
  // Schools (shared quota pools, schema §12). null = the RPC is absent
  // (database pre-dates the migration) and the section hides itself.
  const [schools, setSchools] = useState<SchoolRow[] | null>(null);
  // null = the acceptance RPC is unavailable (mock mode / unmigrated database),
  // which hides the panel rather than reporting a false zero.
  const [acceptance, setAcceptance] = useState<AcceptanceRow[] | null>(null);
  const [schoolLimitDrafts, setSchoolLimitDrafts] = useState<Record<string, string>>({});
  const [newSchoolName, setNewSchoolName] = useState('');
  const [newSchoolLimit, setNewSchoolLimit] = useState('');
  const [memberUser, setMemberUser] = useState('');
  const [memberSchool, setMemberSchool] = useState('');
  // Classes (schema §19). Same progressive-enhancement rule as schools: null
  // means `list_my_classes` is absent, so the panel hides rather than claiming
  // the deployment has no classes. `list_my_classes` returns every class for an
  // admin (can_view_class short-circuits on is_admin), so this is the whole set.
  const [classes, setClasses] = useState<TeachingClass[] | null>(null);
  const [newClassSchool, setNewClassSchool] = useState('');
  const [newClassName, setNewClassName] = useState('');
  const [newClassOwner, setNewClassOwner] = useState('');
  const [newClassYear, setNewClassYear] = useState('12');
  const [enrolClassId, setEnrolClassId] = useState('');
  const [enrolUser, setEnrolUser] = useState('');
  const [enrolRole, setEnrolRole] = useState<'student' | 'co_teacher'>('student');
  // The paywall's headline number, as the DATABASE is enforcing it right now.
  // null = unreadable (mock mode, or a database predating §14) and the control
  // hides rather than offering to change something it cannot read.
  const [freeEvalLimit, setFreeEvalLimit] = useState<number | null>(null);
  const [freeEvalDraft, setFreeEvalDraft] = useState<string | null>(null);
  // Course demand (schema §21). null = the RPC is absent, same progressive-
  // enhancement rule as schools and acceptance.
  const [demand, setDemand] = useState<CourseDemandRow[] | null>(null);
  const [showClosedDemand, setShowClosedDemand] = useState(false);
  // The same flag, readable from `load` without making it a dependency: as one,
  // ticking "Show closed" would re-run every read here to refetch one list.
  const showClosedRef = useRef(showClosedDemand);
  showClosedRef.current = showClosedDemand;

  useEscapeKey(isOpen && !isBusy, onClose);
  useScrollLock(isOpen);

  // The optional sections read at least once, so a later failure can be told from an absent RPC.
  const seenRef = useRef(new Set<string>());

  const load = useCallback(
    async (quiet = false) => {
      if (!remote) {
        setIsLoading(false);
        return;
      }
      const id = ++requestRef.current;
      const isCurrent = () => id === requestRef.current;
      setIsLoading(true);

      const readFigures = async () => {
        const [rows, status, roleQuotas] = await Promise.all([
          fetchUsageReport(7),
          fetchMyQuotaStatus(),
          fetchRoleQuotas(),
        ]);
        if (!isCurrent()) return;
        setReport(rows);
        setMyStatus(status);
        setSavedLimits(Object.fromEntries(roleQuotas.map((q) => [q.role, q.daily_limit])));
        setFigures('ready');
      };

      // Everything else is a progressive enhancement: each reads an RPC that is
      // absent on a database that pre-dates its migration, and its absence must
      // leave its own section out and not fail the dashboard. They do not depend
      // on one another, so they are read together.
      const notReread: string[] = [];
      const readOptional = async <T,>(
        name: string,
        read: () => Promise<T>,
        apply: (value: T) => void
      ) => {
        try {
          const value = await read();
          if (!isCurrent()) return;
          apply(value);
          seenRef.current.add(name);
        } catch {
          // Never read: the section stays out. Read before: it keeps what it showed, and says so.
          if (seenRef.current.has(name)) notReread.push(name);
        }
      };

      const optional = Promise.all([
        readOptional('spend by engine', () => fetchModelUsageReport(7), setModelUsage),
        readOptional('schools', fetchSchools, setSchools),
        // `fetchMyClasses` already swallows the pre-§19 error and returns [], so an
        // empty list means "no classes yet", the state that panel exists to end.
        readOptional('classes', fetchMyClasses, setClasses),
        readOptional('agreement', fetchAcceptanceReport, setAcceptance),
        readOptional('free plan', fetchFreeEvaluationLimit, setFreeEvalLimit),
        readOptional('course demand', () => fetchCourseDemand(showClosedRef.current), setDemand),
      ]);

      let failure: string | null = null;
      try {
        await readFigures();
      } catch (e) {
        failure = e instanceof Error ? e.message : 'Failed to load usage data.';
        if (isCurrent()) {
          setFigures((prev) => (prev === 'ready' ? prev : 'failed'));
          if (!quiet) showToast(failure, 'error');
        }
      }
      await optional;
      if (!isCurrent()) return;
      if (!failure && notReread.length > 0) failure = `Could not re-read: ${notReread.join(', ')}.`;
      setLoadError(failure);
      setIsLoading(false);
    },
    [remote, showToast]
  );

  // Each opening starts clean: a fresh read, and nothing left over from last time.
  useEffect(() => {
    if (!isOpen) return;
    setFigures('loading');
    setLoadError(null);
    setLimitDrafts({});
    setOverrideDrafts({});
    setSchoolLimitDrafts({});
    setFreeEvalDraft(null);
    setPeopleFilter('');
    setShowEveryone(false);
    void load();
  }, [isOpen, load]);

  const refresh = () => {
    if (isLoading || busyRef.current || !remote) return;
    setRefreshKey((n) => n + 1);
    void load();
  };

  /** Refetch the demand list alone, for the "Show closed" box and a status change. */
  const loadDemand = async (includeClosed: boolean) => {
    try {
      setDemand(await fetchCourseDemand(includeClosed));
    } catch {
      // Absent before §21: hide the panel rather than fail the dashboard.
      setDemand(null);
    }
  };

  const today = utcDay(0);
  const todayRows = useMemo(
    () => report.filter((r) => r.day === today).sort((a, b) => b.calls - a.calls),
    [report, today]
  );

  const filterText = peopleFilter.trim().toLowerCase();
  const matchingRows = filterText
    ? todayRows.filter(
        (r) =>
          r.username.toLowerCase().includes(filterText) ||
          ROLE_LABEL[r.role].toLowerCase().startsWith(filterText)
      )
    : todayRows;
  const shownRows = filterText || showEveryone ? matchingRows : matchingRows.slice(0, PEOPLE_SHOWN);

  const trend = useMemo(() => {
    // Last 7 UTC days, oldest first, zero-filled so quiet days stay visible.
    const byDay = new Map<string, number>();
    report.forEach((r) => byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.calls));
    const days = Array.from({ length: 7 }, (_, i) => utcDay(6 - i));
    const rows = days.map((day) => ({ day, calls: byDay.get(day) ?? 0 }));
    const max = Math.max(1, ...rows.map((r) => r.calls));
    return { rows, max };
  }, [report]);

  const callsToday = todayRows.reduce((sum, r) => sum + r.calls, 0);

  // The active engines set the price band for the spend estimate. Because the
  // quota counter records calls (not which model served each one), the best we
  // can do is bound the cost between the configured basic and reasoning
  // engines — see utils/usageReport.estimateCostRange.
  const selection = useSyncExternalStore(subscribeAiConfig, getSelectionSnapshot);
  const engines = useMemo(() => {
    const basic = getModelById(selection.basic);
    const reasoning = getModelById(selection.reasoning);
    const prices = [estCostForModelId(selection.basic), estCostForModelId(selection.reasoning)];
    const labels = Array.from(
      new Set([basic?.label, reasoning?.label].filter(Boolean) as string[])
    );
    return { prices, labels };
  }, [selection]);
  const costRangeToday = useMemo(
    () => estimateCostRange(callsToday, engines.prices),
    [callsToday, engines.prices]
  );

  // Price a recorded provider-model string from the registry (unknown models
  // keep their raw string and cost nothing, so the breakdown never hides them).
  const modelMeta = useCallback((model: string) => {
    const opt = getModelByProviderModel(model);
    return { label: opt?.label ?? model, price: opt?.estCostPerCall ?? 0 };
  }, []);

  // Exact spend from the per-model tally: today for the headline tile, and over
  // the whole 7-day window for the breakdown section. Empty when the breakdown
  // is unavailable (pre-migration or no calls yet) — the tile then falls back
  // to the call-count range.
  const modelCostToday = useMemo(
    () =>
      aggregateModelCosts(
        modelUsage.filter((r) => r.day === today),
        modelMeta
      ),
    [modelUsage, today, modelMeta]
  );
  const modelCost7d = useMemo(
    () => aggregateModelCosts(modelUsage, modelMeta),
    [modelUsage, modelMeta]
  );
  const hasExactToday = modelCostToday.totalCalls > 0;
  const hasEngineSpend = modelCost7d.rows.length > 0;

  const handleExportCsv = () => {
    if (report.length === 0) {
      showToast('No usage recorded for this period yet, so there is nothing to export.', 'info');
      return;
    }
    try {
      const blob = new Blob([CSV_BOM, usageReportToCsv(report)], {
        type: 'text/csv;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `hsc_ai_usage_${today}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast(`Exported ${countWord(report.length, 'usage row')} to CSV.`, 'success');
    } catch {
      showToast('Failed to prepare the CSV download.', 'error');
    }
  };

  /**
   * Make one change, say how it went, then re-read behind the page. One at a time:
   * a second press while a change is on its way is ignored. A failure re-reads too,
   * because a save that covers several rows may have stopped part way.
   */
  const run = async (
    action: () => Promise<void>,
    done: string,
    failed: string,
    reload: () => Promise<void> = () => load(true)
  ) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setIsBusy(true);
    try {
      await action();
      showToast(done, 'success');
    } catch (e) {
      showToast(e instanceof Error ? e.message : failed, 'error');
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
    void reload();
  };

  const limitText = (role: QuotaRole): string =>
    limitDrafts[role] ?? (savedLimits[role] === undefined ? '' : String(savedLimits[role]));
  const limitsChanged = QUOTA_ROLES.some(
    (role) => limitDrafts[role] !== undefined && parseLimit(limitText(role)) !== savedLimits[role]
  );

  const handleSaveLimits = () => {
    if (!limitsChanged) return;
    // Check every group before writing any, so one bad field saves nothing.
    const next: { role: QuotaRole; limit: number }[] = [];
    for (const role of QUOTA_ROLES) {
      const limit = parseLimit(limitText(role));
      if (limit === null) {
        showToast(`${ROLE_LABEL[role]} limit must be a non-negative number.`, 'error');
        return;
      }
      next.push({ role, limit });
    }
    void run(
      async () => {
        for (const { role, limit } of next) await setRoleQuota(role, limit);
        setSavedLimits(Object.fromEntries(next.map(({ role, limit }) => [role, limit])));
        setLimitDrafts({});
      },
      'Group limits saved — they apply to the next call.',
      'Failed to save limits.'
    );
  };

  const applyOverride = (username: string, limit: number | null, after?: () => void) =>
    run(
      async () => {
        await setUserQuotaOverride(username, limit);
        setOverrideDrafts((prev) => withoutKey(prev, username));
        after?.();
      },
      limit === null
        ? `Override cleared for ${username} — the group limit applies.`
        : `${username} now has a personal limit of ${limit}/day.`,
      'Failed to update the override.'
    );

  const overrideText = (row: UsageReportRow): string =>
    overrideDrafts[row.username] ?? (row.override === null ? '' : String(row.override));

  const handleRowOverride = (row: UsageReportRow) => {
    const limit = parseLimit(overrideText(row));
    if (limit === null) {
      showToast('Enter a non-negative daily limit for the override.', 'error');
      return;
    }
    void applyOverride(row.username, limit);
  };

  const handleExtraOverride = (clear: boolean) => {
    const username = extraUser.trim();
    if (!username) {
      showToast('Enter a username.', 'error');
      return;
    }
    const limit = clear ? null : parseLimit(extraLimit);
    if (!clear && limit === null) {
      showToast('Enter a non-negative daily limit, or use Clear.', 'error');
      return;
    }
    void applyOverride(username, limit, () => {
      setExtraUser('');
      setExtraLimit('');
    });
  };

  // --- Paywall settings -----------------------------------------------------

  const freeEvalText = freeEvalDraft ?? (freeEvalLimit === null ? '' : String(freeEvalLimit));
  const freeEvalChanged = freeEvalText.trim() !== String(freeEvalLimit);

  const handleSaveFreeEvalLimit = () => {
    if (!freeEvalChanged) return;
    const limit = parseLimit(freeEvalText);
    if (limit === null || limit > 1000) {
      showToast('Enter a daily allowance between 0 and 1000.', 'error');
      return;
    }
    void run(
      async () => {
        await setFreeEvaluationLimit(limit);
        setFreeEvalLimit(limit);
        setFreeEvalDraft(null);
      },
      limit === 0
        ? 'Free marking is now switched off — free accounts get no evaluations.'
        : `Free accounts now get ${countWord(limit, 'marked evaluation')} a day.`,
      'Could not save that allowance.'
    );
  };

  // --- Course demand --------------------------------------------------------

  const handleDemandStatus = (row: CourseDemandRow, status: CourseRequestStatus) => {
    if (row.status === status) return;
    void run(
      () => setCourseRequestStatus(row.id, status),
      `“${row.name}” marked ${status}.`,
      'Could not update that request.',
      () => loadDemand(showClosedDemand)
    );
  };

  // --- Schools (shared quota pools) ---------------------------------------

  const handleCreateSchool = () => {
    const name = newSchoolName.trim();
    if (!name) {
      showToast('Enter a name for the new school.', 'error');
      return;
    }
    const limit = newSchoolLimit.trim() === '' ? null : parseLimit(newSchoolLimit);
    if (limit === null && newSchoolLimit.trim() !== '') {
      showToast('Pooled limit must be a non-negative number, or blank for no pooled cap.', 'error');
      return;
    }
    void run(
      async () => {
        await createSchool(name, limit);
        setNewSchoolName('');
        setNewSchoolLimit('');
      },
      `School "${name}" created.`,
      SCHOOL_FAILED
    );
  };

  const poolText = (school: SchoolRow): string =>
    schoolLimitDrafts[school.name] ??
    (school.daily_ai_limit === null ? '' : String(school.daily_ai_limit));

  const handleSchoolLimit = (school: SchoolRow, clear: boolean) => {
    const { name } = school;
    const limit = clear ? null : parseLimit(poolText(school));
    if (!clear && limit === null) {
      showToast('Enter a non-negative pooled limit, or use Clear.', 'error');
      return;
    }
    void run(
      async () => {
        await setSchoolQuota(name, limit);
        setSchoolLimitDrafts((prev) => withoutKey(prev, name));
      },
      limit === null
        ? `"${name}" now has no pooled cap — members are only individually limited.`
        : `"${name}" now shares ${countWord(limit, 'call')} a day.`,
      SCHOOL_FAILED
    );
  };

  const handleAssignMember = (clear: boolean) => {
    const username = memberUser.trim();
    if (!username) {
      showToast('Enter the username to place.', 'error');
      return;
    }
    if (!clear && !memberSchool) {
      showToast('Pick the school to place them in.', 'error');
      return;
    }
    void run(
      async () => {
        await assignUserSchool(username, clear ? null : memberSchool);
        setMemberUser('');
      },
      clear ? `${username} removed from their school.` : `${username} placed in "${memberSchool}".`,
      SCHOOL_FAILED
    );
  };

  // --- Classes (schema §19) ------------------------------------------------
  //
  // The write half of class record-keeping, which the database has had since
  // §19 and no client has ever called. Without it `visible_student_ids` returns
  // nothing for a teacher, so every teacher-facing analytic is permanently
  // empty however much work students do.

  const handleCreateClass = () => {
    const school = newClassSchool.trim();
    const name = newClassName.trim();
    const owner = newClassOwner.trim();
    if (!school || !name || !owner) {
      showToast('A class needs a school, a name and an owning teacher.', 'error');
      return;
    }
    const year = newClassYear.trim() === '' ? null : parseLimit(newClassYear);
    if (newClassYear.trim() !== '' && (year === null || year < 7 || year > 12)) {
      showToast('Year must be between 7 and 12, or blank.', 'error');
      return;
    }
    void run(
      async () => {
        await createClass(school, name, owner, year);
        setNewClassName('');
        setNewClassOwner('');
      },
      `Class "${name}" created — ${owner} can now see its students' work.`,
      'The class was not created.'
    );
  };

  const handleEnrol = () => {
    const username = enrolUser.trim();
    if (!enrolClassId) {
      showToast('Pick the class to enrol them in.', 'error');
      return;
    }
    if (!username) {
      showToast('Enter the username to enrol.', 'error');
      return;
    }
    const className = (classes ?? []).find((c) => c.id === enrolClassId)?.name ?? 'the class';
    void run(
      async () => {
        await enrolInClass(enrolClassId, username, enrolRole);
        setEnrolUser('');
      },
      `${username} enrolled in "${className}" as ${enrolRole === 'co_teacher' ? 'a co-teacher' : 'a student'}.`,
      'They were not enrolled.'
    );
  };

  /** Enter in any field of a small form does what its main button does. */
  const onSubmit = (action: () => void) => (e: React.FormEvent) => {
    e.preventDefault();
    action();
  };

  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);

  if (!isOpen) return null;

  const heading = `${SECTION_TITLE} flex items-center gap-2`;
  const busyProps = { 'aria-disabled': isBusy || undefined };
  const yetToAccept = (acceptance ?? []).filter((a) => !a.accepted);

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="AI usage"
      className="fixed inset-0 z-modal-elevated bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[rgb(var(--color-bg-surface))] rounded-surface shadow-lg w-full max-w-6xl border border-slate-300 dark:border-white/10 clip-stable animate-fade-in-up overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`px-4 sm:px-6 py-5 border-b border-slate-200 dark:border-white/10 ${TOOL_HEAD} flex items-start justify-between gap-2 sm:gap-4 min-w-0`}
        >
          <div className="flex items-start gap-3 sm:gap-4 min-w-0">
            {/* Decorative on a phone: the words need the width more than the tile. */}
            <div
              className={`${toolIconTile(
                'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
              )} hidden sm:flex`}
            >
              <Gauge className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className={`text-xl font-bold ${INK}`}>AI usage</h2>
              <p className={`text-sm ${QUIET}`}>
                Spending, and daily budgets for each group and person
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!remote || report.length === 0}
              aria-label="Export usage report as CSV"
              title="Download the usage report (CSV)"
              className="w-11 h-11 sm:w-9 sm:h-9 shrink-0 rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/50 light:bg-slate-200 hover:bg-white/10 light:hover:bg-slate-300 transition-all flex items-center justify-center disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-muted" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={refresh}
              aria-disabled={isLoading || isBusy || !remote || undefined}
              aria-busy={isLoading || undefined}
              aria-label="Refresh"
              title="Read the figures again"
              className={`w-11 h-11 sm:w-9 sm:h-9 shrink-0 rounded-lg bg-[rgb(var(--color-bg-surface-inset))]/50 light:bg-slate-200 hover:bg-white/10 light:hover:bg-slate-300 transition-all flex items-center justify-center ${INERT}`}
            >
              {isLoading ? (
                <BandSpinner size="sm" />
              ) : (
                <RefreshCw className="w-4 h-4 text-muted" aria-hidden="true" />
              )}
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className={TOOL_CLOSE}>
              <X className="w-4 h-4 text-muted" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 custom-scrollbar space-y-8 light:bg-surface-inset">
          {!remote ? (
            <div className="text-center py-16">
              <Info className="w-12 h-12 text-muted mx-auto mb-3" />
              <p className={`${INK_SOFT} font-medium`}>Usage metering requires Supabase.</p>
              <p className={`${HELP} max-w-sm mx-auto mt-1`}>
                In local mode there are no user identities to meter, so the proxy does not enforce
                quotas. Configure VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (and their server-side
                copies) to enable budgets.
              </p>
            </div>
          ) : figures === 'loading' ? (
            <DataLoading label="Loading usage" />
          ) : (
            <>
              {loadError && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-red-500/40 bg-red-500/10 light:bg-red-50 light:border-red-300"
                >
                  <p className="text-sm text-red-400 light:text-red-800 min-w-0">
                    {figures === 'ready'
                      ? 'The last refresh did not finish, so some figures below are from before it. '
                      : 'The usage figures could not be read. '}
                    {loadError}
                  </p>
                  <button
                    type="button"
                    onClick={refresh}
                    aria-disabled={isLoading || undefined}
                    className={`${BUTTON} ${TONE_QUIET}`}
                  >
                    Try again
                  </button>
                </div>
              )}

              {figures === 'ready' && (
                <>
                  {/* Headline numbers */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <StatTile
                      icon={<Zap className="w-3.5 h-3.5" />}
                      label="Calls today"
                      value={count(callsToday)}
                      sub="across all users (UTC day)"
                    />
                    <StatTile
                      icon={<Users className="w-3.5 h-3.5" />}
                      label="Active users"
                      value={count(todayRows.length)}
                      sub="made at least one call today"
                    />
                    <StatTile
                      icon={<BatteryMedium className="w-3.5 h-3.5" />}
                      label="My remaining"
                      value={myStatus ? count(myStatus.remaining) : '—'}
                      sub={myStatus ? `of ${count(myStatus.limit)} today` : undefined}
                    />
                    <StatTile
                      icon={<DollarSign className="w-3.5 h-3.5" />}
                      label="Est. cost today"
                      value={
                        hasExactToday
                          ? formatUsd(modelCostToday.totalCost)
                          : `~${formatCostRange(costRangeToday)}`
                      }
                      sub={
                        hasExactToday
                          ? `US dollars, ${countWord(modelCostToday.totalCalls, 'call')} priced by engine`
                          : engines.labels.length > 0
                            ? `US dollars, est. @ ${engines.labels.join(' / ')}`
                            : 'US dollars, call price × calls'
                      }
                    />
                  </div>

                  <div className={hasEngineSpend ? 'grid gap-8 lg:grid-cols-2 lg:gap-6' : ''}>
                    {/* 7-day trend */}
                    <section className="min-w-0">
                      <h3 className={`${heading} mb-3`}>
                        <TrendingUp className="w-3.5 h-3.5" /> Calls · last 7 days
                      </h3>
                      <div className="space-y-2">
                        {trend.rows.map(({ day, calls }) => (
                          <div
                            key={day}
                            className="flex items-center gap-3"
                            title={`${day}: ${calls} calls`}
                          >
                            <span className={`w-20 shrink-0 ${HELP} whitespace-nowrap`}>
                              {dayLabel(day)}
                            </span>
                            <div className="flex-1 h-5 rounded-lg bg-black/30 light:bg-slate-200 overflow-hidden">
                              <div
                                className="h-full rounded-lg bg-[rgb(var(--color-accent))]/80"
                                style={{ width: `${(calls / trend.max) * 100}%` }}
                              />
                            </div>
                            <span
                              className={`w-14 text-right font-mono text-xs font-bold ${INK_SOFT} tabular-nums`}
                            >
                              {count(calls)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>

                    {/* Spend by engine — only rendered once the proxy has recorded
                        per-model usage (best-effort; absent on an un-migrated DB). */}
                    {hasEngineSpend && (
                      <section className="min-w-0">
                        <h3 className={`${heading} mb-3`}>
                          <DollarSign className="w-3.5 h-3.5" /> Spend by engine · last 7 days
                        </h3>
                        <div className={TABLE_BOX}>
                          <table className="w-full text-left text-sm">
                            <thead className={TABLE_HEAD}>
                              <tr>
                                <th className={CELL}>Engine</th>
                                <th className={`${CELL} text-right`}>Calls</th>
                                <th className={`${CELL} text-right`}>Est. cost (US$)</th>
                              </tr>
                            </thead>
                            <tbody className={TABLE_ROWS}>
                              {modelCost7d.rows.map((r) => (
                                <tr key={r.model} className={ROW_HOVER}>
                                  <td className={`${CELL} ${INK}`}>
                                    {r.label}
                                    <span
                                      className={`block sm:inline sm:ml-2 font-mono ${HELP} [overflow-wrap:anywhere]`}
                                    >
                                      {r.model}
                                    </span>
                                  </td>
                                  <td className={`${CELL} ${NUMBER}`}>{count(r.calls)}</td>
                                  <td className={`${CELL} ${NUMBER}`}>{formatUsd(r.cost)}</td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot
                              className={`bg-[rgb(var(--color-bg-surface-inset))]/40 light:bg-slate-50 border-t border-slate-200 dark:border-white/10 ${INK} font-bold`}
                            >
                              <tr>
                                <td className={CELL}>Total</td>
                                <td className={`${CELL} text-right font-mono tabular-nums`}>
                                  {count(modelCost7d.totalCalls)}
                                </td>
                                <td className={`${CELL} text-right font-mono tabular-nums`}>
                                  {formatUsd(modelCost7d.totalCost)}
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                        <p className={`mt-2 ${HELP}`}>
                          Estimated at each engine&apos;s blended price per call. Good for comparing
                          engines and sanity-checking spend, not an invoice.
                        </p>
                      </section>
                    )}
                  </div>
                </>
              )}

              {/* Agreement acceptance — a compliance question a school will be
                  asked ("has every student agreed to the current terms?") and
                  could not previously answer. Progressive enhancement: hidden
                  entirely when the RPC is absent, rather than showing an empty
                  table that would read as "nobody has accepted". */}
              {acceptance && acceptance.length > 0 && (
                <section>
                  <h3 className={`${heading} mb-3`}>
                    <ScrollText className="w-3.5 h-3.5" /> Agreement v{AGREEMENT_VERSION} ·
                    acceptance
                  </h3>
                  <p className="flex flex-wrap items-baseline gap-x-3">
                    <span className={`text-2xl font-black ${INK} tabular-nums`}>
                      {count(acceptance.length - yetToAccept.length)}
                      <span className={`text-sm ${QUIET}`}> / {count(acceptance.length)}</span>
                    </span>
                    <span className={HELP}>accounts have accepted the current agreement.</span>
                  </p>
                  {yetToAccept.length > 0 && (
                    <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 light:bg-amber-50 light:border-amber-300 p-3">
                      <p className="t-label text-amber-500 light:text-amber-800 mb-2">
                        Yet to accept ({count(yetToAccept.length)})
                      </p>
                      <p className={`text-xs ${INK_SOFT} leading-relaxed break-words`}>
                        {yetToAccept
                          .slice(0, NAMES_SHOWN)
                          .map((a) => a.username)
                          .join(', ')}
                        {yetToAccept.length > NAMES_SHOWN &&
                          `, and ${count(yetToAccept.length - NAMES_SHOWN)} more`}
                      </p>
                      <p className={`mt-2 ${HELP}`}>
                        They will be asked the next time they sign in. Nobody reaches the workspace
                        without accepting.
                      </p>
                    </div>
                  )}
                </section>
              )}

              {/* Per-user usage today, with inline override editing */}
              <section>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mb-3">
                  <h3 className={heading}>
                    <Users className="w-3.5 h-3.5" /> Usage today · per user
                  </h3>
                  {figures === 'ready' && todayRows.length > PEOPLE_SHOWN && (
                    <input
                      type="search"
                      aria-label="Filter by username or group"
                      placeholder="Filter by username or group"
                      value={peopleFilter}
                      onChange={(e) => setPeopleFilter(e.target.value)}
                      className={`${FIELD} w-full sm:w-72`}
                    />
                  )}
                </div>
                {figures !== 'ready' ? null : todayRows.length === 0 ? (
                  <p className={`text-sm ${QUIET} italic py-4`}>No AI calls yet today.</p>
                ) : shownRows.length === 0 ? (
                  <p className={`text-sm ${QUIET} italic py-4`}>
                    Nobody matching that has used the AI today.
                  </p>
                ) : (
                  <>
                    <div className={TABLE_BOX}>
                      <table className={STACK_TABLE}>
                        <thead className={STACK_HEAD}>
                          <tr>
                            <th className="px-4 py-2.5">User</th>
                            <th className="px-4 py-2.5">Group</th>
                            <th className="px-4 py-2.5 w-1/3">Usage</th>
                            <th className="px-4 py-2.5 text-right">Personal override</th>
                          </tr>
                        </thead>
                        <tbody className={STACK_BODY}>
                          {shownRows.map((row) => (
                            <tr
                              key={row.username}
                              className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 p-3 md:table-row ${ROW_HOVER}`}
                            >
                              <td
                                className={`${STACK_CELL} font-mono [overflow-wrap:anywhere] ${INK}`}
                              >
                                {row.username}
                              </td>
                              <td className={`${STACK_CELL} justify-self-end`}>
                                <span
                                  className={`px-1.5 py-0.5 rounded-lg border text-xs font-bold ${ROLE_TONE[row.role]}`}
                                >
                                  {ROLE_LABEL[row.role]}
                                </span>
                              </td>
                              <td className={STACK_CELL}>
                                <UsageMeter used={row.calls} limit={row.limit} />
                              </td>
                              <td className={STACK_CELL}>
                                <LimitEditor
                                  value={overrideText(row)}
                                  onChange={(value) =>
                                    setOverrideDrafts((prev) => ({
                                      ...prev,
                                      [row.username]: value,
                                    }))
                                  }
                                  onSet={() => handleRowOverride(row)}
                                  onClear={
                                    row.override === null
                                      ? undefined
                                      : () => void applyOverride(row.username, null)
                                  }
                                  busy={isBusy}
                                  labels={{
                                    field: `Override for ${row.username}`,
                                    set: `Set override for ${row.username}`,
                                    clear: `Clear override for ${row.username}`,
                                  }}
                                  titles={{
                                    set: 'Set a personal daily limit for this user',
                                    clear: 'Clear the override — the group limit applies again',
                                  }}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {!filterText && todayRows.length > PEOPLE_SHOWN && (
                      <button
                        type="button"
                        aria-expanded={showEveryone}
                        onClick={() => setShowEveryone((v) => !v)}
                        className={`${BUTTON} ${TONE_QUIET} mt-3`}
                      >
                        {showEveryone
                          ? `Show the busiest ${PEOPLE_SHOWN}`
                          : `Show all ${count(todayRows.length)} people`}
                      </button>
                    )}
                  </>
                )}

                {/* Fallback: adjust a user who hasn't called the AI today */}
                <form onSubmit={onSubmit(() => handleExtraOverride(false))} className="mt-4">
                  <p className={`t-label ${QUIET} mb-1.5`}>
                    Adjust someone who is not listed above
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      placeholder="username"
                      aria-label="Other username"
                      autoComplete="off"
                      value={extraUser}
                      onChange={(e) => setExtraUser(e.target.value)}
                      className={`${FIELD} w-full sm:w-64 min-w-0`}
                    />
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      placeholder="limit"
                      aria-label="Other user daily limit"
                      value={extraLimit}
                      onChange={(e) => setExtraLimit(e.target.value)}
                      className={`${FIELD} w-24 ${FIGURES}`}
                    />
                    <button type="submit" {...busyProps} className={`${BUTTON} ${TONE_SET}`}>
                      Set
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExtraOverride(true)}
                      {...busyProps}
                      className={`${BUTTON} ${TONE_QUIET}`}
                    >
                      Clear
                    </button>
                  </div>
                </form>
              </section>

              <div className={freeEvalLimit !== null ? 'grid gap-8 lg:grid-cols-2 lg:gap-6' : ''}>
                {/* Group limits */}
                {figures === 'ready' && (
                  <section className="min-w-0">
                    <h3 className={`${heading} mb-3`}>
                      <Gauge className="w-3.5 h-3.5" /> Group daily limits
                    </h3>
                    <p className={`${HELP} mb-3`}>
                      AI calls a day for each person in the group. Budgets reset at midnight UTC,
                      which is {localResetTime()} here. A personal override always beats its group
                      limit.
                    </p>
                    <form onSubmit={onSubmit(handleSaveLimits)}>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {QUOTA_ROLES.map((role) => (
                          <label key={role} className="flex flex-col gap-1 min-w-0">
                            <span className={`t-label ${QUIET}`}>{ROLE_LABEL[role]}s</span>
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              aria-label={`${ROLE_LABEL[role]}s daily limit`}
                              value={limitText(role)}
                              onChange={(e) =>
                                setLimitDrafts((prev) => ({ ...prev, [role]: e.target.value }))
                              }
                              className={`${FIELD} w-full ${FIGURES}`}
                            />
                          </label>
                        ))}
                      </div>
                      <button
                        type="submit"
                        aria-disabled={isBusy || !limitsChanged || undefined}
                        className={`${BUTTON} ${TONE_ACCENT} mt-3`}
                      >
                        Save group limits
                      </button>
                    </form>
                  </section>
                )}

                {/* The paywall's headline number. Distinct from the budgets above:
                    those protect the provider bill and apply to everyone, this one
                    is the commercial limit and only bites on the free plan. It was
                    adjustable in the database from the day it shipped but had no
                    control here, so changing it meant opening the SQL editor.
                    Hidden when the setting can't be read (mock mode, or a database
                    predating §14) rather than offering to change a guess. */}
                {freeEvalLimit !== null && (
                  <section className="min-w-0">
                    <h3 className={`${heading} mb-3`}>
                      <ScrollText className="w-3.5 h-3.5" /> Free plan · daily marked evaluations
                    </h3>
                    <p className={`${HELP} mb-3`}>
                      Answers a free account can have marked each day. Paid plans, teachers and
                      admins are never metered by this. It applies from the next evaluation, and the
                      app quotes the number you set here.
                    </p>
                    <form onSubmit={onSubmit(handleSaveFreeEvalLimit)}>
                      <label className="flex flex-col gap-1 w-40">
                        <span className={`t-label ${QUIET}`}>Evaluations per day</span>
                        <input
                          type="number"
                          min={0}
                          max={1000}
                          inputMode="numeric"
                          aria-label="Free plan daily evaluation allowance"
                          value={freeEvalText}
                          onChange={(e) => setFreeEvalDraft(e.target.value)}
                          className={`${FIELD} w-full ${FIGURES}`}
                        />
                      </label>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <button
                          type="submit"
                          aria-disabled={isBusy || !freeEvalChanged || undefined}
                          className={`${BUTTON} ${TONE_ACCENT}`}
                        >
                          Save allowance
                        </button>
                        <span className={HELP}>
                          Currently enforcing <strong className="font-mono">{freeEvalLimit}</strong>{' '}
                          a day
                        </span>
                      </div>
                    </form>
                  </section>
                )}
              </div>

              {/* Sign-up limits (schema §33). Hides itself on a database that pre-dates §33. */}
              <SignupLimitsSection isOpen={isOpen} refreshKey={refreshKey} showToast={showToast} />
              <StaffRegistrationQueue
                schools={schools}
                refreshKey={refreshKey}
                onSchoolApproved={() => {
                  void fetchSchools().then(setSchools, () => setSchools(null));
                }}
              />

              {/* Schools — shared quota pools. Hidden when the database
                  pre-dates the schools migration (schema §12). */}
              {schools !== null && (
                <section>
                  <h3 className={`${heading} mb-3`}>
                    <School className="w-3.5 h-3.5" /> Schools · shared daily pools
                    {schools.length > 0 && (
                      <span className={COUNT_CHIP}>{count(schools.length)}</span>
                    )}
                  </h3>
                  <p className={`${HELP} mb-3`}>
                    Place students and teachers in a school to give them one shared daily AI budget.
                    Every member&apos;s calls draw from the pool as well as their personal limit,
                    and whichever runs out first stops the call. Leave the pool blank to use a
                    school as a grouping only.
                  </p>

                  {schools.length > 0 && (
                    <div className={`${TABLE_BOX} mb-4`}>
                      <table className={STACK_TABLE}>
                        <thead className={STACK_HEAD}>
                          <tr>
                            <th className="px-4 py-2.5">School</th>
                            <th className="px-4 py-2.5 text-right">Members</th>
                            <th className="px-4 py-2.5">Seat licence</th>
                            <th className="px-4 py-2.5 w-1/4">Pool today</th>
                            <th className="px-4 py-2.5 text-right">Pooled limit</th>
                          </tr>
                        </thead>
                        <tbody className={STACK_BODY}>
                          {schools.map((s) => (
                            <tr
                              key={s.id}
                              className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 p-3 md:table-row ${ROW_HOVER}`}
                            >
                              <td className={`${STACK_CELL} col-span-2 font-medium ${INK}`}>
                                {s.name}
                              </td>
                              <td className={`${STACK_CELL} ${DIGITS} md:text-right self-start`}>
                                {count(s.members)}
                                <span className={`md:hidden font-sans ${HELP}`}>
                                  {s.members === 1 ? ' member' : ' members'}
                                </span>
                              </td>
                              <td className={STACK_CELL}>
                                <LicenceCell school={s} />
                              </td>
                              <td className={STACK_CELL}>
                                {s.daily_ai_limit !== null ? (
                                  <UsageMeter used={s.used_today} limit={s.daily_ai_limit} />
                                ) : (
                                  <span className={`${HELP} italic`}>no pooled cap</span>
                                )}
                              </td>
                              <td className={STACK_CELL}>
                                <LimitEditor
                                  value={poolText(s)}
                                  onChange={(value) =>
                                    setSchoolLimitDrafts((prev) => ({ ...prev, [s.name]: value }))
                                  }
                                  onSet={() => handleSchoolLimit(s, false)}
                                  onClear={
                                    s.daily_ai_limit === null
                                      ? undefined
                                      : () => handleSchoolLimit(s, true)
                                  }
                                  busy={isBusy}
                                  labels={{
                                    field: `Pooled daily limit for ${s.name}`,
                                    set: `Set pooled limit for ${s.name}`,
                                    clear: `Clear pooled limit for ${s.name}`,
                                  }}
                                  titles={{
                                    set: 'Set the shared daily pool for this school',
                                    clear:
                                      'Remove the pooled cap — members are only individually limited',
                                  }}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
                    {/* Create a school */}
                    <form onSubmit={onSubmit(handleCreateSchool)} className="min-w-0">
                      <p className={`t-label ${QUIET} mb-1.5`}>New school</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          placeholder="name, e.g. Northmead High"
                          aria-label="New school name"
                          autoComplete="off"
                          value={newSchoolName}
                          onChange={(e) => setNewSchoolName(e.target.value)}
                          className={`${FIELD} flex-1 basis-48 min-w-0`}
                        />
                        <input
                          type="number"
                          min={0}
                          inputMode="numeric"
                          placeholder="pool (optional)"
                          aria-label="New school pooled daily limit"
                          value={newSchoolLimit}
                          onChange={(e) => setNewSchoolLimit(e.target.value)}
                          className={`${FIELD} w-40 sm:w-36`}
                        />
                        <button type="submit" {...busyProps} className={`${BUTTON} ${TONE_ACCENT}`}>
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Create school
                        </button>
                      </div>
                    </form>

                    {/* Place a user in a school */}
                    <form onSubmit={onSubmit(() => handleAssignMember(false))} className="min-w-0">
                      <p className={`t-label ${QUIET} mb-1.5`}>Place a user in a school</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          placeholder="username"
                          aria-label="Username to place in a school"
                          autoComplete="off"
                          value={memberUser}
                          onChange={(e) => setMemberUser(e.target.value)}
                          className={`${FIELD} flex-1 basis-32 min-w-0`}
                        />
                        <select
                          aria-label="School to place the user in"
                          value={memberSchool}
                          onChange={(e) => setMemberSchool(e.target.value)}
                          className={`${FIELD_SELECT} flex-1 basis-40`}
                        >
                          <option value="">choose school…</option>
                          {schools.map((s) => (
                            <option key={s.id} value={s.name}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        <button type="submit" {...busyProps} className={`${BUTTON} ${TONE_SET}`}>
                          Place
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAssignMember(true)}
                          {...busyProps}
                          title="Remove this user from whichever school they are in"
                          className={`${BUTTON} ${TONE_QUIET}`}
                        >
                          Remove
                        </button>
                      </div>
                    </form>
                  </div>
                </section>
              )}

              {/* Classes — the write half of schema §19, which the database has
                  had all along and no client has ever called.

                  Without it `visible_student_ids` resolves to nothing for a
                  teacher, so Class Insights, the cohort heatmap and the Student
                  Progress roster are permanently empty however much work
                  students do. Creating a class is admin-only (owning one is what
                  grants sight of student work), which is why it lives here
                  rather than in the teacher's own panel. */}
              {classes !== null && (
                <section>
                  <h3 className={`${heading} mb-3`}>
                    <GraduationCap className="w-3.5 h-3.5" /> Classes
                    {classes.length > 0 && (
                      <span className={COUNT_CHIP}>{count(classes.length)}</span>
                    )}
                  </h3>

                  <p className={`${HELP} mb-3`}>
                    A teacher sees a student&apos;s work because they are enrolled in a class that
                    teacher owns. Until a class exists and has students in it, every class analytic
                    is empty.
                  </p>

                  {classes.length > 0 && (
                    <div className={`${TABLE_BOX} mb-4`}>
                      <table className="w-full text-left text-sm">
                        <thead className={TABLE_HEAD}>
                          <tr>
                            <th className={CELL}>Class</th>
                            <th className={`${CELL} hidden sm:table-cell`}>School</th>
                            <th className={`${CELL} text-right`}>Year</th>
                            <th className={`${CELL} text-right`}>Students</th>
                          </tr>
                        </thead>
                        <tbody className={TABLE_ROWS}>
                          {classes.map((c) => (
                            <tr key={c.id} className={ROW_HOVER}>
                              <td className={`${CELL} font-medium ${INK}`}>
                                {c.name}
                                <span className={`block sm:hidden font-normal ${HELP}`}>
                                  {c.school}
                                </span>
                              </td>
                              <td className={`${CELL} hidden sm:table-cell ${INK_SOFT}`}>
                                {c.school}
                              </td>
                              <td className={`${CELL} ${NUMBER}`}>{c.year ?? '—'}</td>
                              <td className={`${CELL} ${NUMBER}`}>{count(c.students)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Create a class */}
                  <form onSubmit={onSubmit(handleCreateClass)}>
                    <p className={`t-label ${QUIET} mb-1.5`}>New class</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="School for the new class"
                        value={newClassSchool}
                        onChange={(e) => setNewClassSchool(e.target.value)}
                        className={`${FIELD_SELECT} flex-1 basis-full sm:basis-56`}
                      >
                        <option value="">choose school…</option>
                        {(schools ?? []).map((s) => (
                          <option key={s.id} value={s.name}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="name, e.g. 12BIO1"
                        aria-label="New class name"
                        autoComplete="off"
                        value={newClassName}
                        onChange={(e) => setNewClassName(e.target.value)}
                        className={`${FIELD} flex-1 basis-32 min-w-0`}
                      />
                      <input
                        type="text"
                        placeholder="owning teacher"
                        aria-label="Username of the teacher who owns the class"
                        autoComplete="off"
                        value={newClassOwner}
                        onChange={(e) => setNewClassOwner(e.target.value)}
                        className={`${FIELD} flex-1 basis-32 min-w-0`}
                      />
                      <input
                        type="number"
                        min={7}
                        max={12}
                        inputMode="numeric"
                        placeholder="year"
                        aria-label="Year group for the new class"
                        value={newClassYear}
                        onChange={(e) => setNewClassYear(e.target.value)}
                        className={`${FIELD} w-20 ${FIGURES}`}
                      />
                      <button type="submit" {...busyProps} className={`${BUTTON} ${TONE_ACCENT}`}>
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Create class
                      </button>
                    </div>
                  </form>

                  {/* Enrol someone. Add-only: the database has no removal
                      function, and a button cannot rely on one that does not
                      exist on every deployment. */}
                  {classes.length > 0 && (
                    <form onSubmit={onSubmit(handleEnrol)} className="mt-4">
                      <p className={`t-label ${QUIET} mb-1.5`}>Enrol someone in a class</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          placeholder="username"
                          aria-label="Username to enrol in a class"
                          autoComplete="off"
                          value={enrolUser}
                          onChange={(e) => setEnrolUser(e.target.value)}
                          className={`${FIELD} flex-1 basis-full sm:basis-40 min-w-0`}
                        />
                        <select
                          aria-label="Class to enrol them in"
                          value={enrolClassId}
                          onChange={(e) => setEnrolClassId(e.target.value)}
                          className={`${FIELD_SELECT} flex-1 basis-full sm:basis-64`}
                        >
                          <option value="">choose class…</option>
                          {classes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} · {c.school}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Role to enrol them with"
                          value={enrolRole}
                          onChange={(e) => setEnrolRole(e.target.value as 'student' | 'co_teacher')}
                          className={FIELD_SELECT}
                        >
                          <option value="student">as a student</option>
                          <option value="co_teacher">as a co-teacher</option>
                        </select>
                        <button type="submit" {...busyProps} className={`${BUTTON} ${TONE_SET}`}>
                          Enrol
                        </button>
                      </div>
                    </form>
                  )}
                </section>
              )}

              {/* Course demand — what people came looking for and did not find.
                  Creating a course is admin-only, so this is the other half of
                  that decision: the queue it produces, in the one place someone
                  who CAN create a course is already looking. Hidden on a
                  database that pre-dates §21. */}
              {demand !== null && (
                <section>
                  <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
                    <h3 className={heading}>
                      <Compass className="w-3.5 h-3.5" /> Course demand
                      {demand.length > 0 && (
                        <span className={COUNT_CHIP}>{count(demand.length)}</span>
                      )}
                    </h3>
                    <label
                      className={`t-label flex items-center gap-2 min-h-11 sm:min-h-0 ${QUIET} cursor-pointer`}
                    >
                      <input
                        type="checkbox"
                        checked={showClosedDemand}
                        onChange={(e) => {
                          setShowClosedDemand(e.target.checked);
                          void loadDemand(e.target.checked);
                        }}
                        className="w-4 h-4 accent-[rgb(var(--color-accent))]"
                      />
                      Show closed
                    </label>
                  </div>
                  <p className={`${HELP} mb-3`}>
                    Courses people searched for and could not find. Each row counts distinct people,
                    not clicks, so the order is genuine demand. Marking one <em>planned</em> tells
                    the next admin it is in hand; <em>available</em> closes it once the course is in
                    the tree.
                  </p>

                  {demand.length === 0 ? (
                    <p className={`${HELP} italic`}>Nothing requested yet.</p>
                  ) : (
                    <div className={TABLE_BOX}>
                      <table className={STACK_TABLE}>
                        <thead className={STACK_HEAD}>
                          <tr>
                            <th className="px-4 py-2.5">Course</th>
                            <th className="px-4 py-2.5 text-right">People</th>
                            <th className="px-4 py-2.5 text-right">Teachers</th>
                            <th className="px-4 py-2.5">Last asked</th>
                            <th className="px-4 py-2.5">Status</th>
                          </tr>
                        </thead>
                        <tbody className={STACK_BODY}>
                          {demand.map((row) => (
                            <tr
                              key={row.id}
                              className={`flex flex-wrap items-baseline gap-x-4 gap-y-2 p-3 md:table-row ${ROW_HOVER}`}
                            >
                              <td className={`${STACK_CELL} w-full md:w-auto`}>
                                <span className={`font-medium ${INK}`}>{row.name}</span>
                                {/* The most recent note is usually the useful
                                    part — "Year 11, starting Term 3" tells you
                                    more than the count does. */}
                                {row.notes[0]?.note && (
                                  <span className={`block mt-0.5 italic ${HELP}`}>
                                    “{row.notes[0].note}”
                                  </span>
                                )}
                              </td>
                              <td
                                className={`${STACK_CELL} text-right font-mono tabular-nums font-bold ${INK}`}
                              >
                                {count(row.requesters)}
                                <span className={`md:hidden font-sans font-normal ${HELP}`}>
                                  {row.requesters === 1 ? ' person' : ' people'}
                                </span>
                              </td>
                              <td className={`${STACK_CELL} ${NUMBER}`}>
                                {count(row.teachers)}
                                <span className={`md:hidden font-sans ${HELP}`}>
                                  {row.teachers === 1 ? ' teacher' : ' teachers'}
                                </span>
                              </td>
                              <td className={`${STACK_CELL} text-xs ${INK_SOFT} whitespace-nowrap`}>
                                <span className="md:hidden">Asked </span>
                                {row.lastRequested
                                  ? new Date(row.lastRequested).toLocaleDateString('en-AU', {
                                      day: 'numeric',
                                      month: 'short',
                                    })
                                  : '—'}
                              </td>
                              <td className={`${STACK_CELL} w-full md:w-auto`}>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {DEMAND_CHOICES.map(({ status, label }) => {
                                    const current = row.status === status;
                                    return (
                                      <button
                                        key={status}
                                        type="button"
                                        onClick={() => handleDemandStatus(row, status)}
                                        aria-pressed={current}
                                        aria-label={`Mark ${row.name} as ${status}`}
                                        {...busyProps}
                                        className={`t-label min-h-11 md:min-h-8 px-3 md:px-2.5 rounded-lg border transition-all ${INERT} ${
                                          current
                                            ? 'bg-indigo-500/20 text-indigo-400 light:text-indigo-700 border-indigo-500/40'
                                            : TONE_QUIET
                                        }`}
                                      >
                                        {label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default UsageDashboard;
