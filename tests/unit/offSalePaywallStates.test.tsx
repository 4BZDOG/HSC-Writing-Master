import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

/**
 * What a free student sees while Plus is not on sale. Nothing here sells anything, so the
 * states must not look like a purchase: the "Coming soon" tag is grey, the overlay's tag is
 * not a button, and the prompt's header is not the amber of a sale.
 */

vi.mock('../../services/supabaseClient', () => ({ getSupabase: async () => null }));

import UpgradeModal, { ContentLockOverlay, PlusLockChip } from '../../components/UpgradeModal';
import { UPGRADE_REQUEST_EVENT } from '../../services/entitlements';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('the Coming soon tag while Plus is not on sale', () => {
  it('is grey and dashed, not the amber of a lock that opens a purchase', () => {
    const { container } = render(<PlusLockChip feature="examMode" />);
    const chip = container.firstElementChild as HTMLElement;
    expect(chip.textContent).toContain('Coming soon');
    expect(chip.className).toContain('border-dashed');
    expect(chip.className).toContain('bg-slate-100');
    expect(chip.className).not.toContain('amber');
  });

  it('keeps the word for a screen reader when the compact form hides it', () => {
    const { container } = render(<PlusLockChip feature="examMode" compactBelowWide />);
    const chip = container.firstElementChild as HTMLElement;
    expect(chip.querySelector('svg')).not.toBeNull();
    expect(chip.textContent).toContain('Coming soon');
    expect(chip.querySelector('[class*="sr-only"]')).not.toBeNull();
  });
});

describe('a locked panel while Plus is not on sale', () => {
  it('shows the Coming soon tag in place of a button that would open the same dialog', () => {
    vi.stubEnv('VITE_MONETISATION_ENABLED', 'true');
    const { container } = render(<ContentLockOverlay feature="fullFeedback" />);
    expect(screen.queryByRole('button')).toBeNull();
    const tag = screen.getByText('Coming soon');
    expect(tag.className).toContain('border-dashed');
    expect(container.querySelector('.absolute.inset-0')).not.toBeNull();
  });
});

describe('the upgrade prompt while Plus is not on sale', () => {
  it('takes the neutral header, not the amber of a sale', () => {
    vi.stubEnv('VITE_MONETISATION_ENABLED', 'true');
    render(<UpgradeModal showToast={vi.fn()} />);
    fireEvent(
      window,
      new CustomEvent(UPGRADE_REQUEST_EVENT, {
        detail: { feature: 'fullFeedback', reason: 'dailyLimit' },
      })
    );

    const dialog = screen.getByRole('dialog');
    const header = dialog.querySelector('.relative.px-6.py-6') as HTMLElement;
    expect(header).toBeTruthy();
    expect(header.className).not.toContain('bg-amber-400');
    expect(header.className).toContain('bg-[rgb(var(--color-bg-surface-inset))]');
    expect(dialog.querySelector('.bg-amber-400')).toBeNull();
    expect(
      screen.getByText(/Band 6 Plus is not on sale yet, so there is nothing to buy/)
    ).toBeTruthy();
  });
});
