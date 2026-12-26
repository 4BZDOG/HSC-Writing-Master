import { MERGED_PROMPT_IDS } from '../data/mergedPromptIds';

/** Shown with every past HSC question: whose words these are, and whose are not. */
export const PAST_HSC_CREDIT =
  'Question and marking guidelines from NESA, © State of New South Wales, lightly edited for this app. ' +
  'Notes, keywords and samples not marked “NESA sample” are AI-written. ' +
  'Band 6 is not endorsed by NESA.';

/** Shown on an English question reworded so it does not depend on that year's texts. */
export const ADAPTED_NOTE =
  'Adapted from the NESA question to support students who haven’t read the prescribed texts from that year.';

/**
 * Whether the wording on screen was adapted from NESA's: a question that stands for one set
 * once per prescribed text, or an extract question switched to the student's own text.
 */
export const isAdaptedPastQuestion = (prompt: { id?: string }, onOwnText = false): boolean =>
  onOwnText || Object.values(MERGED_PROMPT_IDS).includes(prompt.id ?? '');
