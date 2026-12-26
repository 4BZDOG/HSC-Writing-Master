import type { Course } from '../types';
import { isSupabaseConfigured } from '../services/supabaseConfig';

/**
 * Past HSC questions are NESA's and are hidden until NESA permits their use.
 *
 * With Supabase, the DATABASE decides (schema.sql, "past HSC switch"): it sends them to
 * an admin, and to everyone only once `content_settings.show_past_hsc` is true, so the
 * client shows whatever it is sent. Without Supabase there is no sign-in to trust: the
 * build strips them from the public files (scripts/stripPastHsc.mjs), and this hides any
 * a browser kept from an earlier visit, for every role. `VITE_SHOW_PAST_HSC=true`
 * turns them back on there.
 */
const hiddenHere = (): boolean =>
  !isSupabaseConfigured && import.meta.env.VITE_SHOW_PAST_HSC !== 'true';

export const hidePastHsc = (courses: Course[], hidden: boolean = hiddenHere()): Course[] => {
  if (!hidden) return courses;
  return courses.map((course) => ({
    ...course,
    topics: course.topics.map((topic) => ({
      ...topic,
      subTopics: topic.subTopics.map((subTopic) => ({
        ...subTopic,
        dotPoints: subTopic.dotPoints.map((dotPoint) => ({
          ...dotPoint,
          prompts: dotPoint.prompts.filter((p) => !p.isPastHSC),
        })),
      })),
    })),
  }));
};
