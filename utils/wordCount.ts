/** "1 word", "42 words": a response's length, said to the student. */
export const wordCountLabel = (text: string): string => {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return `${words} ${words === 1 ? 'word' : 'words'}`;
};
