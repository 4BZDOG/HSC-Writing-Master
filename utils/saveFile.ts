/**
 * Hands a file to the browser as a download.
 *
 * The link is revoked a moment later rather than at once: revoking immediately can
 * cancel the download in some browsers, and a tick is enough for it to start.
 */
export const saveTextFile = (fileName: string, text: string, type: string): void => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
