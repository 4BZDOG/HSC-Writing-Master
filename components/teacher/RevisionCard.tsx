import React, { useMemo } from 'react';
import { Copy } from 'lucide-react';
import type { Course } from '../../types';
import type { ClassAttempt } from '../../utils/classRecords';
import { revisionPlan, revisionPlanText } from '../../utils/revisionPlan';
import { formatVerbLabel } from '../../utils/profileHistory';
import { HUB_BUTTON, HubCard } from './hubUi';

/** One student's revision advice and the questions to try next, ready to pass on. */
const RevisionCard: React.FC<{
  name: string;
  attempts: ClassAttempt[];
  courses: Course[];
  onCopy: (text: string) => void;
}> = ({ name, attempts, courses, onCopy }) => {
  const plan = useMemo(() => revisionPlan(attempts, courses), [attempts, courses]);
  if (!plan.advice.length && !plan.tryNext.length) return null;

  return (
    <HubCard
      title="Revision plan"
      note="Worked from this student’s marks, with yours in place of the AI’s where you moderated."
      action={
        <button
          type="button"
          className={HUB_BUTTON}
          onClick={() => onCopy(revisionPlanText(name, plan))}
        >
          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          Copy plan
        </button>
      }
    >
      <div className="grid gap-5 md:grid-cols-2">
        {plan.advice.length > 0 && (
          <div>
            <h4 className="t-label text-muted mb-2">What to work on</h4>
            <ul className="space-y-2">
              {plan.advice.map((r) => (
                <li key={r.title} className="text-sm">
                  <span className="font-semibold text-primary">{r.title}</span>
                  <span className="block text-secondary leading-relaxed">{r.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {plan.tryNext.length > 0 && (
          <div>
            <h4 className="t-label text-muted mb-2">Questions to try next</h4>
            <ul className="space-y-2">
              {plan.tryNext.map((q) => (
                <li key={q.prompt.id} className="text-sm">
                  <span className="text-primary">{q.prompt.question}</span>
                  <span className="block t-label text-muted mt-0.5">
                    {formatVerbLabel(q.prompt.verb)} · {q.prompt.totalMarks} marks · {q.reason}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </HubCard>
  );
};

export default RevisionCard;
