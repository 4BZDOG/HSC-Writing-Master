import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { Course, Prompt, SampleAnswer } from '../../types';
import { isAnsweredOnOwnText } from '../../utils/pastHscUtils';
import { promptToRow, sampleAnswerToRow } from '../../services/contributionService';

/**
 * A past HSC question keeps the paper's front matter (paper, section, marks, time,
 * the prescribed text a part is set on) beside the question, and its scenario holds
 * only what the student reads to answer. Parts the paper sets once per text with the
 * same wording are one question on "a text you have studied".
 */

const course = (file: string): Course =>
  JSON.parse(readFileSync(join(process.cwd(), 'public/courseData', file), 'utf8'))[0];

const pastQuestions = (c: Course): Prompt[] =>
  c.topics.flatMap((t) =>
    t.subTopics.flatMap((st) => st.dotPoints.flatMap((dp) => dp.prompts.filter((p) => p.isPastHSC)))
  );

const ENGLISH = ['HSCEnglishStandard.json', 'HSCEnglishAdvanced.json'];

describe('English past questions in the seed', () => {
  for (const file of ENGLISH) {
    const questions = pastQuestions(course(file));

    it(`${file}: every question carries its paper and section`, () => {
      expect(questions.length).toBeGreaterThan(0);
      for (const p of questions) {
        expect(p.hscSection, p.id).toMatch(/^Paper [12], Section [IV]+ — /);
        expect(p.hscSection, p.id).not.toMatch(/Question \d/);
      }
    });

    it(`${file}: no scenario opens with front matter or lists the prescribed texts`, () => {
      for (const p of questions) {
        const scenario = p.scenario ?? '';
        expect(scenario, p.id).not.toMatch(/^(Paper \d|Section [IV]+)/);
        expect(scenario, p.id).not.toMatch(/prescribed (texts|poems)[^.]{0,40} are:/);
        expect(scenario, p.id).not.toMatch(/Question \d+(\([a-z]\))? — /);
      }
    });
  }

  // Every set the paper asks once for each prescribed text is one question here,
  // whether the paper sets it as parts or as separate questions, and whether each
  // text keeps the same wording or has its own concept, view or feature.
  const COMBINED: Record<string, string[]> = {
    'HSCEnglishStandard.json': [
      '2019 1–6',
      '2019 6(a)–(n)',
      '2020 2–7',
      '2021 2(a)–(i)',
      '2022 6(a)–(n)',
      '2024 1(a)–(k)',
    ],
    'HSCEnglishAdvanced.json': [
      '2019 2–8',
      '2019 6(a)–(n)',
      '2022 2(a)–(l)',
      '2022 6(a)–(n)',
      '2025 1(a)–(g)',
    ],
  };

  for (const file of ENGLISH) {
    const questions = pastQuestions(course(file));
    const combined = questions.filter(isAnsweredOnOwnText);

    it(`${file}: holds each set asked once per text as one question`, () => {
      expect(combined.map((p) => `${p.hscYear} ${p.hscQuestionNumber}`).sort()).toEqual(
        COMBINED[file]
      );
    });

    it(`${file}: asks each combined question of any text, and names the text of every exemplar`, () => {
      for (const p of combined) {
        // Worded for any text the student has studied, not only the paper's list:
        // their school may set another text, or the list may have changed since.
        expect(p.question, p.id).toMatch(/texts? you have studied/);
        expect(p.question, p.id).not.toMatch(/prescribed/);
        expect(p.hscText, p.id).toBeUndefined();
        const answers = p.sampleAnswers ?? [];
        expect(answers.length, p.id).toBeGreaterThan(3);
        for (const a of answers) expect(a.prescribedText, a.id).toBeTruthy();
        // Each text keeps its full set, so a student finds a ladder on their own text.
        const perText = new Map<string, number>();
        for (const a of answers)
          perText.set(a.prescribedText!, (perText.get(a.prescribedText!) ?? 0) + 1);
        expect(new Set(perText.values()), p.id).toEqual(new Set([3]));
      }
    });

    it(`${file}: leaves no part of a combined question behind as a question of its own`, () => {
      const combinedNumbers = new Set(
        combined.flatMap((p) => {
          const number = p.hscQuestionNumber!;
          const range = /^(\d+)\s*[–-]\s*(\d+)$/.exec(number);
          if (range) {
            const out: string[] = [];
            for (let n = Number(range[1]); n <= Number(range[2]); n++)
              out.push(`${p.hscYear} ${p.hscSection} ${n}`);
            return out;
          }
          const [base] = number.split('(');
          return [...number.matchAll(/\(([a-z])\)|([a-z])\)/g)].map(
            (m) => `${p.hscYear} ${p.hscSection} ${base}(${m[1] ?? m[2]})`
          );
        })
      );
      const leftovers = questions.filter((p) =>
        combinedNumbers.has(`${p.hscYear} ${p.hscSection} ${p.hscQuestionNumber}`)
      );
      expect(leftovers.map((p) => p.id)).toEqual([]);
    });
  }

  it('lists what each text is asked about where the wording differs by text', () => {
    // The question names "the concept you have chosen for it" and the like; the
    // scenario says what the paper set for each text, and what to do for a text it
    // does not list.
    const differing = ENGLISH.flatMap((file) =>
      pastQuestions(course(file)).filter(
        (p) => isAnsweredOnOwnText(p) && /you have chosen|set for that form/.test(p.question)
      )
    );
    expect(differing.length).toBe(8);
    for (const p of differing) {
      const [lead] = (p.scenario ?? '').split('\n');
      expect(lead, p.id).toMatch(/for any other (text|pair)|the form of the text you studied/);
      const lines = (p.scenario ?? '').split('\n').filter((l) => l.startsWith('- '));
      const texts = new Set((p.sampleAnswers ?? []).map((a) => a.prescribedText));
      // One line for each text (or pair of texts) the paper set it on.
      expect(lines.length, p.id).toBe(texts.size);
    }
  });
});

describe('Business Studies, Geography and Biology past questions', () => {
  // As each paper's cover prints it: the section, its marks, the choice when there is
  // one, and the time. These papers have one paper and untitled sections.
  const HEADING =
    /^Section (II|III|IV) \(\d+ marks\)\. (Attempt [^.]+\. )?Allow about [^.]+ for this section\.$/;

  for (const file of ['HSCBusinessStudies.json', 'HSCGeography.json', 'HSCBiology.json']) {
    it(`${file}: every question carries its section heading`, () => {
      const questions = pastQuestions(course(file));
      expect(questions.length).toBeGreaterThan(0);
      for (const p of questions) expect(p.hscSection, p.id).toMatch(HEADING);
    });
  }

  it('puts the Business Studies choice questions in Section IV, and only them', () => {
    for (const p of pastQuestions(course('HSCBusinessStudies.json'))) {
      const number = parseInt(p.hscQuestionNumber ?? '', 10);
      // 2015 and 2016 had five Section II questions and the report at 26,
      // so their essay choices are 27 and 28; from 2017 they are 26 and 27.
      const firstChoice = (p.hscYear ?? 0) <= 2016 ? 27 : 26;
      expect(p.hscSection!.startsWith('Section IV'), p.id).toBe(number >= firstChoice);
    }
  });
});

describe('isAnsweredOnOwnText', () => {
  const past = (hscQuestionNumber: string, hscText?: string) =>
    ({ isPastHSC: true, hscQuestionNumber, hscText }) as Prompt;

  it('is true for a range or list of parts with no text named', () => {
    expect(isAnsweredOnOwnText(past('6(a)–(n)'))).toBe(true);
    expect(isAnsweredOnOwnText(past('1(a), (b), (d), (j)'))).toBe(true);
  });

  it('is true for a run of whole questions set once per text', () => {
    expect(isAnsweredOnOwnText(past('2–8'))).toBe(true);
    expect(isAnsweredOnOwnText(past('1-6'))).toBe(true);
    expect(isAnsweredOnOwnText(past('2–8', 'Prose fiction — Emma'))).toBe(false);
  });

  it('is false for a single part, a part set on a named text, or a practice question', () => {
    expect(isAnsweredOnOwnText(past('23(a)'))).toBe(false);
    expect(isAnsweredOnOwnText(past('6'))).toBe(false);
    expect(isAnsweredOnOwnText(past('6(a)–(n)', 'Drama — Arthur Miller, The Crucible'))).toBe(
      false
    );
    expect(isAnsweredOnOwnText({ hscQuestionNumber: '6(a)–(n)' } as Prompt)).toBe(false);
  });
});

describe('the front matter in Supabase rows', () => {
  const base = { id: 'p', question: 'Q?', totalMarks: 20, verb: 'DISCUSS' } as Prompt;

  it('sends the section and text when set', () => {
    const row = promptToRow(
      { ...base, isPastHSC: true, hscSection: 'Paper 2, Section I', hscText: 'Drama — X' },
      'd',
      'u',
      'private'
    );
    expect(row.hsc_section).toBe('Paper 2, Section I');
    expect(row.hsc_text).toBe('Drama — X');
  });

  it('leaves the columns out when unset, so a database without them still takes the row', () => {
    const row = promptToRow(base, 'd', 'u', 'private');
    expect('hsc_section' in row).toBe(false);
    expect('hsc_text' in row).toBe(false);
    const answer = { id: 'a', band: 5, mark: 20, answer: 'x', source: 'AI' } as SampleAnswer;
    expect('prescribed_text' in sampleAnswerToRow(answer, 'p', 'u', 'private')).toBe(false);
    expect(
      sampleAnswerToRow({ ...answer, prescribedText: 'The Crucible' }, 'p', 'u', 'private')
        .prescribed_text
    ).toBe('The Crucible');
  });
});
