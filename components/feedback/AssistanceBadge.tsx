import React from 'react';
import { Sparkles, UserPen } from 'lucide-react';

interface AssistanceBadgeProps {
  assisted: boolean;
  /** The measured share of wording that came from an AI version, 0–1. */
  aiShare?: number;
  className?: string;
}

/**
 * Independent or AI-assisted, said in words and not by colour alone.
 *
 * "AI-assisted" means the attempt reuses wording from an improved response or an
 * AI sample answer that the student had not written themselves (see
 * `judgeAssistance`). It is a description, not a penalty: the mark is the mark.
 * It exists so a student, and a teacher reading over their shoulder, can tell a
 * rise they earned from a rise they borrowed.
 */
const AssistanceBadge: React.FC<AssistanceBadgeProps> = ({ assisted, aiShare, className = '' }) => {
  const percent = typeof aiShare === 'number' ? Math.round(aiShare * 100) : null;
  const title = assisted
    ? `About ${percent ?? 0}% of this attempt's wording came from an AI version you were shown.`
    : 'Written in your own words: little or none of it came from an AI version.';
  return (
    <span
      title={title}
      className={`t-label inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border ${
        assisted
          ? 'border-amber-600 bg-amber-50 text-amber-900 dark:border-amber-400/60 dark:bg-amber-500/10 dark:text-amber-200'
          : 'border-emerald-700 bg-emerald-50 text-emerald-900 dark:border-emerald-400/60 dark:bg-emerald-500/10 dark:text-emerald-200'
      } ${className}`}
    >
      {assisted ? (
        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
      ) : (
        <UserPen className="w-3.5 h-3.5" aria-hidden="true" />
      )}
      {assisted ? 'AI-assisted' : 'Independent'}
      <span className="sr-only">. {title}</span>
    </span>
  );
};

export default AssistanceBadge;
