// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import TestPaymentsNotice from '../../components/TestPaymentsNotice';
import { loadLivePrices, resetLivePricesForTests } from '../../services/livePrices';

const answer = (prices: Record<string, unknown>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({ prices }) }))
  );

afterEach(() => {
  cleanup();
  resetLivePricesForTests();
  vi.unstubAllGlobals();
});

describe('TestPaymentsNotice', () => {
  it('tells the buyer nothing is charged while Stripe is in test mode', async () => {
    answer({ testMode: true });
    render(<TestPaymentsNotice />);

    expect(await screen.findByRole('note')).toBeTruthy();
    expect(screen.getByText(/nothing is charged/i)).toBeTruthy();
  });

  it('draws nothing once payments are live', async () => {
    answer({});
    render(<TestPaymentsNotice />);
    await loadLivePrices();

    expect(screen.queryByRole('note')).toBeNull();
  });
});
