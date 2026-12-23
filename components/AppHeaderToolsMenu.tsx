import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  BarChart3,
  CreditCard,
  Database,
  Gauge,
  GraduationCap,
  HardDrive,
  KeyRound,
  LineChart,
  LockKeyhole,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { isCurriculumRemote } from '../services/curriculumService';
import { canModerate, isSystemAdmin } from '../utils/permissions';
import {
  HEADER_ACTION,
  HEADER_ACTION_OPEN,
  HEADER_MENU_FOOTER,
  HEADER_MENU_GROUP_LABEL,
  HEADER_MENU_ITEM,
  HEADER_MENU_ITEM_HINT,
  HEADER_MENU_PANEL,
  HEADER_MENU_STATUS,
  HEADER_TELEMETRY,
} from '../utils/headerChrome';
import { StorageStatus } from '../utils/storageUtils';
import { ModalName } from '../hooks/useModalManager';
import { User } from '../types';

/**
 * The admin and moderator tools, behind one control.
 *
 * There were eight of them on the rail, identically dressed, in an order that
 * split the two storage tools four buttons apart — and an admin on a Supabase
 * deployment met all eight before reaching any content. They are the same eight
 * tools here, grouped by what they are for, one Tab stop instead of eight.
 *
 * The panel is NON-modal, and the mechanics are lifted from
 * `components/PdfExportOptions.tsx`, which DesignSpec §3 names as the exemplar:
 * `role="dialog"` with no `aria-modal`, no focus trap, a capture-phase Escape
 * listener, click-away on `mousedown`, and focus put back on the trigger by
 * hand because the trap that would normally do it is the thing we must not use.
 */

interface AppHeaderToolsMenuProps {
  user: User;
  storageStatus: StorageStatus;
  /**
   * A content-audit batch is running behind a closed studio.
   *
   * The studio can be left mid-run now, which is what makes this necessary:
   * without it a ten-minute run spending AI quota and writing to the library
   * is invisible the moment the studio closes, and the only sign it exists is
   * a transient notice the reader may not have been looking at.
   */
  auditRunning?: boolean;
  openModal: (name: ModalName) => void;
  onOpenAudit: () => void;
  onOpenReviewQueue: () => void;
  onOpenClassInsights: () => void;
  onOpenStudentProgress: () => void;
  onOpenTeacherHub: () => void;
  onOpenUsageDashboard: () => void;
  onOpenRuntimeKeys: () => void;
}

/** Mirrors `w-64` in `HEADER_MENU_PANEL`; the clamping needs it as a number. */
const PANEL_WIDTH = 256;
/** Clear space kept between the popover and the viewport's edges. */
const EDGE = 12;
/** The gap between the trigger and the popover beneath it. */
const GAP = 8;

/** Everything a Tab can land on, in the form `querySelectorAll` takes. */
const TAB_STOPS =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * The next tab stop after `from` in document order, ignoring anything inside
 * the popover. Used to carry focus on past the popover's last item, the way Tab
 * would have carried it past the trigger.
 */
const tabStopAfter = (
  from: HTMLElement | null,
  popover: HTMLElement | null
): HTMLElement | null => {
  if (!from) return null;
  const stops = Array.from(document.querySelectorAll<HTMLElement>(TAB_STOPS)).filter(
    (el) => !popover?.contains(el) && el.getClientRects().length > 0
  );
  const index = stops.indexOf(from);
  return index >= 0 ? (stops[index + 1] ?? null) : null;
};

/**
 * `Data vault (import, export, reorder)` → `['Data vault', 'import, export, reorder']`.
 *
 * The whole string is the `title` and the accessible name, byte for byte, because
 * that is what the e2e specs select on. Showing it whole would need a panel
 * twice this wide, so the parenthetical drops to a second line — the same shape
 * as `PdfExportOptions`' rows. Deriving the two halves rather than writing them
 * out keeps one copy of each label, which is the copy the tests pin.
 */
const splitLabel = (label: string): [string, string | null] => {
  const parts = label.match(/^(.+?) \((.+)\)$/);
  return parts ? [parts[1], parts[2]] : [label, null];
};

const ToolItem: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onSelect: () => void;
  /**
   * A word about the tool's current state, shown beside its name.
   *
   * Carried on `aria-describedby` rather than folded into the label: the label
   * is the tool's NAME, it is what a reader has learnt to look for, and the
   * e2e specs select on it. A description is the right ARIA slot for something
   * that is true right now and will not be true later.
   */
  status?: string;
}> = ({ icon: Icon, label, onSelect, status }) => {
  const [name, hint] = splitLabel(label);
  const statusId = useId();
  return (
    <button
      type="button"
      onClick={onSelect}
      className={HEADER_MENU_ITEM}
      title={status ? `${label} — ${status}` : label}
      aria-label={label}
      aria-describedby={status ? statusId : undefined}
    >
      <Icon className="w-4 h-4 shrink-0" />
      <span className="min-w-0">
        {name}
        {hint && <span className={HEADER_MENU_ITEM_HINT}>{hint}</span>}
      </span>
      {status && (
        <span id={statusId} className={HEADER_MENU_STATUS}>
          <span
            className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse"
            aria-hidden="true"
          />
          {status}
        </span>
      )}
    </button>
  );
};

const ToolGroup: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <div id={id} className={HEADER_MENU_GROUP_LABEL}>
        {label}
      </div>
      {children}
    </div>
  );
};

const AppHeaderToolsMenu: React.FC<AppHeaderToolsMenuProps> = ({
  user,
  storageStatus,
  auditRunning = false,
  openModal,
  onOpenAudit,
  onOpenReviewQueue,
  onOpenClassInsights,
  onOpenStudentProgress,
  onOpenTeacherHub,
  onOpenUsageDashboard,
  onOpenRuntimeKeys,
}) => {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ left: number; top: number; maxHeight: number } | null>(
    null
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  /**
   * Closing puts focus back where it came from by hand.
   *
   * `useFocusTrap` would do it, and every modal in the app leans on it for
   * exactly this — but §3 forbids a trap on a non-modal popover, because the
   * page behind this one is live and Tab is meant to walk out of it. The
   * restore is the half of the hook we still owe the keyboard user.
   */
  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  const place = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Right-aligned to the trigger, which sits near the right edge of the rail,
    // then clamped so it cannot hang off either side of a narrow viewport.
    const left = Math.max(
      EDGE,
      Math.min(rect.right - PANEL_WIDTH, window.innerWidth - PANEL_WIDTH - EDGE)
    );
    // Always beneath the trigger. The rail is pinned to the top of the viewport,
    // so there is no room above it to flip into. What a short viewport takes away
    // is height, and the panel gives that back by scrolling. Without the cap it
    // ran off the bottom edge on a landscape phone (844 × 390 measured 551px
    // tall), and the last groups, Billing and the storage line, could not be
    // reached at all.
    const top = rect.bottom + GAP;
    setAnchor({ left, top, maxHeight: Math.max(window.innerHeight - top - EDGE, 0) });
  }, []);

  // Passive, not layout: refs are attached child-first, so a layout effect here
  // would run before the trigger has one and measure nothing.
  useEffect(() => {
    if (!open) {
      setAnchor(null);
      return;
    }
    place();
  }, [open, place]);

  // The header is sticky, so the trigger does not move on scroll — but the page
  // under a fixed panel does, and a resize moves the trigger for real.
  useEffect(() => {
    if (!open) return;
    const update = () => place();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [open, place]);

  /**
   * Escape closes THIS panel and nothing else.
   *
   * Every dismissible surface in the app listens for Escape on `window` through
   * `useEscapeKey`, which arbitrates by stack. Adding another bubble-phase
   * listener beside that stack means one press fires both, and the popover takes
   * whatever is beneath it down with it. A capture-phase listener runs on the
   * way DOWN, before any of them, so stopping propagation there leaves the stack
   * untouched: a press it never sees is a press it cannot act on. This is the
   * arbitration `PdfExportOptions` settled on, and the reason the popover
   * deliberately does not register with `useEscapeKey` at all.
   */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  // Keyboard click-away. The panel is non-modal, so Tab is allowed to leave it,
  // and a menu left open behind a focus that has moved on is a stale surface.
  // Focus arriving anywhere outside the panel and its trigger closes it, with no
  // focus restore: focus is already where the user sent it.
  useEffect(() => {
    if (!open) return;
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [open]);

  // Click-away on `mousedown` rather than `click`, so the panel is gone before
  // the click lands on whatever was underneath it. The trigger is excluded: it
  // toggles the panel itself, and closing here first would make it a button that
  // never opens anything.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      // No focus restore here — the press has already moved the user somewhere
      // else, and yanking focus back to the header would be a surprise.
      setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  /**
   * Tab from the trigger goes INTO the open popover.
   *
   * The popover is portalled to the end of `<body>`, so the next tab stop after
   * the trigger is the header's own next control, and the focus-leaves rule above
   * closed the popover there. Measured in the running app: Enter on the trigger,
   * then Tab, closed the menu and landed on Quick start, so none of the tools
   * could be reached from the keyboard. Focus stays on the trigger when the
   * popover opens, which is the non-modal contract the tests pin; only the Tab
   * that leaves the trigger moves it, into the first item.
   */
  const onTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!open || e.key !== 'Tab' || e.shiftKey) return;
    const first = panelRef.current?.querySelector<HTMLButtonElement>('button');
    if (!first) return;
    e.preventDefault();
    first.focus();
  };

  /**
   * The popover's own ends hand focus back to the header.
   *
   * Tab off the last item lands on the header's next control, as it would have
   * off the trigger. Shift+Tab off the first returns to the trigger. Either way
   * the popover closes, so it never stands open over a focus that has moved on.
   */
  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const items = panelRef.current?.querySelectorAll<HTMLButtonElement>('button');
    if (!items || items.length === 0) return;
    const active = document.activeElement;
    if (!e.shiftKey && active === items[items.length - 1]) {
      e.preventDefault();
      const next = tabStopAfter(triggerRef.current, panelRef.current);
      close();
      next?.focus();
    } else if (e.shiftKey && active === items[0]) {
      e.preventDefault();
      close();
    }
  };

  const runTool = (action: () => void) => {
    close();
    action();
  };

  // A moderator on a local curriculum has no review queue to moderate, so the
  // trigger would open on nothing. Hooks first, then the gate.
  const hasTools = isSystemAdmin(user.role) || (canModerate(user.role) && isCurriculumRemote());
  if (!hasTools) return null;

  // Labelled for what the role can actually do with it. `Teaching tools` reads
  // as an insult to nobody; `Admin tools` on a teacher's screen would be a lie.
  const baseTriggerLabel = isSystemAdmin(user.role) ? 'Admin tools' : 'Teaching tools';
  // The menu is shut most of the time, so the mark that says a batch is still
  // running has to live on the control that opens it. The name comes first so
  // everything selecting on `/admin tools/i` — the specs included — still
  // matches, and the state reads as a suffix rather than a rename.
  const triggerLabel = auditRunning
    ? `${baseTriggerLabel} — a content audit batch is running`
    : baseTriggerLabel;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={triggerLabel}
        aria-label={triggerLabel}
        className={`relative ${open ? `${HEADER_ACTION} ${HEADER_ACTION_OPEN}` : HEADER_ACTION}`}
      >
        <SlidersHorizontal className="w-5 h-5" />
        {auditRunning && (
          <span
            aria-hidden="true"
            className="absolute top-1 right-1 w-2 h-2 rounded-full bg-indigo-400 ring-2 ring-[rgb(var(--color-bg-base))] light:ring-white animate-pulse"
          />
        )}
      </button>

      {open &&
        anchor &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            /* No `aria-modal`, and no focus trap to go with it. DesignSpec §3:
               the page behind a non-modal popover is live, and Tab is expected
               to move on out of it. */
            aria-label={triggerLabel}
            style={{ left: anchor.left, top: anchor.top, maxHeight: anchor.maxHeight }}
            onKeyDown={onPanelKeyDown}
            className={HEADER_MENU_PANEL}
          >
            {isSystemAdmin(user.role) && (
              <ToolGroup label="Library">
                <ToolItem
                  icon={Database}
                  label="Data vault (import, export, reorder)"
                  onSelect={() => runTool(() => openModal('dataManager'))}
                />
                <ToolItem
                  icon={Activity}
                  label="Content Audit Studio"
                  status={auditRunning ? 'Running' : undefined}
                  onSelect={() => runTool(onOpenAudit)}
                />
                <ToolItem
                  icon={HardDrive}
                  label="Internal Database Health"
                  onSelect={() => runTool(() => openModal('databaseDashboard'))}
                />
              </ToolGroup>
            )}
            {canModerate(user.role) && (
              <ToolGroup label="Teaching">
                <ToolItem
                  icon={GraduationCap}
                  label="Teacher hub (coverage, weaknesses, who needs help)"
                  onSelect={() => runTool(onOpenTeacherHub)}
                />
              </ToolGroup>
            )}
            {canModerate(user.role) && isCurriculumRemote() && (
              <ToolGroup label="Moderation">
                <ToolItem
                  icon={ShieldCheck}
                  label="Review Queue (approve/reject contributions)"
                  onSelect={() => runTool(onOpenReviewQueue)}
                />
                <ToolItem
                  icon={BarChart3}
                  label="Class Insights (where the cohort is struggling)"
                  onSelect={() => runTool(onOpenClassInsights)}
                />
                <ToolItem
                  icon={LineChart}
                  label="Student Progress (one student across verb groups)"
                  onSelect={() => runTool(onOpenStudentProgress)}
                />
              </ToolGroup>
            )}
            {isSystemAdmin(user.role) && (
              <ToolGroup label="AI">
                <ToolItem
                  icon={Gauge}
                  label="AI Usage Dashboard (monitor & adjust quotas)"
                  onSelect={() => runTool(onOpenUsageDashboard)}
                />
                <ToolItem
                  icon={KeyRound}
                  label="Runtime AI Keys (paste a key to test models)"
                  onSelect={() => runTool(onOpenRuntimeKeys)}
                />
              </ToolGroup>
            )}
            {isSystemAdmin(user.role) && (
              <ToolGroup label="Billing">
                <ToolItem
                  icon={CreditCard}
                  label="Billing Overview (subscriptions, renewals, webhook)"
                  onSelect={() => runTool(() => openModal('billingOverview'))}
                />
                <ToolItem
                  icon={LockKeyhole}
                  label="Course unlocks (catalogue, grants, refunds)"
                  onSelect={() => runTool(() => openModal('courseUnlocksPanel'))}
                />
              </ToolGroup>
            )}
            {/* Where the work is going. It used to be shouted from a pill on the
                rail that vanished below `lg` — loudest exactly when there was
                least room to be sure of anything. Down here it is available to
                whoever is likely to care, and the failure case does not rely on
                it: that gets its own chip on the rail. */}
            <div className={HEADER_MENU_FOOTER}>
              <span className={HEADER_TELEMETRY}>Storage · {storageStatus}</span>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export default AppHeaderToolsMenu;
