import { describe, it, expect } from 'vitest';
import { shippedCourses, questionsOf } from './support/shippedCourseData';

/**
 * The science courses are written-response practice only: the owner does not want calculation questions in this
 * app (`.claude/skills/build-course-data/author_brief.md`, "Science courses: written responses only"). In November
 * 2026, 34 calculation questions were removed, 18 of them past HSC questions; the 2026 Physics and Chemistry papers
 * then put 13 back through the past-paper pipeline, because nothing held the line. This does.
 *
 * A question with a minor numeric step inside a mainly written answer is allowed; it carries a written verb
 * (ASSESS, EXPLAIN), so the verb is the line.
 */
const SCIENCE =
  /^(Biology|Chemistry|Physics|Earth and Environmental Science|Investigating Science)$/;

describe('science courses hold written questions only', () => {
  it('has no CALCULATE question in a science course', () => {
    const science = shippedCourses().filter((c) => SCIENCE.test(c.courseName));
    expect(science.length).toBeGreaterThanOrEqual(5);
    const calculations = science
      .flatMap(questionsOf)
      .filter((q) => q.prompt.verb === 'CALCULATE')
      .map((q) => q.prompt.id);
    expect(calculations).toEqual([]);
  });
});
