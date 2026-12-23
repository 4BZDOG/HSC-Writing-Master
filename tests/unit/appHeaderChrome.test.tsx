import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import type { User, UserRole } from '../../types';
import * as headerChrome from '../../utils/headerChrome';
import {
  HEADER_ACTION,
  HEADER_BAR,
  HEADER_INNER,
  HEADER_LOCKUP,
  HEADER_LOCKUP_STACK,
  HEADER_MENU_ITEM,
  HEADER_MENU_PANEL,
  HEADER_PLAN,
  HEADER_PROFILE,
  HEADER_STORAGE_ALERT,
  HEADER_SUBLABEL,
  HEADER_TELEMETRY,
  HEADER_WORDMARK,
} from '../../utils/headerChrome';

/**
 * The header is about to be redesigned in `utils/headerChrome.ts`, one constant
 * at a time. That only works if the constants are the thing the header actually
 * wears — a class string left behind in the JSX would silently stop tracking
 * the redesign, and nothing else in the suite looks at this component.
 *
 * The two things that must not move while it happens are pinned here as well:
 * the theme toggle's accessible name, which `tests/e2e/light-theme.spec.ts`
 * finds the button by, and the role gate in front of the admin tools.
 */

vi.mock('../../services/geminiService', () => ({}));
vi.mock('../../services/authService', () => ({ authService: { updateUser: vi.fn() } }));

/**
 * A mutable flag rather than a constant: the moderation tools are gated on a
 * REMOTE curriculum as well as the role, and both sides of that need exercising
 * — a teacher on a local curriculum has nothing to moderate and should not be
 * offered the control at all.
 */
const { remote } = vi.hoisted(() => ({ remote: { value: true } }));
vi.mock('../../services/curriculumService', () => ({ isCurriculumRemote: () => remote.value }));

import AppHeader from '../../components/AppHeader';
import { StorageStatus } from '../../utils/storageUtils';

beforeEach(() => {
  remote.value = true;
});
afterEach(cleanup);

const makeUser = (role: UserRole, theme: 'dark' | 'light' = 'dark'): User => ({
  username: 'alex@example.com',
  role,
  displayName: 'Alex',
  preferences: {
    defaultFocusMode: false,
    autoSave: true,
    highContrast: false,
    showTips: true,
    theme,
  },
  stats: {
    xp: 0,
    level: 1,
    questionsAnswered: 0,
    totalWordsWritten: 0,
    averageBand: 0,
    lastActive: Date.now(),
    streakDays: 0,
  },
});

const renderHeader = (
  role: UserRole,
  theme: 'dark' | 'light' = 'dark',
  overrides: Partial<React.ComponentProps<typeof AppHeader>> = {}
) =>
  render(
    <AppHeader
      user={makeUser(role, theme)}
      onUpdateUser={vi.fn()}
      storageStatus={'IndexedDB' as StorageStatus}
      openModal={vi.fn()}
      onOpenAudit={vi.fn()}
      onOpenReviewQueue={vi.fn()}
      onOpenClassInsights={vi.fn()}
      onOpenStudentProgress={vi.fn()}
      onOpenTeacherHub={vi.fn()}
      onOpenUsageDashboard={vi.fn()}
      onOpenRuntimeKeys={vi.fn()}
      {...overrides}
    />
  );

/** Opens the overflow popover and hands back its trigger. */
const openTools = (): HTMLElement => {
  const trigger = screen.getByRole('button', { name: /(admin|teaching) tools/i });
  fireEvent.click(trigger);
  return trigger;
};

/** The nine admin/moderator tools, by the labels the e2e specs select on. */
const ADMIN_TOOLS = [
  'Data vault (import, export, reorder)',
  'Content Audit Studio',
  'Review Queue (approve/reject contributions)',
  'Class Insights (where the cohort is struggling)',
  'Student Progress (one student across verb groups)',
  'Internal Database Health',
  'AI Usage Dashboard (monitor & adjust quotas)',
  'Runtime AI Keys (paste a key to test models)',
  'Billing Overview (subscriptions, renewals, webhook)',
];

describe('the header wears the shared vocabulary', () => {
  it('dresses the bar and its content row from headerChrome', () => {
    const { container } = renderHeader('user');
    const bar = container.querySelector('header') as HTMLElement;

    expect(bar.className).toContain(HEADER_BAR);
    expect(bar.innerHTML).toContain(HEADER_INNER);
  });

  it('dresses the wordmark, its lockup and its sub-label from headerChrome', () => {
    renderHeader('user');

    const wordmark = screen.getByRole('heading', { name: 'Band 6' });
    expect(wordmark.className).toContain(HEADER_WORDMARK);
    expect(screen.getByText('HSC Writing Coach').className).toContain(HEADER_SUBLABEL);
    expect(wordmark.parentElement?.className).toContain(HEADER_LOCKUP_STACK);
    expect(wordmark.parentElement?.parentElement?.className).toContain(HEADER_LOCKUP);
  });

  it('dresses the rail controls that stay whatever the role', () => {
    renderHeader('user');

    expect(
      screen.getByLabelText('Quick start guide, plans and the fine print').className
    ).toContain(HEADER_ACTION);
    expect(screen.getByLabelText('Switch to light theme').className).toContain(HEADER_ACTION);
    expect(screen.getByLabelText('Open your profile').className).toContain(HEADER_PROFILE);
  });

  it('dresses the tools trigger and every item in the popover it opens', () => {
    renderHeader('admin');

    expect(openTools().className).toContain(HEADER_ACTION);
    expect(screen.getByRole('dialog').className).toContain(HEADER_MENU_PANEL);
    for (const label of ADMIN_TOOLS) {
      expect(screen.getByLabelText(label).className).toContain(HEADER_MENU_ITEM);
    }
  });
});

/**
 * The bar stopped being a gradient wall and became a token surface, which is
 * the moment every white-alpha value in it changed meaning. DesignSpec §2 asks
 * "what is it painted on?", and the only honest answer for anything on the rail
 * is now "a theme colour" — so it needs a light value and a `dark:` partner.
 */
describe('the bar carries both themes', () => {
  it('is paper in light and glass in dark', () => {
    // A translucent light bar let the ribbon's type ghost through the wordmark
    // when the page scrolled, so the light rail is the opaque paper rung. The
    // dark rail keeps its translucent glass and its blur.
    const tokens = HEADER_BAR.split(/\s+/);
    expect(tokens).toContain('bg-surface');
    expect(tokens).not.toContain('bg-white/80');
    expect(tokens).not.toContain('backdrop-blur-2xl');
    expect(tokens).toContain('dark:bg-[rgb(var(--color-bg-surface))]/70');
    expect(tokens).toContain('dark:backdrop-blur-2xl');
  });

  it('keeps the rail controls at the 44px phone touch target', () => {
    // 40px from `sm` up, where a pointer is the input. The bar is 64px, so the
    // larger square does not change the header's height at any width.
    expect(HEADER_ACTION).toContain('w-11 h-11');
    expect(HEADER_ACTION).toContain('sm:w-10 sm:h-10');
    expect(HEADER_BAR).toContain('h-16');
  });

  it('no longer hangs a full-bleed gradient across the whole bar', () => {
    const { container } = renderHeader('user');
    const wall = container.querySelector('header > .absolute.inset-0.bg-gradient-to-r');

    expect(wall).toBeNull();
  });

  it('renders the mesh beneath the content row', () => {
    const { container } = renderHeader('user');
    const bar = container.querySelector('header') as HTMLElement;

    expect(bar.querySelector('[class*="mix-blend-overlay"]')).toBeTruthy();
    // It sits below HEADER_INNER's z-10, or the blend washes over the text.
    expect(HEADER_INNER).toContain('relative z-10');
  });

  it('gives every rail colour a light value and a dark partner', () => {
    // Every constant is on the theme surface now. The old ink tile was the one
    // exception, and it has gone, so nothing is exempt from the sweep.

    /** `hover:bg-slate-100` → `bg`; `text-lg` and `border-b` → null. */
    const colourProperty = (token: string): string | null => {
      const utility = token.split(':').pop() as string;
      const match = utility.match(/^(text|bg|border|from|via|to|shadow|ring|divide)-(.+)$/);
      if (!match) return null;
      const [, property, value] = match;
      // Theme-neutral keywords need no partner; sizes and gradient directions
      // are not colours at all.
      if (/^(transparent|current|inherit|none)$/.test(value)) return null;
      const isColour =
        /^(white|black)(\/[\d.]+)?$/.test(value) ||
        /^[a-z]+-\d{2,3}(\/[\d.]+)?$/.test(value) ||
        value.startsWith('[rgb(');
      return isColour ? property : null;
    };

    for (const [name, value] of Object.entries(headerChrome)) {
      if (typeof value !== 'string') continue;

      const tokens = value.split(/\s+/).filter(Boolean);
      const themed = new Set(
        tokens
          .filter((t) => t.startsWith('dark:'))
          .map(colourProperty)
          .filter(Boolean)
      );

      for (const token of tokens) {
        if (token.startsWith('dark:')) continue;
        const property = colourProperty(token);
        if (!property) continue;
        expect(
          themed.has(property),
          `${name} sets \`${token}\` on a theme surface with no dark: partner`
        ).toBe(true);
      }
    }
  });

  it('stopped changing the sub-label’s tracking at a breakpoint', () => {
    // The fault this pins is a tracking that JUMPED at `sm` — it was the only
    // responsive tracking in the codebase, and it made the label resize itself
    // mid-breakpoint. The `tracking-[0.2em]` it used to assert was incidental
    // to that: the sub-label is a label, so it now carries `.t-label` and takes
    // its letter-spacing from there (normal, per DesignSpec §4). No tracking
    // utility at all satisfies the original intent more completely than a
    // single one did.
    expect(HEADER_SUBLABEL).toContain('t-label');
    expect(HEADER_SUBLABEL).not.toMatch(/(^|\s|:)tracking-/);
  });
});

/**
 * The brand block was a dark tile holding the scale at 32px, and six bars that
 * size read as a signal meter. It is now the sign-in lockup at rail size: the
 * scale over the wordmark, in one stack, with the sub-label beside the stack. The
 * scale is decoration here, because the heading beside it already names the app,
 * so it is hidden from assistive technology. The band hairline along the bar's
 * edge repeated the same device, so the scale appears once.
 */
describe('the brand block is a lockup, not a tile', () => {
  it('sets the scale over the name in one stack, with the sub-label beside the stack', () => {
    renderHeader('user');

    const heading = screen.getByRole('heading', { name: 'Band 6' });
    const stack = heading.parentElement as HTMLElement;
    const lockup = stack.parentElement as HTMLElement;
    const sublabel = screen.getByText('HSC Writing Coach');

    expect(stack.className).toContain(HEADER_LOCKUP_STACK);
    expect(lockup.className).toContain(HEADER_LOCKUP);
    expect(sublabel.parentElement).toBe(lockup);
    expect(sublabel.previousElementSibling).toBe(stack);
  });

  it('holds the six rungs above the heading, in reading order', () => {
    renderHeader('user');

    const heading = screen.getByRole('heading', { name: 'Band 6' });
    const scale = heading.previousElementSibling as HTMLElement;

    expect(scale.querySelectorAll('[data-band]').length).toBe(6);
    expect(scale.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The caret is ink on paper in light, as it is on sign-in, not the tile's white.
    const caret = scale.querySelector('svg') as SVGElement;
    expect(caret.getAttribute('class')).toContain('light:text-slate-900');
  });

  it('hides the scale from assistive technology, since the heading names the app', () => {
    const { container } = renderHeader('user');
    const header = container.querySelector('header') as HTMLElement;
    const scale = screen.getByRole('heading', { name: 'Band 6' })
      .previousElementSibling as HTMLElement;

    // `hidden: true` looks inside aria-hidden subtrees too, so a role left on
    // the scale would still be found here.
    expect(within(header).queryByRole('img', { name: /band scale/i, hidden: true })).toBeNull();
    expect(scale.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws no tile behind the scale', () => {
    const { container } = renderHeader('user');
    const header = container.querySelector('header') as HTMLElement;
    const scale = screen.getByRole('heading', { name: 'Band 6' })
      .previousElementSibling as HTMLElement;

    // Walk from the scale up to the bar: no box on the way may carry the old ink ground.
    for (let el: HTMLElement | null = scale; el && el !== header; el = el.parentElement) {
      expect(el.className).not.toContain('bg-slate-900');
    }
  });

  it('draws no hairline along the bottom edge', () => {
    const { container } = renderHeader('user');
    const header = container.querySelector('header') as HTMLElement;

    expect(header.querySelector('.band-scale-fade')).toBeNull();
  });
});

/**
 * The header is `sticky top-0`, so any change to its height reflows the whole
 * page beneath it — and it used to change height with the viewport AND with the
 * signed-in role, because the admin cluster dropped onto a second row below
 * `sm`. `utils/layoutConstants.ts` hard-codes a reserve for a header height the
 * header never guaranteed. One control now stands where eight did, so the row
 * has nothing left to wrap and the bar can state 64px flat.
 *
 * The mirror of how `cardHeaderHeightLock.test.tsx` pins the workspace cards.
 */
describe('the bar is one height at every width and every role', () => {
  it('states a height rather than a minimum', () => {
    expect(HEADER_BAR).toContain('h-16');
    expect(HEADER_BAR).not.toMatch(/\bmin-h-/);
  });

  it('never wraps its content row, and no longer pads it by breakpoint', () => {
    expect(HEADER_INNER).toContain('flex-nowrap');
    expect(HEADER_INNER).not.toMatch(/(^|\s)flex-wrap\b/);
    expect(HEADER_INNER).not.toMatch(/(^|\s)(sm|md|lg|xl):flex-(no)?wrap\b/);
    // Centring comes from `items-center` in a fixed-height box now.
    expect(HEADER_INNER).toContain('h-full');
    expect(HEADER_INNER).not.toMatch(/(^|\s)(sm:)?py-/);
  });

  // A row that cannot wrap hands the brand block whatever the controls leave,
  // and `whitespace-nowrap` alone would have let it paint straight through
  // them — measured at 360px, 36px of sub-label over the action cluster. So the
  // gloss steps aside on a phone and both lines clip rather than overflow.
  it('lets the brand block yield rather than paint over the controls', () => {
    expect(HEADER_SUBLABEL).toContain('hidden sm:block');
    for (const value of [HEADER_WORDMARK, HEADER_SUBLABEL]) {
      expect(value).toContain('truncate');
      expect(value).not.toContain('whitespace-nowrap');
    }
  });

  // At 320px an admin's rail left the wordmark about 30px, and `truncate`
  // painted "B…". Below 360px it is visually hidden, not removed: it is still
  // the page's <h1>.
  it('hides the wordmark visually below 360px rather than printing "B…"', () => {
    expect(HEADER_WORDMARK).toContain('max-[359px]:sr-only');
    expect(HEADER_WORDMARK).not.toMatch(/(^|\s)hidden(\s|$)/);
  });

  // A <button> does not inherit `text-align`; the user-agent sheet centres it.
  // The panel's `text-left` never reached the rows, so two-line tool names sat
  // centred under left-aligned group labels.
  it('left-aligns the tools on the button itself', () => {
    expect(HEADER_MENU_ITEM).toMatch(/(^|\s)text-left(\s|$)/);
  });

  // The constants are not the whole story: two clusters kept their `flex-wrap`
  // as literals in the JSX, and removing it from HEADER_INNER alone would have
  // left the header wrapping exactly as before.
  it('leaves no wrapping cluster behind in the markup', () => {
    for (const role of ['user', 'teacher', 'admin'] as const) {
      cleanup();
      const { container } = renderHeader(role, 'dark', {
        storageStatus: 'Error' as StorageStatus,
      });
      expect((container.querySelector('header') as HTMLElement).innerHTML).not.toContain(
        'flex-wrap'
      );
    }
  });
});

/**
 * `light-theme.spec.ts:45` finds this button by
 * `getByRole('button', { name: /switch to (light|dark) theme/i })`. The label is
 * the whole selector — there is no test id — so it has to survive the redesign
 * verbatim, and the button has to stay directly clickable on the rail.
 */
describe('the theme toggle keeps its accessible name', () => {
  it('offers dark to a user reading in light', () => {
    renderHeader('user', 'light');
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeTruthy();
  });

  it('offers light to a user reading in dark', () => {
    renderHeader('user', 'dark');
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeTruthy();
  });
});

/**
 * The rail used to carry a pill saying `API HEALTHY` and `IndexedDB Active`,
 * `hidden lg:flex`. API health is already stated twice over by
 * `ApiHealthIndicator` and `ApiStatusIndicator`, both mounted unconditionally
 * and both more informative, so the header's version is gone. Storage mode is
 * genuinely worth knowing and is now told without a breakpoint — in the profile
 * button's title and the popover's footer.
 *
 * The failure case is not treated as telemetry at all. If storage has broken,
 * the work a student is typing is going nowhere, so it gets a chip on the rail
 * at every width — the maintainer's decision, and the thing the old pill's
 * `hidden lg:` could never have done.
 */
describe('the rail states storage, and only storage', () => {
  it('says nothing about the API anywhere in the bar', () => {
    const { container } = renderHeader('admin');
    const bar = container.querySelector('header') as HTMLElement;

    expect(bar.textContent).not.toContain('API');
    expect(bar.innerHTML).not.toContain('API');
  });

  it('carries the storage mode on the profile button at every width', () => {
    renderHeader('user', 'dark', { storageStatus: 'Supabase' as StorageStatus });

    const profile = screen.getByLabelText('Open your profile');
    expect(profile.getAttribute('title')).toBe('Open your profile — storage: Supabase');
    // Nothing here is behind a breakpoint; that was the old pill's fault.
    expect(profile.className).not.toContain('hidden');
  });

  it('repeats it in the popover footer, in mono per §4', () => {
    renderHeader('admin', 'dark', { storageStatus: 'Supabase' as StorageStatus });
    openTools();

    const row = screen.getByText(/Storage · Supabase/);
    expect(row.className).toContain(HEADER_TELEMETRY);
    expect(HEADER_TELEMETRY).toContain('font-mono');
  });

  it('raises a chip on the rail when storage has failed', () => {
    renderHeader('user', 'dark', { storageStatus: 'Error' as StorageStatus });

    const chip = screen.getByRole('status');
    expect(chip.className).toBe(HEADER_STORAGE_ALERT);
    expect(chip.textContent).toContain('Storage error');
    expect(chip.getAttribute('title')).toBe(
      'Your work may not be saving — open your profile to check storage'
    );
  });

  // The whole point of the maintainer's decision: this one is never allowed to
  // be the thing that disappears when the screen gets small. The chip may get
  // *narrower* below `sm` — see the next test — but it may never stop existing,
  // so what is banned here is a display utility, not a breakpoint.
  it('shows that chip at every width, to every role', () => {
    expect(HEADER_STORAGE_ALERT).not.toMatch(/(^|\s)(sm|md|lg|xl):?(hidden|invisible)\b/);

    for (const role of ['user', 'teacher', 'admin'] as const) {
      cleanup();
      renderHeader(role, 'dark', { storageStatus: 'Error' as StorageStatus });
      expect(screen.getByRole('status')).toBeTruthy();
    }
  });

  // With its label the chip measures 147px, which a rail that can no longer
  // wrap has nowhere to put below `lg`. Narrowing it to the triangle is the
  // only way to keep both promises — visible at every width, and a header that
  // stays 64px and paints nothing over anything.
  it('drops the chip’s words below lg, never the chip or its announcement', () => {
    renderHeader('user', 'dark', { storageStatus: 'Error' as StorageStatus });

    const chip = screen.getByRole('status');
    expect(chip.getAttribute('aria-label')).toBe('Storage error — your work may not be saving');
    // The text is what hides, and it comes back at `lg`.
    const label = screen.getByText('Storage error');
    expect(label.className).toContain('hidden');
    expect(label.className).toContain('lg:inline');
    // The padding shrinks with it, so the pill still fits its icon.
    expect(HEADER_STORAGE_ALERT).toContain('px-2 lg:px-3');
  });

  it('costs nothing while storage is well', () => {
    for (const status of ['IndexedDB', 'LocalStorage', 'Supabase', 'Loading'] as const) {
      cleanup();
      renderHeader('admin', 'dark', { storageStatus: status as StorageStatus });
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByText('Storage error')).toBeNull();
    }
  });
});

describe('the admin tools stay behind the role gate', () => {
  it('offers a student no trigger at all', () => {
    renderHeader('user');

    expect(screen.queryByRole('button', { name: /(admin|teaching) tools/i })).toBeNull();
    for (const label of ADMIN_TOOLS) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
  });

  it('shows an admin all nine, under a trigger labelled for the role', () => {
    renderHeader('admin');

    expect(openTools().getAttribute('aria-label')).toBe('Admin tools');
    for (const label of ADMIN_TOOLS) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
  });

  it('shows a teacher the moderation three and none of the system-admin six', () => {
    renderHeader('teacher');

    expect(openTools().getAttribute('aria-label')).toBe('Teaching tools');
    for (const label of ADMIN_TOOLS.slice(2, 5)) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    for (const label of [...ADMIN_TOOLS.slice(0, 2), ...ADMIN_TOOLS.slice(5)]) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
  });

  // A local curriculum has no shared review queue, so the moderation three have
  // nothing to act on — and with nothing else a teacher may open, the trigger
  // would be a control that opens an empty box.
  it('offers a teacher no trigger when the curriculum is local', () => {
    remote.value = false;
    renderHeader('teacher');

    expect(screen.queryByRole('button', { name: /(admin|teaching) tools/i })).toBeNull();
  });

  // The eight labels are the e2e specs' only selectors — there are no test ids —
  // so the move off the rail had to carry them across byte for byte.
  it('keeps every tool label intact as both title and accessible name', () => {
    renderHeader('admin');
    openTools();

    for (const label of ADMIN_TOOLS) {
      expect(screen.getByLabelText(label).getAttribute('title')).toBe(label);
    }
  });
});

/**
 * DesignSpec §3, Keyboard Reach. This is a NON-modal popover: the page behind it
 * is live, so it must not claim otherwise with `aria-modal` and must not trap.
 * The half of `useFocusTrap` we still owe the keyboard user is the focus
 * restore, which the popover does by hand on close.
 */
describe('the tools popover follows the non-modal contract', () => {
  it('is a dialog that does not claim the page behind it is inert', () => {
    renderHeader('admin');
    openTools();
    const panel = screen.getByRole('dialog');

    expect(panel.getAttribute('aria-modal')).toBeNull();
    // A trap would have put focus inside the panel on open; nothing here moves
    // it off the trigger.
    expect(panel.contains(document.activeElement)).toBe(false);
  });

  it('leaves every item in the page tab order, and nothing tabbable behind it', () => {
    renderHeader('admin');
    openTools();
    const panel = screen.getByRole('dialog');

    // No sentinel, no `tabindex="-1"` wrapper, no `inert` — Tab walks out of the
    // last item and on into the document, which is what §3 asks for.
    expect(panel.getAttribute('tabindex')).toBeNull();
    expect(panel.querySelector('[tabindex="-1"]')).toBeNull();
    for (const label of ADMIN_TOOLS) {
      expect(screen.getByLabelText(label).getAttribute('tabindex')).toBeNull();
    }
  });

  it('closes on Escape and puts focus back on the trigger', () => {
    renderHeader('admin');
    const trigger = openTools();

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  // The whole point of the capture-phase listener: `useEscapeKey`'s stack sits on
  // the bubble phase, and one press must not close this popover AND whatever it
  // opened over.
  it('does not let the Escape reach a listener beneath it', () => {
    const beneath = vi.fn();
    window.addEventListener('keydown', beneath);
    renderHeader('admin');
    openTools();

    fireEvent.keyDown(window, { key: 'Escape' });
    window.removeEventListener('keydown', beneath);

    expect(beneath).not.toHaveBeenCalled();
  });

  it('closes on a press outside it, but not on one inside', () => {
    renderHeader('admin');
    openTools();

    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // Picking a tool dismisses the popover as well as opening the tool — a menu
  // left standing over the modal it just opened is a menu in the way.
  it('runs the chosen tool and dismisses itself', () => {
    const onOpenRuntimeKeys = vi.fn();
    renderHeader('admin', 'dark', { onOpenRuntimeKeys });
    const trigger = openTools();

    fireEvent.click(screen.getByLabelText('Runtime AI Keys (paste a key to test models)'));

    expect(onOpenRuntimeKeys).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  // It renders through a portal for the same reason PdfExportOptions does: a
  // panel positioned inside the bar is clipped by it and by the stacking context
  // the sticky rail creates.
  it('renders outside the header, above what would clip it', () => {
    const { container } = renderHeader('admin');
    openTools();
    const panel = screen.getByRole('dialog');

    expect(container.contains(panel)).toBe(false);
    expect(document.body.contains(panel)).toBe(true);
    expect(panel.className).toContain('fixed');
  });

  // Focus stays on the trigger when the popover opens (above). Tab from the
  // trigger has to land IN it, though: the portal sits at the end of the body, so
  // without this the next stop is the header's own Quick start, the focus-leaves
  // rule closes the popover there, and no tool can be reached from the keyboard.
  it('moves Tab from the trigger into the first item, and keeps the popover open', () => {
    renderHeader('admin');
    const trigger = openTools();

    fireEvent.keyDown(trigger, { key: 'Tab' });

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText(ADMIN_TOOLS[0]));
  });

  it('carries Tab past the last item onto the header’s next control', () => {
    // jsdom lays nothing out, so every element reports no client rects and the
    // "is it on screen" filter would find no tab stops at all. Report one for each.
    const rects = vi
      .spyOn(Element.prototype, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);
    try {
      renderHeader('admin');
      openTools();
      const items = screen.getByRole('dialog').querySelectorAll('button');
      const last = items[items.length - 1] as HTMLElement;
      last.focus();

      fireEvent.keyDown(last, { key: 'Tab' });

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(
        screen.getByLabelText('Quick start guide, plans and the fine print')
      );
    } finally {
      rects.mockRestore();
    }
  });

  it('returns Shift+Tab from the first item to the trigger, and closes', () => {
    renderHeader('admin');
    const trigger = openTools();
    const first = screen.getByLabelText(ADMIN_TOOLS[0]);
    first.focus();

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  // A landscape phone is 390 high. Measured there the panel was 551px tall and ran
  // off the bottom, so Billing and the storage line could not be reached. It now
  // stops at the viewport and scrolls.
  it('caps the popover to the viewport beneath the trigger, and lets it scroll', () => {
    const height = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 390 });
    try {
      renderHeader('admin');
      openTools();
      const panel = screen.getByRole('dialog');

      // jsdom reports a zero-height trigger, so the panel sits GAP (8px) below the
      // top, and EDGE (12px) is kept clear at the bottom.
      expect(panel.style.maxHeight).toBe(`${390 - 8 - 12}px`);
      expect(panel.className).toContain('overflow-y-auto');
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    }
  });

  // Five rail controls for a free student (plan, subjects, quick start, theme and
  // the profile) left the 56px scale 16px at 320px, and the crown painted over it.
  // Below 360px the squares step to 40px so the scale keeps its room.
  it('steps the rail down below 360px so the scale keeps its 56px', () => {
    expect(HEADER_ACTION).toContain('max-[359px]:w-10 max-[359px]:h-10');
    expect(HEADER_PROFILE).toContain('max-[359px]:pl-1');
    expect(HEADER_PLAN).toContain('max-[359px]:w-10');
  });
});
