import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import UsageDashboard from '../../components/admin/UsageDashboard';
import * as quotaService from '../../services/quotaService';
import type { UsageReportRow } from '../../services/quotaService';

/**
 * The AI Usage Dashboard is the admin surface for MONITORING spend (headline
 * tiles, a 7-day trend, per-user usage today) and ADJUSTING budgets (inline
 * per-user overrides + group limits) — all through the admin-gated RPCs.
 */

vi.mock('../../services/curriculumService', async (importOriginal) => {
  const actual = await importOriginal<object>();
  return { ...actual, isCurriculumRemote: () => true };
});

/** UTC day string, same bucket as the server counter. */
const utcDay = (offsetDays = 0): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - offsetDays);
  return d.toISOString().slice(0, 10);
};

const reportFixture: UsageReportRow[] = [
  { username: 'jsmith', role: 'teacher', day: utcDay(0), calls: 35, limit: 400, override: null },
  { username: 'akhan', role: 'student', day: utcDay(0), calls: 58, limit: 60, override: null },
  { username: 'dforbes', role: 'admin', day: utcDay(0), calls: 12, limit: 1000, override: 1000 },
  { username: 'jsmith', role: 'teacher', day: utcDay(1), calls: 90, limit: 400, override: null },
  { username: 'akhan', role: 'student', day: utcDay(3), calls: 10, limit: 60, override: null },
];

vi.mock('../../services/quotaService', async (importOriginal) => {
  const actual = await importOriginal<typeof quotaService>();
  return {
    ...actual,
    fetchUsageReport: vi.fn(),
    fetchMyQuotaStatus: vi.fn().mockResolvedValue({ used: 12, limit: 1000, remaining: 988 }),
    fetchRoleQuotas: vi.fn().mockResolvedValue([
      { role: 'admin', daily_limit: 1000 },
      { role: 'teacher', daily_limit: 400 },
      { role: 'student', daily_limit: 60 },
      // Every group is seeded (schema §11 and §31), parents included.
      { role: 'parent', daily_limit: 30 },
    ]),
    setRoleQuota: vi.fn().mockResolvedValue(undefined),
    setUserQuotaOverride: vi.fn().mockResolvedValue(undefined),
  };
});

const showToast = vi.fn();

const openDashboard = async (rows: UsageReportRow[] = reportFixture) => {
  vi.mocked(quotaService.fetchUsageReport).mockResolvedValue(rows);
  render(<UsageDashboard isOpen={true} onClose={vi.fn()} showToast={showToast} />);
  await waitFor(() => expect(screen.getByText('Calls today')).toBeTruthy());
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Read a StatTile's big value by its label (the label + value share a tile). */
const tileValue = (label: string): string | null => {
  const labelEl = screen.getByText(label);
  return labelEl.parentElement?.querySelector('.text-2xl')?.textContent ?? null;
};

describe('UsageDashboard', () => {
  it('shows headline totals computed from today’s rows only', async () => {
    await openDashboard();
    // Calls today = 35 + 58 + 12 (yesterday's 90 and the 3-day-old 10 excluded)
    expect(tileValue('Calls today')).toBe('105');
    // Active users today
    expect(tileValue('Active users')).toBe('3');
    // My remaining, from get_ai_quota_status
    expect(tileValue('My remaining')).toBe('988');
  });

  it('lists per-user usage today sorted by calls, with used/limit as text', async () => {
    await openDashboard();
    const table = screen.getByRole('table');
    const cells = within(table)
      .getAllByRole('row')
      .slice(1) // skip header
      .map((row) => within(row).getAllByRole('cell')[0].textContent);
    expect(cells).toEqual(['akhan', 'jsmith', 'dforbes']);
    expect(within(table).getByText('58/60')).toBeTruthy();
    expect(within(table).getByText('35/400')).toBeTruthy();
  });

  it('renders a zero-filled 7-day trend (every day present even when quiet)', async () => {
    await openDashboard();
    // 7 day rows, each titled "<iso-day>: <calls> calls"
    const dayRows = Array.from({ length: 7 }, (_, i) => utcDay(6 - i)).map((day) =>
      document.querySelector(`[title^="${day}:"]`)
    );
    dayRows.forEach((el) => expect(el).toBeTruthy());
    // A day with no usage shows 0 calls
    expect(document.querySelector(`[title="${utcDay(5)}: 0 calls"]`)).toBeTruthy();
    // Yesterday aggregates to 90
    expect(document.querySelector(`[title="${utcDay(1)}: 90 calls"]`)).toBeTruthy();
  });

  it('sets an inline per-user override from the table row and reloads', async () => {
    await openDashboard();
    fireEvent.change(screen.getByLabelText('Override for akhan'), { target: { value: '120' } });
    fireEvent.click(screen.getByLabelText('Set override for akhan'));

    await waitFor(() =>
      expect(quotaService.setUserQuotaOverride).toHaveBeenCalledWith('akhan', 120)
    );
    expect(showToast).toHaveBeenCalledWith('akhan now has a personal limit of 120/day.', 'success');
    // The dashboard refreshes after an adjustment
    expect(vi.mocked(quotaService.fetchUsageReport).mock.calls.length).toBeGreaterThan(1);
  });

  it('rejects an invalid inline override without calling the RPC', async () => {
    await openDashboard();
    fireEvent.change(screen.getByLabelText('Override for akhan'), { target: { value: '-4' } });
    fireEvent.click(screen.getByLabelText('Set override for akhan'));

    expect(showToast).toHaveBeenCalledWith(
      'Enter a non-negative daily limit for the override.',
      'error'
    );
    expect(quotaService.setUserQuotaOverride).not.toHaveBeenCalled();
  });

  it('only offers Clear on rows that actually have an override', async () => {
    await openDashboard();
    // dforbes has override 1000 → clear button present
    expect(screen.getByLabelText('Clear override for dforbes')).toBeTruthy();
    // akhan has none → no clear button
    expect(screen.queryByLabelText('Clear override for akhan')).toBeNull();

    fireEvent.click(screen.getByLabelText('Clear override for dforbes'));
    await waitFor(() =>
      expect(quotaService.setUserQuotaOverride).toHaveBeenCalledWith('dforbes', null)
    );
  });

  it('adjusts a user with no usage row today via the fallback editor', async () => {
    await openDashboard();
    fireEvent.change(screen.getByLabelText('Other username'), { target: { value: 'newbie' } });
    fireEvent.change(screen.getByLabelText('Other user daily limit'), {
      target: { value: '25' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^set$/i }));

    await waitFor(() =>
      expect(quotaService.setUserQuotaOverride).toHaveBeenCalledWith('newbie', 25)
    );
  });

  it('saves group limits through the admin RPC', async () => {
    await openDashboard();
    fireEvent.change(screen.getByLabelText('Students daily limit'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: /save group limits/i }));

    await waitFor(() => expect(quotaService.setRoleQuota).toHaveBeenCalledWith('student', 80));
    expect(quotaService.setRoleQuota).toHaveBeenCalledWith('admin', 1000);
    expect(quotaService.setRoleQuota).toHaveBeenCalledWith('teacher', 400);
    expect(quotaService.setRoleQuota).toHaveBeenCalledWith('parent', 30);
  });

  it('shows an empty state when there are no calls today', async () => {
    await openDashboard([
      { username: 'jsmith', role: 'teacher', day: utcDay(2), calls: 5, limit: 400, override: null },
    ]);
    expect(screen.getByText('No AI calls yet today.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('surfaces load failures as a toast instead of crashing', async () => {
    vi.mocked(quotaService.fetchUsageReport).mockRejectedValue(
      new Error('Could not load the usage report: boom')
    );
    render(<UsageDashboard isOpen={true} onClose={vi.fn()} showToast={showToast} />);
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Could not load the usage report: boom', 'error')
    );
  });

  it('says a failed first read failed, and does not show it as a day with no calls', async () => {
    vi.mocked(quotaService.fetchUsageReport).mockRejectedValueOnce(new Error('boom'));
    render(<UsageDashboard isOpen={true} onClose={vi.fn()} showToast={showToast} />);
    await screen.findByText(/The usage figures could not be read\. boom/);
    expect(screen.queryByText('Calls today')).toBeNull();
    expect(screen.queryByText('No AI calls yet today.')).toBeNull();

    await waitFor(() =>
      expect(screen.getByLabelText('Refresh').getAttribute('aria-disabled')).toBeNull()
    );
    vi.mocked(quotaService.fetchUsageReport).mockResolvedValue(reportFixture);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(tileValue('Calls today')).toBe('105'));
    await waitFor(() => expect(screen.queryByText(/could not be read/)).toBeNull());
  });
});

describe('UsageDashboard after a change', () => {
  /** The next read of the report waits until the test lets it finish. */
  const holdNextRead = () => {
    let release: (rows: UsageReportRow[]) => void = () => {};
    vi.mocked(quotaService.fetchUsageReport).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    return { finish: (rows: UsageReportRow[] = reportFixture) => release(rows) };
  };
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

  it('keeps the page up while it re-reads, so the admin does not lose their place', async () => {
    await openDashboard();
    const table = screen.getByRole('table');
    const read = holdNextRead();
    fireEvent.change(field('Override for akhan'), { target: { value: '120' } });
    fireEvent.click(screen.getByLabelText('Set override for akhan'));
    await waitFor(() => expect(quotaService.fetchUsageReport).toHaveBeenCalledTimes(2));

    // The read is still out: the same table is there, not a loader in its place.
    expect(screen.getByRole('table')).toBe(table);
    expect(screen.getByLabelText('Refresh').getAttribute('aria-busy')).toBe('true');

    read.finish(
      reportFixture.map((r) => (r.username === 'akhan' ? { ...r, limit: 120, override: 120 } : r))
    );
    await waitFor(() => expect(screen.getByText('58/120')).toBeTruthy());
    expect(field('Override for akhan').value).toBe('120');
  });

  it('keeps what is typed in the other sections when one of them is saved', async () => {
    await openDashboard();
    fireEvent.change(field('Students daily limit'), { target: { value: '75' } });
    fireEvent.change(field('Override for jsmith'), { target: { value: '450' } });
    fireEvent.change(field('Override for akhan'), { target: { value: '120' } });
    fireEvent.click(screen.getByLabelText('Set override for akhan'));

    await waitFor(() => expect(quotaService.fetchUsageReport).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByLabelText('Refresh').getAttribute('aria-busy')).toBeNull()
    );
    expect(field('Students daily limit').value).toBe('75');
    expect(field('Override for jsmith').value).toBe('450');
    // Saved, so the box shows the stored override again (none in this fixture).
    expect(field('Override for akhan').value).toBe('');
  });

  it('keeps the last figures when a refresh fails, and says they are old', async () => {
    await openDashboard();
    await waitFor(() =>
      expect(screen.getByLabelText('Refresh').getAttribute('aria-disabled')).toBeNull()
    );
    vi.mocked(quotaService.fetchUsageReport).mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByLabelText('Refresh'));
    await screen.findByText(/some figures below are from before it\. offline/);
    expect(screen.getByText('58/60')).toBeTruthy();
  });

  it('sends one change for a double press, and leaves the button focusable', async () => {
    await openDashboard();
    let release = () => {};
    vi.mocked(quotaService.setUserQuotaOverride).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    fireEvent.change(field('Override for akhan'), { target: { value: '120' } });
    const set = screen.getByLabelText('Set override for akhan') as HTMLButtonElement;
    set.focus();
    fireEvent.click(set);
    fireEvent.click(set);
    expect(quotaService.setUserQuotaOverride).toHaveBeenCalledTimes(1);
    expect(set.getAttribute('aria-disabled')).toBe('true');
    expect(set.disabled).toBe(false);
    expect(document.activeElement).toBe(set);
    release();
    await waitFor(() => expect(set.getAttribute('aria-disabled')).toBeNull());
  });

  it('sets an override with Enter in its box', async () => {
    await openDashboard();
    fireEvent.change(field('Override for akhan'), { target: { value: '90' } });
    fireEvent.keyDown(field('Override for akhan'), { key: 'Enter' });
    await waitFor(() =>
      expect(quotaService.setUserQuotaOverride).toHaveBeenCalledWith('akhan', 90)
    );
  });
});

describe('UsageDashboard with a school’s worth of accounts', () => {
  const crowd: UsageReportRow[] = Array.from({ length: 40 }, (_, i) => ({
    username: `student${String(i).padStart(2, '0')}`,
    role: i === 39 ? 'teacher' : 'student',
    day: utcDay(0),
    calls: 1200 - i,
    limit: 60,
    override: null,
  }));
  const names = () =>
    within(screen.getByRole('table'))
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0].textContent);

  it('lists the ten busiest, and everyone when asked', async () => {
    await openDashboard(crowd);
    expect(names()).toHaveLength(10);
    expect(names()[0]).toBe('student00');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 40 people' }));
    expect(names()).toHaveLength(40);
    fireEvent.click(screen.getByRole('button', { name: 'Show the busiest 10' }));
    expect(names()).toHaveLength(10);
  });

  it('finds someone below the first ten by name or by group', async () => {
    await openDashboard(crowd);
    const filter = screen.getByLabelText('Filter by username or group');
    fireEvent.change(filter, { target: { value: 'student27' } });
    expect(names()).toEqual(['student27']);
    fireEvent.change(filter, { target: { value: 'teach' } });
    expect(names()).toEqual(['student39']);
    fireEvent.change(filter, { target: { value: 'nobody' } });
    expect(screen.getByText('Nobody matching that has used the AI today.')).toBeTruthy();
  });

  it('writes thousands with a separator', async () => {
    await openDashboard(crowd.slice(0, 2));
    expect(screen.getByText('1,200/60')).toBeTruthy();
    expect(screen.queryByLabelText('Filter by username or group')).toBeNull();
  });
});
