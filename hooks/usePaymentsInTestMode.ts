import { useEffect, useState } from 'react';
import { loadLivePrices, peekLivePrices } from '../services/livePrices';

/** True while the server says Stripe is in test mode. False until the answer arrives. */
export const usePaymentsInTestMode = (): boolean => {
  const [testMode, setTestMode] = useState(() => peekLivePrices()?.testMode === true);

  useEffect(() => {
    let active = true;
    void loadLivePrices().then((prices) => {
      if (active) setTestMode(prices?.testMode === true);
    });
    return () => {
      active = false;
    };
  }, []);

  return testMode;
};
