import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import type { Course, SampleAnswer } from '../../types';
import { splitPastHscScenario } from '../../utils/pastHscScenario';
import {
  onText,
  prescribedTextsOf,
  rememberText,
  rememberedTextAmong,
} from '../../utils/prescribedTextChoice';

describe('splitPastHscScenario', () => {
  it('splits context from a stimulus held after it (a table beside its screenshot)', () => {
    const parts = splitPastHscScenario(
      'Below is the Issues table.\n\nStimulus: | JobID | Status |\n| --- | --- |\n| 0001 | Pending |'
    );
    expect(parts.context).toBe('Below is the Issues table.');
    expect(parts.stimulus).toEqual({
      label: 'Stimulus',
      lines: ['| JobID | Status |\n| --- | --- |\n| 0001 | Pending |'],
    });
  });

  it('splits a stimulus held after a single line break, not only a blank line', () => {
    const parts = splitPastHscScenario(
      'The correct position of letters in the alphabet are shown.\nStimulus: Two tables of letter positions.'
    );
    expect(parts.context).toBe('The correct position of letters in the alphabet are shown.');
    expect(parts.stimulus).toEqual({
      label: 'Stimulus',
      lines: ['Two tables of letter positions.'],
    });
  });

  it('gives each stimulus block its own line, with its repeated label stripped', () => {
    const parts = splitPastHscScenario(
      'A company keeps two tables.\nStimulus: Employee table, columns EmpID. Rows: 101.\nStimulus: HR table, columns HrID. Rows: 001.'
    );
    expect(parts.context).toBe('A company keeps two tables.');
    expect(parts.stimulus).toEqual({
      label: 'Stimulus',
      lines: ['Employee table, columns EmpID. Rows: 101.', 'HR table, columns HrID. Rows: 001.'],
    });
  });

  it('keeps a table that spans lines in one stimulus block, with the next block after it', () => {
    const parts = splitPastHscScenario(
      'Below is the table.\nStimulus: | JobID | Status |\n| --- | --- |\n| 0001 | Pending |\nStimulus: Second note.'
    );
    expect(parts.stimulus?.lines).toEqual([
      '| JobID | Status |\n| --- | --- |\n| 0001 | Pending |',
      'Second note.',
    ]);
  });

  it('splits bulleted criteria, one per line, without the bullets', () => {
    const parts = splitPastHscScenario(
      'Your answer will be assessed on how well you:\n• demonstrate historical knowledge and understanding relevant to the question\n• communicate ideas and information logically\n• use historical terms and concepts appropriately.'
    );
    expect(parts.assessedOn).toEqual([
      'demonstrate historical knowledge and understanding relevant to the question',
      'communicate ideas and information logically',
      'use historical terms and concepts appropriately',
    ]);
    expect(parts.context).toBeUndefined();
  });

  it('keeps semicolon-joined criteria as they were', () => {
    const parts = splitPastHscScenario(
      'Your answer will be assessed on how well you: craft language to address the demands of the question; use language appropriate to audience, purpose and form to shape meaning.'
    );
    expect(parts.assessedOn).toEqual([
      'craft language to address the demands of the question',
      'use language appropriate to audience, purpose and form to shape meaning',
    ]);
  });

  it('lifts NESA’s criteria into a list', () => {
    const parts = splitPastHscScenario(
      'Your answer will be assessed on how well you: craft language to address the demands of the question; use language appropriate to audience, purpose and form to shape meaning.'
    );
    expect(parts.assessedOn).toEqual([
      'craft language to address the demands of the question',
      'use language appropriate to audience, purpose and form to shape meaning',
    ]);
    expect(parts.context).toBeUndefined();
  });

  it('keeps an extract’s line breaks and labels it', () => {
    const parts = splitPastHscScenario(
      'Extract: For 2,000 years / The Earth Mother / Nursed her son, Your answer will be assessed on how well you: a; b.'
    );
    expect(parts.stimulus).toEqual({
      label: 'Extract',
      lines: ['For 2,000 years', 'The Earth Mother', 'Nursed her son,'],
    });
    expect(parts.assessedOn).toEqual(['a', 'b']);
  });

  it('separates instructions and the note on the model piece', () => {
    const parts = splitPastHscScenario(
      'Refer to the piece you crafted for part (a). The sample answers below respond to a model part (a) piece. It is a story. Your answer will be assessed on how well you: x.'
    );
    expect(parts.instructions).toEqual(['Refer to the piece you crafted for part (a).']);
    expect(parts.sampleNote).toBe(
      'The sample answers below respond to a model part (a) piece. It is a story.'
    );
    expect(parts.stimulus).toBeUndefined();
  });

  it('leaves a case study as context', () => {
    const scenario = 'A cafe produces quality food and friendly, personalised service.';
    expect(splitPastHscScenario(scenario)).toEqual({
      context: scenario,
      instructions: [],
      assessedOn: [],
    });
  });

  it('moves a whole-line description of the figure out of the context, when there is an image', () => {
    const parts = splitPastHscScenario(
      'The mosaic is shown below.\n[Figure: Mosaic from Pompeii showing a battle.]\nWhat does it show?',
      true
    );
    expect(parts.context).toBe('The mosaic is shown below.\nWhat does it show?');
    expect(parts.imageDescriptions).toEqual([
      '[Figure: Mosaic from Pompeii showing a battle.]',
    ]);
  });

  it('keeps the descriptions in order, and one with nested brackets whole', () => {
    const parts = splitPastHscScenario(
      'Two tables follow.\n[Figure: Table of five samples: [Li⁺] 0.15 mol L⁻¹.]\n[Table: Price list, in asses.]\nAnswer the question.',
      true
    );
    expect(parts.imageDescriptions).toEqual([
      '[Figure: Table of five samples: [Li⁺] 0.15 mol L⁻¹.]',
      '[Table: Price list, in asses.]',
    ]);
    expect(parts.context).toBe('Two tables follow.\nAnswer the question.');
  });

  it('leaves a bracket mid-sentence, and a whole line of prose in brackets, in the context', () => {
    const scenario =
      'The graph is [Graph: sales rising] shown below.\n[T]he Karneia at Sparta is a representation of their military discipline.\n[Pericles] boldly suggested projects.';
    const parts = splitPastHscScenario(scenario, true);
    expect(parts.context).toBe(scenario);
    expect(parts.imageDescriptions).toBeUndefined();
  });

  it('leaves a credit line in the context, even inside a bracketed description', () => {
    const scenario =
      'Read the cartoon.\n© Commonwealth of Australia, 2021.\nSource: Australian Bureau of Statistics.\n[Source C: a cartoon, ©2010 baloocartoons.com.]';
    const parts = splitPastHscScenario(scenario, true);
    expect(parts.context).toBe(scenario);
    expect(parts.imageDescriptions).toBeUndefined();
  });

  it('keeps a description in the context when there is no image', () => {
    const scenario = 'The table is below.\n[Table: Price list, in asses.]\nAnswer the question.';
    const parts = splitPastHscScenario(scenario);
    expect(parts.context).toBe(scenario);
    expect(parts.imageDescriptions).toBeUndefined();
  });

  it('accounts for every word of every shipped past scenario', () => {
    const dir = join(process.cwd(), 'public/courseData');
    const words = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');
    for (const file of readdirSync(dir).filter((f) => f.startsWith('HSC'))) {
      const course: Course = JSON.parse(readFileSync(join(dir, file), 'utf8'))[0];
      for (const t of course.topics)
        for (const st of t.subTopics)
          for (const dp of st.dotPoints)
            for (const p of dp.prompts) {
              if (!p.isPastHSC || !p.scenario) continue;
              const parts = splitPastHscScenario(p.scenario, Boolean(p.scenarioImage));
              const described = parts.imageDescriptions ?? [];
              const lines = p.scenario.split('\n').map((l) => l.trim());
              // Each description is a whole line of the scenario, in the paper's order.
              expect(lines.filter((l) => described.includes(l)), p.id).toEqual(described);
              const stimulus = parts.stimulus ? parts.stimulus.lines.join('') : '';
              // A stimulus held after a paragraph of context (a table beside its
              // screenshot) follows that context.
              const contextFirst = /\n+(Stimulus|Extract):/.test(p.scenario);
              const rebuilt = [
                ...parts.instructions,
                parts.sampleNote ?? '',
                contextFirst ? (parts.context ?? '') + stimulus : stimulus + (parts.context ?? ''),
                parts.assessedOn.join(''),
              ].join('');
              // Nothing dropped and nothing moved: the parts, read in order, are the
              // scenario without its lead-in, every stimulus label and the lines
              // moved to `imageDescriptions`, which are checked below.
              const original = p.scenario
                .split('\n')
                .filter((l) => !described.includes(l.trim()))
                .join('\n')
                .replace('Your answer will be assessed on how well you:', '')
                .replace(/(^|\n+)(Stimulus|Extract):/g, '$1');
              expect(words(rebuilt), p.id).toBe(words(original));
            }
    }
  });
});

describe('choosing a prescribed text', () => {
  beforeEach(() => window.localStorage.clear());

  const answers = [
    { id: '1', mark: 20, prescribedText: 'Vertigo' },
    { id: '2', mark: 20, prescribedText: 'The Crucible' },
    { id: '3', mark: 12, prescribedText: 'Vertigo' },
  ] as SampleAnswer[];

  it('lists the texts in the order they first appear', () => {
    expect(prescribedTextsOf(answers)).toEqual(['Vertigo', 'The Crucible']);
    expect(prescribedTextsOf([{ id: 'x', mark: 4 } as SampleAnswer])).toEqual([]);
  });

  it('shows the chosen text, and every answer when none is chosen or none is on it', () => {
    expect(onText(answers, 'The Crucible').map((a) => a.id)).toEqual(['2']);
    expect(onText(answers, null)).toHaveLength(3);
    expect(onText(answers.slice(2), 'The Crucible').map((a) => a.id)).toEqual(['3']);
  });

  it('remembers the latest choice for the next question set on that text', () => {
    expect(rememberedTextAmong(['Vertigo'])).toBeNull();
    rememberText('Vertigo');
    rememberText('Billy Elliot');
    expect(rememberedTextAmong(['Vertigo', 'Feed'])).toBe('Vertigo');
    expect(rememberedTextAmong(['Billy Elliot', 'Vertigo'])).toBe('Billy Elliot');
  });
});
