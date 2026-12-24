import { test, expect } from '@playwright/test';
import { controlAiStream } from './support/aiStream';
import { MARKED_ANSWER } from './support/markingStub';
import { EVALUATE_BUTTON, openWorkspace } from './support/workspace';

/**
 * What a student sees while the AI works. The unit tests cover each stage on its own; this one
 * is about the stages reaching the page: the reply is read as it arrives, through the real
 * request, and the mark is on screen while the improved answer is still being written.
 *
 * Signed in as admin, because a free account gets no improved answer to wait for.
 */
const marking = {
  overallMark: 1,
  overallBand: 1,
  overallFeedback: 'One purpose is named. The marker expects two.',
  quickTip: 'Name a second purpose of data visualisation.',
  strengths: ['Names one purpose.'],
  improvements: ['Name a second purpose.'],
  criteria: [
    { criterion: 'First purpose', mark: 1, maxMark: 1, feedback: 'Named.' },
    { criterion: 'Second purpose', mark: 0, maxMark: 1, feedback: 'Not named.' },
  ],
};
const improved = (words: string) => ({ text: words, keyChanges: ['Named a second purpose'] });

test('the mark is shown while the improved answer is still being written', async ({ page }) => {
  test.setTimeout(90_000);
  const ai = await controlAiStream(page);
  await openWorkspace(page, 'admin');
  await page.locator('textarea').first().fill(MARKED_ANSWER);
  await page.getByRole('button', { name: EVALUATE_BUTTON }).click();

  const wait = page.locator('.ai-wait-card');
  const status = wait.getByRole('status');
  await expect(status).toContainText('The marker is reading your response');

  await ai.send({ type: 'stage', stage: 'writing', criteria: 2 });
  await expect(status).toContainText('Writing your feedback');
  await expect(wait).toContainText('2 criteria marked so far');

  await ai.send({ type: 'marking', text: JSON.stringify(marking) });
  await ai.send({ type: 'stage', stage: 'rewriting', words: 24 });
  await expect(status).toContainText(/You got 1 out of \d/);
  await expect(status).toContainText('Writing your improved answer');
  await expect(wait).toContainText('24 words so far');
  await expect(wait).toContainText(marking.quickTip);

  // The whole answer: the comparison opens first, as it always has.
  await ai.finish({ ...marking, revisedAnswer: improved(`${MARKED_ANSWER} It tells a story.`) });
  const carryOn = page.getByRole('button', { name: /See my full feedback/i });
  await expect(carryOn).toBeVisible({ timeout: 20_000 });
  await carryOn.click();

  // "Regenerate" is the same kind of wait, inside the report's own card.
  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  await expect(status).toContainText('Working out the edits that earn it');
  await ai.send({ type: 'stage', stage: 'writing', words: 16 });
  await expect(status).toContainText('Writing your improved answer');
  await expect(wait).toContainText('16 words so far');
  await ai.finish(improved(`${MARKED_ANSWER} It also simplifies a hard idea.`));
  await expect(wait).toHaveCount(0);
});
