/**
 * Whether the student is writing, as a class on <body>: the response has focus.
 *
 * The background aurora holds still for as long as it is set (see `.aurora` in index.css).
 * The editor sets it, and clears it on blur and on unmount: a focused element that is removed
 * does not send a blur in every browser.
 */
export const setWriting = (writing: boolean): void => {
  document.body.classList.toggle('is-writing', writing);
};
