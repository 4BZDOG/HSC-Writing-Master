import { fireEvent, screen, within } from '@testing-library/react';

/**
 * The Content Audit Studio keeps two actions on its bar, Check Quality and Fix, and the rest in
 * More. An item reads "Marking Guides 1", so a test can ask for it with its count or without.
 */
export const moreItem = (label: string, count?: number): HTMLButtonElement => {
  const trigger = screen.getByRole('button', { name: /^more$/i });
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
  const items = within(screen.getByRole('dialog', { name: /more actions/i })).getAllByRole(
    'button'
  ) as HTMLButtonElement[];
  const wanted = count === undefined ? label : `${label}${count}`;
  const found = items.find((item) =>
    count === undefined
      ? item.textContent?.replace(/\d+$/, '') === wanted
      : item.textContent === wanted
  );
  if (!found)
    throw new Error(
      `No "${wanted}" in More. It has: ${items.map((i) => i.textContent).join(', ')}`
    );
  return found;
};

/** The Fix button, whose count is how many of the ticked rows it would change. */
export const fixButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: /^fix \(\d+\)$/i }) as HTMLButtonElement;

// FileReader and the preview's paint yield are asynchronous. Restrict polling
// to this dialog so a full curriculum tree doesn't starve the file callbacks.
export function uploadStudioFile(file: File, name: string | RegExp) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const dialog = within(input.closest<HTMLElement>('[role="dialog"]')!);
  fireEvent.change(input, { target: { files: [file] } });
  return dialog.findByRole('button', { name }, { timeout: 5000 });
}
