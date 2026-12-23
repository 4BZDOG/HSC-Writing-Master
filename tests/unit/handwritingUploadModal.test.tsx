import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const transcribeHandwriting = vi.fn();
vi.mock('../../services/geminiService', () => ({
  transcribeHandwriting: (...args: unknown[]) => transcribeHandwriting(...args),
}));

const prepareHandwritingParts = vi.fn();
vi.mock('../../services/handwritingService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/handwritingService')>();
  return {
    ...actual,
    prepareHandwritingParts: (...args: unknown[]) => prepareHandwritingParts(...args),
  };
});

const requestUpgrade = vi.fn();
vi.mock('../../services/entitlements', () => ({
  requestUpgrade: (...args: unknown[]) => requestUpgrade(...args),
  isFeatureLocked: () => false,
}));

import HandwritingUploadModal from '../../components/HandwritingUploadModal';
import { FeatureLockedError, QuotaExceededError } from '../../services/aiCore';
import { _resetQuotaListeners, observeQuota } from '../../services/quotaNotifier';
import { getModelByProviderModel } from '../../services/aiModels';
import { HANDWRITING_MODEL } from '../../utils/handwritingLimits';

/**
 * The transcription is the student's own handwriting, so the review step is
 * where it becomes their response. These pin what each choice writes, and what
 * a 402 does, with the service mocked at the edge.
 */

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  _resetQuotaListeners();
});

beforeEach(() => {
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() })
  );
  prepareHandwritingParts.mockResolvedValue([
    { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
  ]);
});

const page = (name = 'page1.png') => new File([new Uint8Array(8)], name, { type: 'image/png' });

const renderModal = (props: Partial<React.ComponentProps<typeof HandwritingUploadModal>> = {}) => {
  const onApply = vi.fn();
  const onClose = vi.fn();
  render(
    <HandwritingUploadModal
      initialFiles={[page()]}
      value=""
      onApply={onApply}
      onClose={onClose}
      {...props}
    />
  );
  return { onApply, onClose };
};

const transcribe = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Transcribe' }));
  await waitFor(() => expect(screen.getByLabelText('Transcribed text')).toBeTruthy());
};

describe('HandwritingUploadModal', () => {
  it('opens on the choose step with the dropped pages listed, and says how to photograph them', () => {
    renderModal();
    expect(screen.getByRole('dialog', { name: 'Handwritten answer' })).toBeTruthy();
    expect(screen.getByText('page1.png')).toBeTruthy();
    expect(screen.getByText(/Photograph each page flat, in good light/)).toBeTruthy();
  });

  it('tells a student with a printed prompt sheet to upload it as it is', () => {
    renderModal();
    expect(
      screen.getByText(
        /Printed a writing prompt\? Upload the sheet as it is\. Only the handwriting on its answer lines is read/
      )
    ).toBeTruthy();
  });

  it('refuses an unsupported file inline and does not list it', () => {
    renderModal({ initialFiles: [] });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const doc = new File(['x'], 'essay.docx', { type: 'application/msword' });
    fireEvent.change(input, { target: { files: [doc] } });
    expect(screen.getByRole('alert').textContent).toMatch(/essay\.docx/);
    expect(screen.queryByText('essay.docx')).toBeNull();
  });

  it('is closed with Escape', () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('replaces an empty response with the transcription', async () => {
    transcribeHandwriting.mockResolvedValue({
      text: 'Water evaporates.',
      illegibleCount: 0,
      notes: [],
    });
    const { onApply, onClose } = renderModal({ value: '' });

    await transcribe();
    fireEvent.click(screen.getByRole('button', { name: 'Use this text' }));

    expect(onApply).toHaveBeenCalledWith('Water evaporates.');
    expect(onClose).toHaveBeenCalled();
  });

  it('offers Replace and Add to the end when there is a response, and writes each correctly', async () => {
    transcribeHandwriting.mockResolvedValue({ text: 'Second part.', illegibleCount: 0, notes: [] });
    const { onApply } = renderModal({ value: 'First part.' });

    await transcribe();
    fireEvent.click(screen.getByRole('button', { name: 'Add to the end' }));
    expect(onApply).toHaveBeenLastCalledWith('First part.\n\nSecond part.');

    cleanup();
    vi.clearAllMocks();
    transcribeHandwriting.mockResolvedValue({ text: 'Second part.', illegibleCount: 0, notes: [] });
    const again = renderModal({ value: 'First part.' });
    await transcribe();
    fireEvent.click(screen.getByRole('button', { name: 'Replace my response' }));
    expect(again.onApply).toHaveBeenLastCalledWith('Second part.');
  });

  it('lets the student fix the transcription before it is used', async () => {
    transcribeHandwriting.mockResolvedValue({
      text: 'Wter evaporates.',
      illegibleCount: 0,
      notes: [],
    });
    const { onApply } = renderModal({ value: '' });

    await transcribe();
    fireEvent.change(screen.getByLabelText('Transcribed text'), {
      target: { value: 'Water evaporates.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use this text' }));

    expect(onApply).toHaveBeenCalledWith('Water evaporates.');
  });

  it('says how many [illegible] words to fix, and shows the notes', async () => {
    transcribeHandwriting.mockResolvedValue({
      text: 'The [illegible] cycle.',
      illegibleCount: 2,
      notes: ['Page 2 is cut off.'],
    });
    renderModal({ value: '' });

    await transcribe();

    expect(screen.getByText(/2 words could not be read/)).toBeTruthy();
    expect(screen.getByText('Page 2 is cut off.')).toBeTruthy();
  });

  it('shows the page beside the transcription, so the words can be checked against it', async () => {
    transcribeHandwriting.mockResolvedValue({ text: 'Plain words.', illegibleCount: 0, notes: [] });
    renderModal({ initialFiles: [page('one.png')] });

    await transcribe();

    expect(screen.getByRole('img', { name: 'Page 1, as you wrote it' })).toBeTruthy();
  });

  it('goes to each [illegible] in turn, wrapping back to the first, and stops once none are left', async () => {
    transcribeHandwriting.mockResolvedValue({
      text: 'First [illegible] then [illegible].',
      illegibleCount: 2,
      notes: [],
    });
    renderModal({ value: '' });

    await transcribe();
    const field = screen.getByLabelText('Transcribed text') as HTMLTextAreaElement;
    const find = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Go to next unclear word' }));
    const selected = () => field.value.slice(field.selectionStart, field.selectionEnd);
    const first = field.value.indexOf('[illegible]');
    const second = field.value.indexOf('[illegible]', first + 1);

    find();
    expect(field.selectionStart).toBe(first);
    expect(selected()).toBe('[illegible]');
    find();
    expect(field.selectionStart).toBe(second);
    find();
    expect(field.selectionStart).toBe(first);

    // Once the student has replaced them, there is nothing left to go to.
    fireEvent.change(field, { target: { value: 'First word then word.' } });
    expect(screen.queryByRole('button', { name: 'Go to next unclear word' })).toBeNull();
  });

  it('passes the codeMode flag and the pages to the service', async () => {
    transcribeHandwriting.mockResolvedValue({ text: 'x', illegibleCount: 0, notes: [] });
    renderModal({ codeMode: true });

    await transcribe();

    expect(prepareHandwritingParts).toHaveBeenCalledTimes(1);
    expect(transcribeHandwriting).toHaveBeenCalledWith(expect.any(Array), { codeMode: true });
  });

  it('a 402 from the plan gate opens the upgrade prompt and closes', async () => {
    transcribeHandwriting.mockRejectedValue(
      new FeatureLockedError('Upgrade to use this', 'handwritingUpload', 'plus')
    );
    const { onClose, onApply } = renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Transcribe' }));

    await waitFor(() => expect(requestUpgrade).toHaveBeenCalledWith('handwritingUpload'));
    expect(onClose).toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("shows the server's words for a refused request, and a generic retry for anything else", async () => {
    const refused = Object.assign(
      new Error('Those pages are too large to send. Try fewer pages or a smaller photo.'),
      { status: 413 }
    );
    transcribeHandwriting.mockRejectedValueOnce(refused);
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Transcribe' }));
    expect(await screen.findByText(/too large to send/)).toBeTruthy();

    transcribeHandwriting.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Transcribe' }));
    expect(await screen.findByText(/We could not read those pages/)).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it('Cancel during the read returns to the choose step and discards the late reply', async () => {
    let resolveReply: (v: unknown) => void = () => {};
    transcribeHandwriting.mockReturnValue(new Promise((r) => (resolveReply = r)));
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Transcribe' }));
    await screen.findByRole('heading', { name: 'Transcribing your answer' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Transcribe' })).toBeTruthy();

    resolveReply({ text: 'Late.', illegibleCount: 0, notes: [] });
    await Promise.resolve();
    expect(screen.queryByLabelText('Transcribed text')).toBeNull();
  });

  it('reads the pages under the shared AI wait card, titled for the task, with no results chart', async () => {
    let resolveReply: (v: unknown) => void = () => {};
    transcribeHandwriting.mockReturnValue(new Promise((r) => (resolveReply = r)));
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Transcribe' }));

    expect(await screen.findByRole('heading', { name: 'Transcribing your answer' })).toBeTruthy();
    const label = getModelByProviderModel(HANDWRITING_MODEL)?.label;
    expect(label).toBeTruthy();
    expect(screen.getByText(`Working with ${label}`)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();

    resolveReply({ text: 'Done.', illegibleCount: 0, notes: [] });
    await screen.findByLabelText('Transcribed text');
  });

  it('shows what the pages will cost before anything is sent', () => {
    renderModal();
    expect(screen.getByText('Uses 2 of your daily AI calls')).toBeTruthy();
    expect(transcribeHandwriting).not.toHaveBeenCalled();
  });

  it('counts the pages across files for the cost line', async () => {
    renderModal({ initialFiles: [page('a.png'), page('b.png'), page('c.png')] });
    expect(await screen.findByText('Uses 4 of your daily AI calls')).toBeTruthy();
  });

  it('stops adding files at the file limit, and disables Choose files there', () => {
    const five = Array.from({ length: 5 }, (_, i) => page(`p${i}.png`));
    renderModal({ initialFiles: five });
    expect(
      (screen.getByRole('button', { name: 'Choose files' }) as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it('refuses a file over the file limit inline, and does not list it', () => {
    const five = Array.from({ length: 5 }, (_, i) => page(`p${i}.png`));
    renderModal({ initialFiles: five });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [page('extra.png')] } });
    expect(screen.getByRole('alert').textContent).toMatch(/extra\.png was not added/);
    expect(screen.queryByText('extra.png')).toBeNull();
  });

  it('refuses more than the page cap inline and disables Transcribe', async () => {
    // A PDF with eleven page objects: the page cap, with one file, under the file limit.
    const pdf = new File(
      [
        '%PDF-1.4\n1 0 obj << /Type /Pages /Count 11 >> endobj\n' +
          Array.from({ length: 11 }, (_, i) => `${i + 2} 0 obj << /Type /Page >> endobj\n`).join(
            ''
          ),
      ],
      'answer.pdf',
      { type: 'application/pdf' }
    );
    renderModal({ initialFiles: [pdf] });

    expect(await screen.findByText('Uses 12 of your daily AI calls')).toBeTruthy();
    expect(
      screen.getByText(
        'You can send up to 10 pages at once. Split a longer answer into two uploads.'
      )
    ).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Transcribe' }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('says so and disables Transcribe when the pages need more calls than are left today', () => {
    observeQuota({ used: 29, limit: 30 });
    renderModal({ initialFiles: [page('a.png'), page('b.png')] });

    expect(screen.getByText('Uses 3 of your daily AI calls')).toBeTruthy();
    expect(screen.getByText(/need 3 AI calls, and you have 1 left/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Transcribe' }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('keeps Transcribe enabled when the pages fit the calls left', () => {
    observeQuota({ used: 20, limit: 30 });
    renderModal();
    expect((screen.getByRole('button', { name: 'Transcribe' }) as HTMLButtonElement).disabled).toBe(
      false
    );
  });

  it('a 429 for the daily allowance says the student has no calls left, not a generic retry', async () => {
    transcribeHandwriting.mockRejectedValueOnce(
      new QuotaExceededError('Daily AI limit reached (30/30 calls used today).')
    );
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Transcribe' }));
    expect(await screen.findByText(/not have enough AI calls left today/)).toBeTruthy();
    expect(screen.queryByText(/We could not read those pages/)).toBeNull();
  });

  it('applies the paragraph reflow to the transcription before review', async () => {
    transcribeHandwriting.mockResolvedValue({
      text: 'Water evaporates from\nthe surface of the\nocean.\n\nIt condenses.',
      illegibleCount: 0,
      notes: [],
    });
    renderModal({ value: '' });

    await transcribe();

    expect(screen.getByLabelText('Transcribed text')).toHaveProperty(
      'value',
      'Water evaporates from the surface of the ocean.\n\nIt condenses.'
    );
  });

  it('leaves the line breaks of code exactly as the model returned them', async () => {
    transcribeHandwriting.mockResolvedValue({
      text: 'for i in x:\n    print(i)',
      illegibleCount: 0,
      notes: [],
    });
    renderModal({ value: '', codeMode: true });

    await transcribe();

    expect(screen.getByLabelText('Transcribed text')).toHaveProperty(
      'value',
      'for i in x:\n    print(i)'
    );
  });
});
