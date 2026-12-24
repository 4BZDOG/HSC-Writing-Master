import React from 'react';
import BandSpinner from './BandSpinner';
import { describeProgress, useAiProgress } from '../hooks/useAiProgress';
import type { AiWait } from '../services/aiCore';

interface AiWaitLineProps {
  wait: AiWait;
  /** What is happening while the model thinks, then while it writes. */
  steps: [string, string];
  className?: string;
}

/**
 * An AI wait in one line, for a place too small for the wait card (LoadingIndicator): what the
 * call says it is doing and how much it has written. The count is shown but not read out.
 */
const AiWaitLine: React.FC<AiWaitLineProps> = ({ wait, steps, className = '' }) => {
  const { writing, detail, trouble } = describeProgress(useAiProgress(wait));
  return (
    <div
      className={`t-label flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600 dark:text-slate-400 ${className}`}
    >
      <BandSpinner size="sm" />
      <p role="status">{trouble ?? steps[writing ? 1 : 0]}</p>
      {detail && (
        <span aria-hidden="true" className="tabular-nums">
          {detail}
        </span>
      )}
    </div>
  );
};

export default AiWaitLine;
