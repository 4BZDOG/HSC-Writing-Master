/**
 * Every question in a set of courses, by id, with where it sits in the syllabus.
 *
 * Shared by a student's work pack (utils/workPack.ts) and the Teacher hub
 * (utils/classRecords.ts). It lives on its own so the work pack, which a
 * student's profile loads, does not pull the teacher tooling in with it.
 */
import type { Course, Prompt } from '../types';

export interface QuestionPlace {
  prompt: Prompt;
  course: Course;
  topicId: string;
  topicName: string;
  dotPointId: string;
  dotPoint: string;
}

/** Every question in the given courses, by id. */
export const indexQuestions = (courses: Course[]): Map<string, QuestionPlace> => {
  const byId = new Map<string, QuestionPlace>();
  for (const course of courses) {
    for (const topic of course.topics ?? []) {
      for (const sub of topic.subTopics ?? []) {
        for (const dot of sub.dotPoints ?? []) {
          for (const prompt of dot.prompts ?? []) {
            if (!byId.has(prompt.id)) {
              byId.set(prompt.id, {
                prompt,
                course,
                topicId: topic.id,
                topicName: topic.name,
                dotPointId: dot.id,
                dotPoint: dot.description,
              });
            }
          }
        }
      }
    }
  }
  return byId;
};
