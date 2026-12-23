import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import type { ApiStatus } from '../../services/aiCore';

/**
 * The corner health dot and the full blocked banner both read the same circuit
 * breaker. The breaker sets `state: 'BLOCKED'` and `isBlocked: true` together,
 * so when blocked the banner is always on screen — the dot must NOT also render
 * a duplicate "see banner" tooltip that no touch user can reach. It covers
 * HEALTHY and DEGRADED only, and exposes its state to assistive tech.
 */

const mockProxy = vi.fn(() => true);
vi.mock('../../services/aiCore', () => ({ isProxyConfigured: () => mockProxy() }));

const mockStatus = vi.fn<() => ApiStatus>();

vi.mock('../../hooks/useApiStatus', () => ({
  useApiStatus: () => mockStatus(),
}));

import ApiHealthIndicator from '../../components/ApiHealthIndicator';

const status = (over: Partial<ApiStatus>): ApiStatus => ({
  state: 'HEALTHY',
  errorCount: 0,
  isBlocked: false,
  blockedUntil: 0,
  ...over,
});

beforeEach(() => mockStatus.mockReset());
afterEach(cleanup);

describe('ApiHealthIndicator', () => {
  it('does not announce a healthy connection on a static deployment without a proxy', () => {
    mockProxy.mockReturnValueOnce(false);
    mockStatus.mockReturnValue(status({}));
    render(<ApiHealthIndicator />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('renders a healthy dot that announces its state', () => {
    mockStatus.mockReturnValue(status({ state: 'HEALTHY' }));
    render(<ApiHealthIndicator />);
    const dot = screen.getByRole('status');
    expect(dot.getAttribute('aria-label')).toBe('The AI service is working.');
    // Nothing to act on, so not on a phone, where it sat over the answer.
    expect(dot.className).toMatch(/max-sm:hidden/);
  });

  it('says in plain words when degraded, and keeps the breaker counts out of view', () => {
    mockStatus.mockReturnValue(status({ state: 'DEGRADED', errorCount: 3 }));
    render(<ApiHealthIndicator />);
    const dot = screen.getByRole('status');
    // Reachable without hover, and in words a student can act on.
    expect(dot.getAttribute('aria-label')).toBe(
      'The AI service is slow to reply. Marking may take longer.'
    );
    // The technical counts, and the word "Unstable", stay out of the name.
    expect(dot.getAttribute('aria-label')).not.toMatch(/Unstable|errors|\d\/\d/);
    expect(dot.textContent).toBe('');
    // A warning is worth the space at every width.
    expect(dot.className).not.toMatch(/max-sm:hidden/);
  });

  it('renders nothing when blocked — the banner owns that state', () => {
    mockStatus.mockReturnValue(
      status({ state: 'BLOCKED', isBlocked: true, blockedUntil: Date.now() + 60000 })
    );
    const { container } = render(<ApiHealthIndicator />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
