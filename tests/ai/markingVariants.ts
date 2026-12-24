/**
 * The ways of asking for a marking that `compareMarking.test.ts` sets side by side. Each takes
 * the request the app sends today and changes one thing, so a difference in the marks has one
 * cause. A change that wins here is then made in `services/geminiService.ts`.
 */
export interface MarkingRequest {
  model: string;
  contents: { parts: { text: string }[] };
  config: { temperature?: number; thinkingConfig?: object } & Record<string, unknown>;
}

const withText =
  (edit: (text: string) => string) =>
  (request: MarkingRequest): MarkingRequest => {
    const before = request.contents.parts[0].text;
    const text = edit(before);
    // An edit that no longer finds its place would compare today's brief with itself.
    if (text === before) throw new Error('This variant changed nothing. Has the brief moved?');
    return { ...request, contents: { parts: [{ text }] } };
  };

const withConfig =
  (config: Partial<MarkingRequest['config']>) =>
  (request: MarkingRequest): MarkingRequest => ({
    ...request,
    config: { ...request.config, ...config },
  });

/** The verb's own length, which on most questions contradicts the word range beside it. */
const dropSecondLength = (text: string): string =>
  text.replace(/^\*\*Expected Length:\*\* .*\n/m, '');

/**
 * Google's advice for Gemini 3 is short, direct instructions: it can over-analyse long ones.
 * Same rules as today's steps 1 to 5, in about a third of the words.
 */
const shortSteps = (text: string): string =>
  text.replace(
    /### EVALUATION LOGIC\n[\s\S]*?(?=^6\. )/m,
    `### HOW TO MARK
1. Choose the rubric row whose description fits the response best as a whole, then place the mark inside that row. Do not deduct for each flaw, and do not inflate.
2. A response that works below the demand of the command verb cannot reach the top row.
3. Check the mark against the samples.
4. Report a whole mark. The criterion marks must add up to it.
5. \`quickTip\`: the one change that would earn the next mark, as an instruction of at most 15 words in plain English.
`
  );

export const VARIANTS: Record<
  string,
  { label: string; change: (request: MarkingRequest) => MarkingRequest }
> = {
  today: { label: 'Today', change: (r) => r },
  // The same request twice. No variant can be expected to agree with today more than today does.
  again: { label: 'Today, asked again', change: (r) => r },
  length: { label: 'One length guide', change: withText(dropSecondLength) },
  temperature: {
    label: 'Default temperature',
    change: withConfig({ temperature: undefined }),
  },
  thinking: {
    label: 'Half the thinking',
    change: withConfig({ thinkingConfig: { thinkingBudget: 2048 } }),
  },
  short: {
    label: 'Short brief, one length, default temperature',
    change: (r) =>
      withConfig({ temperature: undefined })(withText((t) => shortSteps(dropSecondLength(t)))(r)),
  },
};
