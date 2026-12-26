import React from 'react';
import { FlaskConical } from 'lucide-react';
import { usePaymentsInTestMode } from '../hooks/usePaymentsInTestMode';

/**
 * Sits beside every button that opens Stripe checkout while Stripe is in test
 * mode, and draws nothing once live keys are in place.
 */
const TestPaymentsNotice: React.FC<{ className?: string }> = ({ className = '' }) => {
  if (!usePaymentsInTestMode()) return null;
  return (
    <p
      role="note"
      className={`flex items-start gap-2 p-3 rounded-2xl text-left text-xs font-medium leading-relaxed bg-amber-400/5 light:bg-amber-100/60 border border-amber-400/20 light:border-amber-300 text-[rgb(var(--color-text-secondary))] ${className}`}
    >
      <FlaskConical
        className="w-4 h-4 shrink-0 text-amber-500 light:text-amber-700"
        aria-hidden="true"
      />
      Payments are being tested. Nothing is charged, and real cards are declined.
    </p>
  );
};

export default TestPaymentsNotice;
