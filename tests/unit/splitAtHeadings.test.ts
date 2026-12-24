import { describe, it, expect } from 'vitest';
import { splitAtHeadings } from '../../utils/splitAtHeadings';

const TEXT = `Biology Year 12
Contents: Module 5: Heredity, Module 6: Genetic change

## Module 5: Heredity
Inquiry question: How does reproduction ensure continuity?
- explain the mechanisms of reproduction

## Module 6: Genetic change
Inquiry question: How do mutations arise?
- explain how a range of mutagens operate
`;

describe('splitAtHeadings', () => {
  it('cuts the text itself, with each heading and nothing lost', () => {
    const topics = splitAtHeadings(TEXT, [
      { name: 'Heredity', startsWith: 'Module 5: Heredity Inquiry question: How does' },
      { name: 'Genetic change', startsWith: 'Module 6: Genetic change Inquiry question: How do' },
    ]);
    expect(topics?.map((t) => t.name)).toEqual(['Heredity', 'Genetic change']);
    expect(topics?.[1].content).toMatch(/^## Module 6: Genetic change\n[\s\S]*mutagens operate$/);
    expect(topics?.map((t) => t.content).join('\n\n')).toBe(TEXT.trim());
  });

  it('places a copy that lost its bullets, or went wrong after a unique start', () => {
    const topics = splitAtHeadings('# Networks\n• describe a LAN\n\n# Data\n• explain a key', [
      { name: 'Networks', startsWith: 'Networks describe a LAN' },
      { name: 'Data', startsWith: 'Data explain a primary key in a table' },
    ]);
    expect(topics?.map((t) => t.content)).toEqual([
      '# Networks\n• describe a LAN',
      '# Data\n• explain a key',
    ]);
  });

  it('refuses a heading that is in the text twice', () => {
    expect(splitAtHeadings(TEXT, [{ name: 'Heredity', startsWith: 'Module 5: Heredity' }])).toBe(
      null
    );
  });

  it('refuses words that are not there, and topics out of order', () => {
    expect(splitAtHeadings(TEXT, [{ name: 'X', startsWith: 'Module 9: Disorders of' }])).toBe(null);
    expect(splitAtHeadings(TEXT, [{ name: 'X', startsWith: ' ' }])).toBe(null);
    expect(
      splitAtHeadings(TEXT, [
        { name: 'B', startsWith: 'Module 6: Genetic change Inquiry' },
        { name: 'A', startsWith: 'Module 5: Heredity Inquiry' },
      ])
    ).toBe(null);
  });
});
