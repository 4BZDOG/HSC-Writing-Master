import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import Editor from '../../components/Editor';
import { PromptVerb } from '../../types';

/**
 * The handwritten-answer upload enters through the writing card: a toolbar
 * button, and a photo or PDF dropped on the card. Text dropped or pasted is
 * still refused. The dialog itself is covered in handwritingUploadModal.test.tsx,
 * so it is stubbed here, and the lazy import is exercised through it.
 */

const isFeatureLocked = vi.fn((_feature: string) => false);
const requestUpgrade = vi.fn();
vi.mock('../../services/entitlements', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/entitlements')>();
  return {
    ...actual,
    isFeatureLocked: (feature: string) => isFeatureLocked(feature),
    requestUpgrade: (feature: string) => requestUpgrade(feature),
  };
});

vi.mock('../../components/HandwritingUploadModal', () => ({
  default: (props: { initialFiles?: File[] }) => (
    <div role="dialog" aria-label="Handwritten answer">
      stub:{(props.initialFiles ?? []).map((f) => f.name).join(',')}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  isFeatureLocked.mockImplementation(() => false);
});

const renderEditor = (props: Partial<React.ComponentProps<typeof Editor>> = {}) =>
  render(
    <Editor
      value=""
      onChange={vi.fn()}
      verb={'DESCRIBE' as PromptVerb}
      writingMode="coach"
      placeholder="Draft your Describe response here..."
      {...props}
    />
  );

const surface = () => screen.getByPlaceholderText(/draft your/i);
const UPLOAD_NAME = /upload a photo or PDF of a handwritten answer/i;
const uploadButton = () => screen.getByRole('button', { name: UPLOAD_NAME });
const photo = () => new File(['x'], 'page.jpg', { type: 'image/jpeg' });

describe('handwritten answer upload on the writing card', () => {
  it('offers a free user the feature on the empty page, with the Plus chip, and no toolbar button', () => {
    isFeatureLocked.mockImplementation((f: string) => f === 'handwritingUpload');
    renderEditor();

    expect(screen.queryByRole('button', { name: UPLOAD_NAME })).toBeNull();
    const offer = screen.getByRole('button', { name: /wrote it by hand/i });
    expect(offer.textContent).toMatch(/Plus|Coming soon/);
    fireEvent.click(offer);

    expect(requestUpgrade).toHaveBeenCalledWith('handwritingUpload');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('takes the offer off the page once the student has written something', () => {
    renderEditor({ value: 'My answer' });
    expect(screen.queryByRole('button', { name: /wrote it by hand/i })).toBeNull();
    expect(uploadButton()).toBeTruthy();
  });

  it('opens the dialog from the button for a plan that includes it', async () => {
    renderEditor();

    fireEvent.click(uploadButton());

    expect(await screen.findByRole('dialog', { name: 'Handwritten answer' })).toBeTruthy();
    expect(requestUpgrade).not.toHaveBeenCalled();
  });

  it('stays in place but is disabled while the editor is disabled', () => {
    renderEditor({ disabled: true });
    expect((uploadButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('opens the dialog with an image pasted from the clipboard, even where paste is refused', async () => {
    renderEditor({ blockPaste: true });
    fireEvent.paste(surface(), {
      clipboardData: { files: [photo()], types: ['Files'], getData: () => '' },
    });
    expect(await screen.findByText('stub:page.jpg')).toBeTruthy();
  });

  it('opens the dialog with a photo dropped on the writing surface', async () => {
    renderEditor();

    const event = fireEvent.drop(surface(), {
      dataTransfer: { files: [photo()], types: ['Files'], getData: () => '' },
    });

    expect(event).toBe(false);
    expect(await screen.findByRole('dialog', { name: 'Handwritten answer' })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toMatch(/page\.jpg/);
  });

  it('routes a file dropped elsewhere on the card to the same dialog', async () => {
    const { container } = renderEditor();
    const card = container.firstElementChild as HTMLElement;

    fireEvent.drop(card, {
      dataTransfer: { files: [photo()], types: ['Files'], getData: () => '' },
    });

    expect(await screen.findByRole('dialog', { name: 'Handwritten answer' })).toBeTruthy();
  });

  it('sends a file drop to the upgrade prompt for a free user, and opens nothing', () => {
    isFeatureLocked.mockImplementation((f: string) => f === 'handwritingUpload');
    renderEditor();

    fireEvent.drop(surface(), {
      dataTransfer: { files: [photo()], types: ['Files'], getData: () => '' },
    });

    expect(requestUpgrade).toHaveBeenCalledWith('handwritingUpload');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('still refuses dropped text, with the existing notice, and opens nothing', () => {
    renderEditor({ blockPaste: true });

    const event = fireEvent.drop(surface(), {
      dataTransfer: { getData: () => 'a borrowed paragraph', types: ['text/plain'] },
    });

    expect(event).toBe(false);
    expect(screen.getByRole('status').textContent).toMatch(/own words/i);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the drop cue while a file is dragged over the card, and clears it when the drag leaves', () => {
    const { container } = renderEditor();
    const card = container.firstElementChild as HTMLElement;
    const dataTransfer = { files: [], types: ['Files'], getData: () => '' };

    fireEvent.dragEnter(card, { dataTransfer });
    expect(screen.getByText(/Drop a photo or PDF of your handwritten answer/)).toBeTruthy();

    fireEvent.dragLeave(card, { dataTransfer });
    expect(screen.queryByText(/Drop a photo or PDF/)).toBeNull();
  });

  it('ignores a text drag for the drop cue', () => {
    const { container } = renderEditor();
    const card = container.firstElementChild as HTMLElement;

    fireEvent.dragEnter(card, {
      dataTransfer: { files: [], types: ['text/plain'], getData: () => '' },
    });

    expect(screen.queryByText(/Drop a photo or PDF/)).toBeNull();
  });
});
