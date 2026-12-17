import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  loadLivePrices,
  mergePlanPrices,
  peekLivePrices,
  type LivePrices,
  type OneOffPrice,
  type PlanPriceText,
} from '../services/livePrices';
import { courseUnlocksEnabled } from '../services/courseAccess';
import {
  courseUnlocksDemoMode,
  getDemoState,
  subscribeDemoState,
} from '../services/courseUnlockDemo';
import { formatAudAmount } from '../services/livePrices';

/**
 * The price text for the screens: the live Stripe price where one has arrived,
 * otherwise the env text.
 *
 * The first render uses whatever is already in memory, so a second screen opened
 * in the same session shows live prices at once. A screen that mounts first shows
 * the env text until the single request answers, then re-renders with the live
 * values. A failed request leaves the env text in place for the session.
 *
 * The yearly saving line is worked out from the live prices once they arrive
 * (mergePlanPrices), so it always matches the two figures on screen.
 */
export const useLivePrices = (): PlanPriceText => {
  const [live, setLive] = useState<LivePrices | null>(() => peekLivePrices());

  useEffect(() => {
    let active = true;
    void loadLivePrices().then((prices) => {
      if (active) setLive(prices);
    });
    return () => {
      active = false;
    };
  }, []);

  return useMemo(() => mergePlanPrices(live), [live]);
};

/**
 * The one-off course unlock price, or null when there is none to show. With unlocks
 * off this asks for nothing: the price request is only made where a price is shown.
 */
const demoPriceAmount = (): number | null =>
  courseUnlocksDemoMode() ? getDemoState().settings.priceAmount : null;

export const useCourseUnlockPrice = (): OneOffPrice | null => {
  const enabled = courseUnlocksEnabled();
  const demo = courseUnlocksDemoMode();
  // The test site has no /api/prices: its price is the one set in the test panel.
  const demoAmount = useSyncExternalStore(subscribeDemoState, demoPriceAmount, demoPriceAmount);
  const [live, setLive] = useState<LivePrices | null>(() =>
    enabled && !demo ? peekLivePrices() : null
  );

  useEffect(() => {
    if (!enabled || demo) return;
    let active = true;
    void loadLivePrices().then((prices) => {
      if (active) setLive(prices);
    });
    return () => {
      active = false;
    };
  }, [enabled, demo]);

  if (!enabled) return null;
  if (demo && demoAmount !== null) {
    return {
      amount: demoAmount,
      currency: 'aud',
      display: formatAudAmount(demoAmount),
      taxBehavior: 'inclusive',
    };
  }
  return live?.courseUnlock ?? null;
};
