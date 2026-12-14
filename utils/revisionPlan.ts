/**
 * Individual revision advice for one student in a class: what to work on, and
 * which questions to try next.
 *
 * The advice is the same the student's own dashboard gives (utils/studentDashboard),
 * worked from the marks that count in the class, so a teacher's moderated mark
 * wins over the AI's. The questions come from the class's courses: unanswered
 * ones on the dot points the student is weakest on, then on ones they have not
 * practised at all. Pure.
 */
import type { Course, Prompt } from '../types';
import { buildDashboard, REVISE_BELOW, type Recommendation } from './studentDashboard';
import {
  formatShare,
  latestAttempts,
  markOf,
  shareOfAttempt,
  type ClassAttempt,
} from './classRecords';

export interface NextQuestion {
  prompt: Prompt;
  topicName: string;
  dotPoint: string;
  reason: string;
}

export interface RevisionPlan {
  advice: Recommendation[];
  tryNext: NextQuestion[];
}

/** How many questions to suggest. */
export const TRY_NEXT = 3;

export const revisionPlan = (mine: ClassAttempt[], courses: Course[]): RevisionPlan => {
  const counted = mine.map((a) => ({ ...a, result: { ...a.result, overallMark: markOf(a) } }));
  const advice = mine.length ? buildDashboard(counted, courses).recommendations.slice(0, 3) : [];

  const latest = latestAttempts(mine);
  const tried = new Set(mine.map((a) => a.promptId));
  const shareByPrompt = new Map(latest.map((a) => [a.promptId, shareOfAttempt(a)]));

  // The verb the student does worst on, to prefer among a dot point's questions.
  const verbShares = new Map<string, number[]>();
  for (const a of latest) {
    const list = verbShares.get(a.verb) ?? [];
    list.push(shareOfAttempt(a));
    verbShares.set(a.verb, list);
  }
  const weakestVerb = [...verbShares.entries()]
    .map(([verb, list]) => ({ verb, share: list.reduce((s, v) => s + v, 0) / list.length }))
    .sort((a, b) => a.share - b.share)[0];

  interface Candidate {
    prompt: Prompt;
    topicName: string;
    dotPoint: string;
    share: number | null;
    order: number;
  }
  const candidates: Candidate[] = [];
  let order = 0;
  for (const course of courses) {
    for (const topic of course.topics ?? []) {
      for (const sub of topic.subTopics ?? []) {
        for (const dot of sub.dotPoints ?? []) {
          const prompts = (dot.prompts ?? []).filter((p) => (p.totalMarks ?? 0) > 0);
          const open = prompts.filter((p) => !tried.has(p.id));
          if (!open.length) continue;
          const shares = prompts
            .map((p) => shareByPrompt.get(p.id))
            .filter((v): v is number => v != null);
          const share = shares.length ? shares.reduce((s, v) => s + v, 0) / shares.length : null;
          if (share != null && share >= REVISE_BELOW) continue;
          const pick =
            (weakestVerb && open.find((p) => p.verb === weakestVerb.verb)) ||
            [...open].sort((a, b) => (a.totalMarks ?? 0) - (b.totalMarks ?? 0))[0];
          candidates.push({
            prompt: pick,
            topicName: topic.name,
            dotPoint: dot.description,
            share,
            order: order++,
          });
        }
      }
    }
  }

  // Weak dot points first, weakest first; then ones never practised, in syllabus order.
  candidates.sort((a, b) => {
    if (a.share != null && b.share != null) return a.share - b.share || a.order - b.order;
    if (a.share != null) return -1;
    if (b.share != null) return 1;
    return a.order - b.order;
  });

  return {
    advice,
    tryNext: candidates.slice(0, TRY_NEXT).map((c) => ({
      prompt: c.prompt,
      topicName: c.topicName,
      dotPoint: c.dotPoint,
      reason:
        c.share != null
          ? `${formatShare(c.share)} of the marks on this dot point so far`
          : 'Not practised yet',
    })),
  };
};

/** The plan as plain text, ready to paste into a message to the student. */
export const revisionPlanText = (name: string, plan: RevisionPlan): string => {
  const lines = [`Revision plan for ${name}`, ''];
  if (plan.advice.length) {
    lines.push('What to work on:');
    plan.advice.forEach((r) => lines.push(`- ${r.title}: ${r.reason}`));
    lines.push('');
  }
  if (plan.tryNext.length) {
    lines.push('Questions to try next in Band 6 Writing:');
    plan.tryNext.forEach((q) =>
      lines.push(`- ${q.prompt.question} (${q.topicName}, ${q.prompt.totalMarks} marks)`)
    );
  }
  return lines.join('\n').trim();
};
