/** A byte-order mark. Excel reads a CSV as UTF-8 only when the file starts with one. */
export const CSV_BOM = '\uFEFF';

/**
 * One CSV cell. Text a spreadsheet would read as a formula is prefixed with an
 * apostrophe, since names and answers come from people's own typing.
 */
export const csvCell = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
