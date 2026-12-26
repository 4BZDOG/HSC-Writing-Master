import { ADAPTED_NOTE, PAST_HSC_CREDIT, isAdaptedPastQuestion } from '../utils/pastHscCredit';
import React from 'react';
import { Clock, Landmark } from 'lucide-react';
import type { Prompt } from '../types';
import { isAnsweredOnOwnText, pastHscTiming } from '../utils/pastHscUtils';

const minutesPhrase = (minutes: number): string =>
  `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;

/**
 * Where a past HSC question sits on its paper, above the question itself.
 *
 * The paper's own heading ("Paper 2, Section III — Module C: The Craft of
 * Writing (20 marks). Allow about 40 minutes.") and the prescribed text a part
 * is set on used to open the question's scenario, so a student read exam front
 * matter as if it were context for their answer. The scenario now holds only
 * what they read to answer; the paper, section, time and text are stated here,
 * quietly, beside the year and question number on the card's chip.
 *
 * The section's allowance is not shown as the question's time. The line gives
 * this part's marks and its share of the allowance (`pastHscTiming`), the same
 * figure the card's time chip and the writing timer use.
 */
const PastHscExamLine: React.FC<{
  prompt: Pick<
    Prompt,
    'isPastHSC' | 'hscSection' | 'hscText' | 'hscQuestionNumber' | 'totalMarks'
  > & { id?: string };
  /**
   * For an extract question a student can answer on a text they studied (see
   * utils/ownTextAnswer): whether they have chosen to, and the switch.
   */
  ownText?: { on: boolean; onChange: (on: boolean) => void };
}> = ({ prompt, ownText: ownTextChoice }) => {
  if (!prompt.isPastHSC) return null;
  const ownText = isAnsweredOnOwnText(prompt);
  const { heading, minutes, fromPaper } = pastHscTiming(prompt);
  const question = (prompt.hscQuestionNumber ?? '').trim().replace(/^q(uestion)?\s*/i, '');
  const marks = prompt.totalMarks;
  const markWord = marks === 1 ? 'mark' : 'marks';
  const timeWords =
    minutes === null ? '' : `${fromPaper ? 'allow about' : 'about'} ${minutesPhrase(minutes)}`;
  const timing = [
    question ? `Question ${question}` : '',
    marks > 0 ? `${marks} ${markWord}` : '',
    timeWords,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      data-testid="past-hsc-exam-line"
      className="mb-3 pl-2 flex flex-col gap-1 text-xs leading-snug text-slate-400 light:text-slate-600"
    >
      {heading && (
        <p className="flex items-start gap-1.5">
          <Landmark className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
          <span>{heading}</span>
        </p>
      )}
      {timing && (
        <p className="flex items-start gap-1.5" data-testid="past-hsc-exam-time">
          <Clock className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
          <span>{timing}</span>
        </p>
      )}
      {prompt.hscText && (
        <p className="pl-5">
          <span className="font-semibold">
            {ownTextChoice?.on ? 'On the paper, set on:' : 'Prescribed text:'}
          </span>{' '}
          {prompt.hscText}
        </p>
      )}
      {ownTextChoice && (
        <div className="pl-5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span>
            {ownTextChoice.on
              ? 'You are answering on a text you studied. Choose your own passage and quote it; the paper’s extract is folded away below.'
              : 'Studied a different text? You can answer this question on it, using a passage you choose.'}
          </span>
          <button
            type="button"
            data-testid="own-text-toggle"
            aria-pressed={ownTextChoice.on}
            onClick={() => ownTextChoice.onChange(!ownTextChoice.on)}
            className="inline-flex items-center px-2.5 py-1 rounded-lg font-semibold text-[rgb(var(--color-text-secondary))] border border-[rgb(var(--color-border-secondary))]/50 light:border-slate-500 hover:bg-white/10 light:hover:bg-slate-100 transition-colors"
          >
            {ownTextChoice.on ? 'Use the paper’s extract' : 'Use my own text'}
          </button>
        </div>
      )}
      {ownText && (
        <p className="pl-5">
          On the paper this question is set once for each prescribed text. Answer it on any text you
          have studied.
        </p>
      )}
      {isAdaptedPastQuestion(prompt, ownTextChoice?.on) && (
        <p className="pl-5" data-testid="past-hsc-adapted">
          {ADAPTED_NOTE}
        </p>
      )}
      <p className="pl-5" data-testid="past-hsc-credit">
        {PAST_HSC_CREDIT}
      </p>
    </div>
  );
};

export default PastHscExamLine;
