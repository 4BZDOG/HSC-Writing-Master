import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Course } from '../../types';
import { buildDemoClass, demoCourseKey } from '../../utils/demoClass';
import { buildClassOverview, needingHelp } from '../../utils/classRecords';

const COURSE_DIR = resolve(__dirname, '../../public/courseData');
const loadCourse = (file: string): Course => {
  const parsed = JSON.parse(readFileSync(resolve(COURSE_DIR, file), 'utf8'));
  return (Array.isArray(parsed) ? parsed[0] : parsed) as Course;
};

const software = loadCourse('HSCSoftwareEngineering09122025.json');
const NOW = new Date('2026-12-10T12:00:00Z').getTime();

const ids = () => {
  let n = 0;
  return (prefix: string) => `${prefix}-${++n}`;
};

describe('buildDemoClass', () => {
  it('picks the course key from the course name', () => {
    expect(demoCourseKey(software)).toBe('software');
    expect(demoCourseKey({ ...software, name: 'Enterprise Computing' })).toBe('enterprise');
  });

  it('builds the same class every time, with every answer on the roll', () => {
    const a = buildDemoClass(software, 'teacher', NOW, ids());
    const b = buildDemoClass(software, 'teacher', NOW, ids());
    expect(a.attempts.map((x) => x.result.overallMark)).toEqual(
      b.attempts.map((x) => x.result.overallMark)
    );
    expect(a.record.demo).toBe(true);
    expect(a.record.courseIds).toEqual([software.id]);
    expect(a.record.students.length).toBeGreaterThan(3);
    const roll = new Set(a.record.students.map((s) => s.id));
    expect(a.attempts.every((x) => roll.has(x.studentId) && x.classId === a.record.id)).toBe(true);
    expect(a.attempts.every((x) => new Date(x.at).getTime() <= NOW)).toBe(true);
  });

  it('gives a teacher something to act on in every panel', () => {
    const { record, attempts } = buildDemoClass(software, 'teacher', NOW, ids());
    const overview = buildClassOverview(record, attempts, [software], NOW);
    expect(overview.weaknesses.length).toBeGreaterThan(0);
    expect(overview.verbs.length).toBeGreaterThan(1);
    expect(overview.coverage.topics.length).toBeGreaterThan(0);
    expect(needingHelp(overview.students).length).toBeGreaterThan(0);
  });

  it('refuses a course with no marked questions', () => {
    expect(() =>
      buildDemoClass({ ...software, topics: [] } as Course, 'teacher', NOW, ids())
    ).toThrow(/no marked questions/);
  });
});
