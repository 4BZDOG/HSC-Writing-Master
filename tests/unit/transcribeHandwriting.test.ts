import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The transcription call is a `handwritingUpload` request: Gemini, pinned,
 * tagged with the feature so the server can gate it. The provider is mocked
 * below the service, so nothing here reaches the real API.
 */
const generateContentWithRetry = vi.fn();

vi.mock('../../services/aiCore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/aiCore')>();
  return { ...actual, generateContentWithRetry: (req: unknown) => generateContentWithRetry(req) };
});

import { transcribeHandwriting } from '../../services/geminiService';
import { HANDWRITING_MODEL } from '../../utils/handwritingLimits';

const parts = [{ inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } }];

const reply = (body: unknown) => ({ text: JSON.stringify(body) });

beforeEach(() => {
  generateContentWithRetry.mockReset();
});

describe('transcribeHandwriting', () => {
  it('builds a pinned Gemini request tagged handwritingUpload, with the pages as inline parts', async () => {
    generateContentWithRetry.mockResolvedValue(reply({ text: 'x', illegibleCount: 0, notes: [] }));

    await transcribeHandwriting(parts, { questionText: 'Describe the water cycle.' });

    const request = generateContentWithRetry.mock.calls[0][0];
    expect(request.provider).toBe('gemini');
    expect(request.model).toBe(HANDWRITING_MODEL);
    expect(request.__feature).toBe('handwritingUpload');
    expect(request.contents.parts.slice(1)).toEqual(parts);
    expect(request.contents.parts[0].text).toMatch(/do NOT correct spelling/);
    expect(request.contents.parts[0].text).toMatch(/Describe the water cycle/);
    expect(request.config.responseMimeType).toBe('application/json');
    expect(request.config.maxOutputTokens).toBe(8192);
  });

  it('asks for paragraph breaks in prose and exact layout in code', async () => {
    generateContentWithRetry.mockResolvedValue(reply({ text: 'x', illegibleCount: 0, notes: [] }));

    await transcribeHandwriting(parts, { codeMode: true });

    const instruction = generateContentWithRetry.mock.calls[0][0].contents.parts[0].text;
    expect(instruction).toMatch(/keep indentation and line breaks exactly/i);
    expect(instruction).not.toMatch(/Join the lines of each paragraph/);
  });

  it('tells the model to drop the page line ends and join each paragraph into one line', async () => {
    generateContentWithRetry.mockResolvedValue(reply({ text: 'x', illegibleCount: 0, notes: [] }));

    await transcribeHandwriting(parts);

    const instruction = generateContentWithRetry.mock.calls[0][0].contents.parts[0].text;
    expect(instruction).toMatch(/Do not copy where the lines end on the page/);
    expect(instruction).toMatch(/Join the lines of each paragraph into one line/);
    expect(instruction).toMatch(/only where the student did/);
    expect(instruction).toMatch(/Keep dot points and numbered items as separate lines/);
    expect(instruction).toMatch(/join it with no hyphen, unless it is a genuinely hyphenated word/);
    expect(instruction).not.toMatch(/Keep paragraph breaks/);
  });

  it('tells the model to read only the answer lines of a printed writing-prompt sheet', async () => {
    generateContentWithRetry.mockResolvedValue(reply({ text: 'x', illegibleCount: 0, notes: [] }));

    await transcribeHandwriting(parts, { questionText: 'Describe the water cycle.' });

    const instruction = generateContentWithRetry.mock.calls[0][0].contents.parts[0].text;
    // The printed labels the exporter draws (pdf/exportWritingPrompt.ts) are the ones to leave out.
    for (const printed of [
      'WRITING PROMPT',
      'verb and marks line',
      'Name, Class and Date',
      'SCENARIO',
      '"Full-mark answer" line',
      'ANSWER',
      'footer',
    ]) {
      expect(instruction, printed).toMatch(
        new RegExp(printed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      );
    }
    expect(instruction).toMatch(/Transcribe only the handwriting on the ANSWER lines/);
    expect(instruction).toMatch(/A page that is not such a sheet is transcribed in full/);
    expect(instruction).toMatch(/Read the answer lines of the printed sheet only\./);
  });

  it('gives the transcription a small thinking budget, as a copy job needs', async () => {
    generateContentWithRetry.mockResolvedValue(reply({ text: 'x', illegibleCount: 0, notes: [] }));

    await transcribeHandwriting(parts);

    const request = generateContentWithRetry.mock.calls[0][0];
    expect(request.config.thinkingConfig).toEqual({ thinkingBudget: 512 });
  });

  it('parses the reply and normalises line endings and surrounding space', async () => {
    generateContentWithRetry.mockResolvedValue(
      reply({
        text: '  Water evaporates.\r\n\r\nIt condenses.  ',
        illegibleCount: 2,
        notes: [' Page 2 is cut off. ', ''],
      })
    );

    const result = await transcribeHandwriting(parts);

    expect(result).toEqual({
      text: 'Water evaporates.\n\nIt condenses.',
      illegibleCount: 2,
      notes: ['Page 2 is cut off.'],
    });
  });

  it('defaults a missing notes list, and an unreadable count, rather than losing the words', async () => {
    generateContentWithRetry.mockResolvedValue(
      reply({ text: 'Recovered.', illegibleCount: 'many' })
    );

    const result = await transcribeHandwriting(parts);

    expect(result.text).toBe('Recovered.');
    expect(result.illegibleCount).toBe(0);
    expect(result.notes).toEqual([]);
  });

  it('throws a readable error when the reply is not JSON', async () => {
    generateContentWithRetry.mockResolvedValue({ text: 'not json at all' });
    await expect(transcribeHandwriting(parts)).rejects.toThrow(/could not be read/);
  });

  it('throws when the reply has no text field', async () => {
    generateContentWithRetry.mockResolvedValue(reply({ notes: [] }));
    await expect(transcribeHandwriting(parts)).rejects.toThrow();
  });
});
