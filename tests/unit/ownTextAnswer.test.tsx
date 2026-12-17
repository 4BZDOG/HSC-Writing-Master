import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { act, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import type { Course, Prompt } from '../../types';
import {
  answersOnOwnText,
  ownTextQuestion,
  promptAnsweredOnOwnText,
  promptAsAnswered,
  setAnswersOnOwnText,
} from '../../utils/ownTextAnswer';
import { useOwnTextAnswer } from '../../hooks/useOwnTextAnswer';
import PastHscScenario from '../../components/PastHscScenario';
import { splitPastHscScenario } from '../../utils/pastHscScenario';
import { STORAGE_KEYS } from '../../utils/storageUtils';

/**
 * A past English question that prints an extract from one prescribed text can be
 * answered on a text the student studied instead: the stem is worded for any text,
 * the extract folds away, and the marker is told what the student did.
 */

const prompts = (file: string): Prompt[] =>
  (JSON.parse(readFileSync(join(process.cwd(), 'public/courseData', file), 'utf8')) as Course[])
    .flatMap((c) => c.topics)
    .flatMap((t) => t.subTopics.flatMap((st) => st.dotPoints.flatMap((dp) => dp.prompts)));

describe('ownTextQuestion over the shipped papers', () => {
  const english = [...prompts('HSCEnglishAdvanced.json'), ...prompts('HSCEnglishStandard.json')];

  it('words every English extract question for any text, set by set', () => {
    const extract = english.filter((p) => p.isPastHSC && p.hscText);
    const sets = new Map<string, number>();
    for (const p of extract) {
      const question = ownTextQuestion(p);
      expect(question, p.id).toMatch(/texts? you have studied/);
      expect(question, p.id).not.toMatch(/prescribed|extract below|extracts provided/);
      const key = `${p.hscYear} ${p.hscSection!.split(' — ')[1].split(':')[0]}`;
      sets.set(key, (sets.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries(sets)).toEqual({
      '2020 Module B': 12,
      '2021 Module A': 6,
      '2022 Module A': 5,
      '2025 Module B': 11,
      '2022 Module B': 7,
    });
  });

  it('offers nothing for a question already set for any text, or for another course', () => {
    for (const p of english.filter((p) => !p.hscText)) expect(ownTextQuestion(p), p.id).toBeNull();
    for (const p of prompts('HSCModernHistory.json')) expect(ownTextQuestion(p), p.id).toBeNull();
  });
});

describe('promptAnsweredOnOwnText', () => {
  const prompt: Prompt = {
    id: 'p1',
    question:
      'In what ways does this excerpt reflect the concerns and aesthetic qualities of Austen’s novel? In your response, make close reference to the excerpt and to your prescribed text.',
    totalMarks: 20,
    verb: 'EXPLAIN' as Prompt['verb'],
    isPastHSC: true,
    hscText: 'Prose fiction — Jane Austen, Emma',
    scenario:
      'Extract: Emma could not forgive her. Your answer will be assessed on how well you: evaluate the text.',
    scenarioImage: { id: 'img', updatedAt: 0 },
  };

  it('sends the question for any text, a note in place of the extract, and the criteria', () => {
    const marked = promptAnsweredOnOwnText(prompt);
    expect(marked.question).toBe(ownTextQuestion(prompt));
    expect(marked.scenarioImage).toBeUndefined();
    expect(marked.scenario).not.toMatch(/Emma could not forgive her/);
    expect(marked.scenario).toMatch(/an extract from Prose fiction — Jane Austen, Emma/);
    expect(marked.scenario).toMatch(
      /Your answer will be assessed on how well you: evaluate the text\.$/
    );
    expect(marked.id).toBe('p1');
  });

  it('leaves any other question as it is', () => {
    const other = { ...prompt, hscText: undefined };
    expect(promptAnsweredOnOwnText(other)).toBe(other);
  });

  describe('the reader’s choice', () => {
    beforeEach(() => window.localStorage.removeItem(STORAGE_KEYS.OWN_TEXT_QUESTIONS));

    it('is remembered per question and decides what the marker is sent', () => {
      expect(answersOnOwnText('p1')).toBe(false);
      expect(promptAsAnswered(prompt)).toBe(prompt);
      setAnswersOnOwnText('p1', true);
      expect(answersOnOwnText('p1')).toBe(true);
      expect(answersOnOwnText('p2')).toBe(false);
      expect(promptAsAnswered(prompt).question).toBe(ownTextQuestion(prompt));
      setAnswersOnOwnText('p1', false);
      expect(promptAsAnswered(prompt)).toBe(prompt);
    });

    it('is shared with every component showing the question', () => {
      const a = renderHook(() => useOwnTextAnswer('p1'));
      const b = renderHook(() => useOwnTextAnswer('p1'));
      expect(a.result.current[0]).toBe(false);
      act(() => a.result.current[1](true));
      expect(a.result.current[0]).toBe(true);
      expect(b.result.current[0]).toBe(true);
    });
  });
});

describe('PastHscScenario with the extract folded', () => {
  const parts = splitPastHscScenario(
    'Extract: Emma could not forgive her. Your answer will be assessed on how well you: evaluate the text.'
  );

  it('keeps the extract one tap away and the criteria in view', () => {
    render(<PastHscScenario parts={parts} fontSize={16} extractFolded />);
    const folded = screen.getByTestId('past-hsc-folded-extract');
    expect(folded.tagName).toBe('DETAILS');
    expect(folded.textContent).toMatch(/Show the paper’s extract/);
    expect(folded.textContent).toMatch(/Emma could not forgive her/);
    expect(screen.getByText(/evaluate the text/).closest('details')).toBeNull();
  });

  it('shows the extract as before when the student answers on it', () => {
    render(<PastHscScenario parts={parts} fontSize={16} />);
    expect(screen.queryByTestId('past-hsc-folded-extract')).toBeNull();
    expect(screen.getByText(/Emma could not forgive her/)).toBeTruthy();
  });
});
