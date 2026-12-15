import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

/**
 * The prompt a free account sees when its month of PDF exports is spent. It quotes
 * both plans' allowances, and it says what is true about buying: Plus is not on sale
 * in this build, so the prompt must not offer a purchase.
 */

vi.mock('../../services/supabaseClient', () => ({ getSupabase: async () => null }));

import UpgradeModal from '../../components/UpgradeModal';
import { UPGRADE_REQUEST_EVENT } from '../../services/entitlements';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const openFor = (detail: Record<string, unknown>) => {
  render(<UpgradeModal showToast={vi.fn()} />);
  fireEvent(window, new CustomEvent(UPGRADE_REQUEST_EVENT, { detail }));
};

describe('upgrade prompt when a free account prints a PDF', () => {
  it('says printing is part of Plus, since the free plan includes no PDFs', () => {
    vi.stubEnv('VITE_MONETISATION_ENABLED', 'true');
    openFor({ feature: 'pdfExport', reason: 'pdfQuota' });

    expect(screen.getByText('Printing is part of Band 6 Plus')).toBeTruthy();
    expect(
      screen.getByText(
        /The free plan does not include PDF exports. Band 6 Plus includes 30 a month, for the marking feedback report, progress reports and writing prompts./
      )
    ).toBeTruthy();
  });

  it('does not offer a purchase while Plus is not on sale', () => {
    vi.stubEnv('VITE_MONETISATION_ENABLED', 'true');
    openFor({ feature: 'pdfExport', reason: 'pdfQuota' });

    expect(
      screen.getByText(/Band 6 Plus is not on sale yet, so there is nothing to buy/)
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /upgrade|subscribe|buy/i })).toBeNull();
  });
});
