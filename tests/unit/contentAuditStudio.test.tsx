import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ContentAuditModal from '../../components/admin/ContentAuditModal';
import { AI_MODELS } from '../../services/aiModels';
import type { Course } from '../../types';
import { fixButton, moreItem } from './support/auditStudio';

/**
 * The audit studio's job is: make data-quality gaps visible while browsing,
 * and make the buttons say exactly what a click will do for the current
 * selection. These tests pin the gap badges, the selection-aware target
 * counts, what Fix says it will do, and the engine picker.
 */

// One course, one topic, one sub-topic, two dot points:
//   dp-empty   → no questions at all
//   dp-full    → one prompt missing rubric + samples + outcomes
const fixture: Course[] = [
  {
    id: 'c1',
    name: 'Fixture Course',
    outcomes: [{ code: 'FC-1', description: 'A real outcome' }],
    topics: [
      {
        id: 't1',
        name: 'Fixture Topic',
        subTopics: [
          {
            id: 'st1',
            name: 'Fixture SubTopic',
            dotPoints: [
              { id: 'dp-empty', description: 'describe an untouched dot point', prompts: [] },
              {
                id: 'dp-full',
                description: 'explain a covered dot point',
                prompts: [
                  {
                    id: 'pr1',
                    question: 'Explain the fixture concept.',
                    totalMarks: 4,
                    verb: 'Explain',
                    linkedOutcomes: [],
                    keywords: [],
                    sampleAnswers: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
] as unknown as Course[];

const renderStudio = () =>
  render(
    <ContentAuditModal
      isOpen={true}
      onClose={vi.fn()}
      courses={fixture}
      updateCourses={vi.fn()}
      showToast={vi.fn()}
    />
  );

const selectWholeCourse = () => {
  fireEvent.click(screen.getByLabelText('Select Fixture Course'));
};

afterEach(cleanup);

describe('ContentAuditModal — gap visibility and batch targeting', () => {
  it('shows inline gap badges without needing a filter', () => {
    renderStudio();
    // Tree renders collapsed below course level by default — expand down to prompts.
    fireEvent.click(screen.getByLabelText('Expand Fixture Topic'));
    fireEvent.click(screen.getByLabelText('Expand Fixture SubTopic'));
    fireEvent.click(screen.getByLabelText('Expand explain a covered dot point'));

    // The badge, the filter chip and the action button now use one wording per
    // gap, so each of these appears twice — once on the rail as a chip, once on
    // the row as a badge. A badge is a <span>; a chip is the <button> around
    // one. Asserting on the span is what pins the ROW carrying the flag.
    const badge = (text: string) =>
      screen.getAllByText(text).find((el) => el.tagName === 'SPAN' && el.closest('[role="tree"]'));

    expect(badge('No Questions')).toBeTruthy(); // empty dot point
    expect(badge('No Marking Guide')).toBeTruthy();
    expect(badge('No Samples')).toBeTruthy();
    expect(badge('No Outcomes')).toBeTruthy();
  });

  it('says what Fix will do for the selection, and counts each repair on its own', () => {
    renderStudio();
    selectWholeCourse(); // cascades to all descendants

    // Two rows need something: the empty dot point, and the question with three gaps. That
    // question's guide, terms and outcomes go in one call, and its sample answer is a second.
    expect(fixButton().textContent).toContain('Fix (2)');
    expect(
      screen.getByText(
        'Fix: 1 new question, 1 marking guide, 1 term list, 1 outcome link and 1 sample answer: about 3 AI calls'
      )
    ).toBeTruthy();

    expect(moreItem('Write Questions', 1).disabled).toBe(false);
    expect(moreItem('Marking Guides', 1).disabled).toBe(false);
    expect(moreItem('Draft Samples', 1).disabled).toBe(false);
    expect(moreItem('Link Outcomes', 1).disabled).toBe(false);
    // No stored samples anywhere, so a re-mark has nothing to do and says so.
    expect(moreItem('Re-mark Samples', 0).disabled).toBe(true);
  });

  it('disables all actions when nothing is selected', () => {
    renderStudio();
    expect(fixButton().textContent).toContain('Fix (0)');
    expect(fixButton().disabled).toBe(true);
    expect(moreItem('Write Questions', 0).disabled).toBe(true);
  });

  it('offers every registered AI engine plus the app default for batch runs', () => {
    renderStudio();
    moreItem('Write Questions');
    const select = screen.getByLabelText(/ai for these runs/i) as HTMLSelectElement;
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toEqual(['default', ...AI_MODELS.map((m) => m.id)]);
    // Advanced users can switch it freely before a run.
    fireEvent.change(select, { target: { value: 'claude-sonnet' } });
    expect(select.value).toBe('claude-sonnet');
  });

  it('expands and collapses the whole tree from the toolbar', () => {
    renderStudio();
    // Only the course level is auto-expanded — prompts are not visible yet.
    expect(screen.queryByText('Explain the fixture concept.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /expand all/i }));
    expect(screen.getByText('Explain the fixture concept.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /collapse all/i }));
    expect(screen.queryByText('Explain the fixture concept.')).toBeNull();
    // The collapse must stick — no auto re-expand snapping it back open.
    expect(screen.queryByText('Fixture Topic')).toBeNull();
  });

  it('clears the selection from the toolbar', () => {
    renderStudio();
    selectWholeCourse();
    expect(fixButton().textContent).toContain('Fix (2)');

    fireEvent.click(screen.getByRole('button', { name: /clear selection/i }));
    expect(fixButton().textContent).toContain('Fix (0)');
    // Button disappears once there is nothing to clear.
    expect(screen.queryByRole('button', { name: /clear selection/i })).toBeNull();
  });

  it('offers Export JSON only when the selection resolves to a single topic or course, and triggers a download', () => {
    const createObjectURL = vi.fn(() => 'blob:mock-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    const clickSpy = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation((tagName: string) => {
        const el = originalCreateElement(tagName);
        if (tagName === 'a') el.click = clickSpy;
        return el;
      });

    try {
      renderStudio();

      // Selecting the whole course cascades to every descendant — still one
      // exportable root, so the button stays enabled.
      selectWholeCourse();
      const exportButton = moreItem('Export JSON');
      expect(exportButton.disabled).toBe(false);

      fireEvent.click(exportButton);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    } finally {
      createElementSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('offers an Import JSON entry point scoped to the selected topic/course, opening TopicImportModal with the right course context', () => {
    renderStudio();

    // Selecting the whole course resolves to exactly one importable target —
    // the course itself — same as Export JSON's single-root rule.
    selectWholeCourse();
    const importButton = moreItem('Import JSON…');
    expect(importButton.disabled).toBe(false);

    fireEvent.click(importButton);

    // TopicImportModal opened, scoped to "Fixture Course" (the course the
    // selection resolved to) rather than any other course.
    expect(screen.getByRole('dialog', { name: /import a topic/i })).toBeTruthy();
    expect(screen.getByText('Into "Fixture Course"')).toBeTruthy();
  });

  it('allows reimport while a single dot point is selected', () => {
    renderStudio();
    fireEvent.click(screen.getByLabelText('Expand Fixture Topic'));
    fireEvent.click(screen.getByLabelText('Expand Fixture SubTopic'));

    fireEvent.click(screen.getByLabelText('Select describe an untouched dot point'));
    expect(moreItem('Import JSON…').disabled).toBe(false);
  });

  it('disables Export JSON once the selection no longer resolves to one topic/course', () => {
    renderStudio();
    fireEvent.click(screen.getByLabelText('Expand Fixture Topic'));
    fireEvent.click(screen.getByLabelText('Expand Fixture SubTopic'));

    // Selecting a single dot point (not a topic/course) still shows the
    // button once something is selected, but it can't resolve an export
    // target, so it stays disabled.
    fireEvent.click(screen.getByLabelText('Select describe an untouched dot point'));
    expect(moreItem('Export JSON').disabled).toBe(true);
  });

  it('offers course-wide gaps and limits a filtered parent tick to visible descendants', () => {
    renderStudio();
    fireEvent.click(screen.getByRole('button', { name: /no questions/i }));
    selectWholeCourse();
    expect(moreItem('Export No Questions JSON', 1).disabled).toBe(false);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Export Selected JSON' }).disabled
    ).toBe(false);
    expect(moreItem('Export JSON').disabled).toBe(true);
    expect(moreItem('Clear Questions').disabled).toBe(true);
    expect(moreItem('Marking Guides', 0).disabled).toBe(true);
  });

  it('copies editing instructions for the selected course', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      renderStudio();
      selectWholeCourse();
      fireEvent.click(moreItem('Copy AI instructions'));
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining('Give each new item a unique, stable ID')
      );
      expect(writeText.mock.calls[0][0]).toContain('original practice questions');
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('Clear Questions is present but disabled with nothing selected', () => {
    renderStudio();
    expect(moreItem('Clear Questions').disabled).toBe(true);
  });

  it('Clear Questions opens a destructive confirmation naming the scope and live question count', () => {
    renderStudio();
    selectWholeCourse(); // cascades to the whole course → 1 question in the fixture

    const btn = moreItem('Clear Questions', 1);
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);

    expect(screen.getByText('Clear questions?')).toBeTruthy();
    expect(screen.getByText(/Delete all 1 question under "Fixture Course"\?/)).toBeTruthy();
    expect(screen.getByText(/Sub-topics, dot points and the topic itself are kept/)).toBeTruthy();
  });

  it('confirming Clear Questions empties prompts under the scope via updateCourses, leaving structure and focusAreas untouched', () => {
    let draftState: Course[] = JSON.parse(JSON.stringify(fixture));
    const updateCourses = vi.fn((updater: (draft: Course[]) => Course[] | void) => {
      const result = updater(draftState);
      if (result) draftState = result;
    });

    render(
      <ContentAuditModal
        isOpen={true}
        onClose={vi.fn()}
        courses={fixture}
        updateCourses={updateCourses}
        showToast={vi.fn()}
      />
    );

    selectWholeCourse();
    fireEvent.click(moreItem('Clear Questions', 1));
    fireEvent.click(screen.getByRole('button', { name: /^clear questions$/i }));

    expect(updateCourses).toHaveBeenCalledTimes(1);

    const topic = draftState[0].topics[0];
    const subTopic = topic.subTopics[0];
    const dpEmpty = subTopic.dotPoints.find((dp) => dp.id === 'dp-empty')!;
    const dpFull = subTopic.dotPoints.find((dp) => dp.id === 'dp-full')!;

    // Questions gone…
    expect(dpFull.prompts).toEqual([]);
    expect(dpEmpty.prompts).toEqual([]);
    // …but every bit of structure survives untouched.
    expect(draftState[0].id).toBe('c1');
    expect(draftState[0].name).toBe('Fixture Course');
    expect(topic.id).toBe('t1');
    expect(topic.name).toBe('Fixture Topic');
    expect(subTopic.id).toBe('st1');
    expect(subTopic.name).toBe('Fixture SubTopic');
    expect(dpFull.id).toBe('dp-full');
    expect(dpFull.description).toBe('explain a covered dot point');
    expect(dpEmpty.id).toBe('dp-empty');
    expect(dpEmpty.description).toBe('describe an untouched dot point');
  });

  it('cancelling the Clear Questions confirmation leaves data untouched', () => {
    const updateCourses = vi.fn();
    render(
      <ContentAuditModal
        isOpen={true}
        onClose={vi.fn()}
        courses={fixture}
        updateCourses={updateCourses}
        showToast={vi.fn()}
      />
    );

    selectWholeCourse();
    fireEvent.click(moreItem('Clear Questions', 1));
    expect(screen.getByText('Clear questions?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    expect(updateCourses).not.toHaveBeenCalled();
    expect(screen.queryByText('Clear questions?')).toBeNull();
  });

  it('closes on Escape only while no batch is running', () => {
    const onClose = vi.fn();
    render(
      <ContentAuditModal
        isOpen={true}
        onClose={onClose}
        courses={fixture}
        updateCourses={vi.fn()}
        showToast={vi.fn()}
      />
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
