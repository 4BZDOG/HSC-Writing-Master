import { describe, it, expect } from 'vitest';
import { splitQuestionStem } from '../../utils/questionStem';

describe('splitQuestionStem', () => {
  it('keeps a one-line stem as all head', () => {
    expect(splitQuestionStem('  Assess the impact of cloud computing.  ')).toEqual({
      head: 'Assess the impact of cloud computing.',
      body: null,
    });
  });

  it('keeps a plain two-line stem as all head, because the second line may be the instruction', () => {
    const question = 'A cell in WasteUnits is empty.\nDescribe an error that could follow.';
    expect(splitQuestionStem(question)).toEqual({ head: question, body: null });
  });

  it.each([
    ['a bullet', '• first input\n• second input'],
    ['an en dash', '– first input\n– second input'],
    ['a hyphen', '- first input\n- second input'],
    ['a numbered item', '1. first input\n2. second input'],
  ])('splits off a %s list as body beneath the ask', (_label, list) => {
    expect(splitQuestionStem(`Write a report.\n${list}`)).toEqual({
      head: 'Write a report.',
      body: list,
    });
  });

  it('keeps a stem that opens with a code fence as all head', () => {
    const question = '```python\nx = 1\n```\nWhat does this print?';
    expect(splitQuestionStem(question)).toEqual({ head: question, body: null });
  });

  it('splits off a table as body beneath the ask', () => {
    const table = '| Word | Count |\n|------|-------|\n| cat  | 3     |';
    expect(splitQuestionStem(`Complete the table.\n${table}`)).toEqual({
      head: 'Complete the table.',
      body: table,
    });
  });

  it('drops the blank lines between the ask and the body', () => {
    expect(splitQuestionStem('Ask.\n\n\n- one\n- two')).toEqual({
      head: 'Ask.',
      body: '- one\n- two',
    });
  });

  it('keeps the indentation of the body', () => {
    const body = '- item\n    indented line\n  more';
    expect(splitQuestionStem(`Ask.\n${body}`)).toEqual({ head: 'Ask.', body });
  });
});
