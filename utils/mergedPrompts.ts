/**
 * Past HSC English questions that were set once for each prescribed text are now
 * held as one question that fits any approved text (see
 * scripts/consolidatePerTextQuestions.mjs). A student's attempts, drafts and
 * imported work packs saved against a removed question id follow it to the
 * question that now stands for it, so nothing they wrote goes missing.
 */
import { MERGED_PROMPT_IDS } from '../data/mergedPromptIds';

/** The id a question is held under now: its own, or the merged question's for a removed one. */
export const canonicalPromptId = (id: string): string => MERGED_PROMPT_IDS[id] ?? id;

/** The removed ids that now point at `id`, in the order they were set on the paper. */
export const mergedInto = (id: string): string[] =>
  Object.keys(MERGED_PROMPT_IDS).filter((old) => MERGED_PROMPT_IDS[old] === id);
