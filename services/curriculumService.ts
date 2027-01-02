/**
 * Read path: load the curriculum library from Supabase and map the relational
 * rows back into the app's nested `Course[]` shape (the inverse of
 * supabase/seed.mjs). The fetch shows published (`approved`) content plus the
 * caller's OWN pending/private contributions — so an author's just-submitted
 * work stays visible to them — while everyone else's drafts stay out of the
 * tree and live in the review queue instead.
 *
 * IndexedDB stays the offline cache; useSyllabusData treats Supabase as the
 * source of truth when configured and falls back to the cache on failure.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isSupabaseConfigured,
  fetchAllRows,
  fetchAllRowsById,
  PAGE_SIZE,
  type PageableQuery,
} from './supabaseConfig';
import { getSupabase } from './supabaseClient';
import {
  Course,
  Topic,
  SubTopic,
  DotPoint,
  Prompt,
  SampleAnswer,
  CourseOutcome,
  PromptVerb,
  PerformanceBandDescriptor,
  SyllabusYear,
} from '../types';
import { normaliseGuideRows } from '../utils/markingGuideLadder';

// --- Raw row shapes (snake_case, as stored in Postgres) ----------------------

interface CourseRow {
  id: string;
  legacy_id: string | null;
  name: string;
  subject: string | null;
  status: string;
}
interface OutcomeRow {
  course_id: string;
  code: string;
  description: string;
  position: number;
  // schema.sql §23. Null/absent means Year 12 — see `buildOutcome`.
  year?: SyllabusYear | null;
}
interface TopicRow {
  id: string;
  course_id: string;
  legacy_id: string | null;
  name: string;
  position: number;
  band_descriptors: PerformanceBandDescriptor[] | null;
  /** Absent on a database that predates the Year 11 / Year 12 split. */
  year?: SyllabusYear | null;
}
interface SubTopicRow {
  id: string;
  topic_id: string;
  legacy_id: string | null;
  name: string;
  position: number;
}
interface DotPointRow {
  id: string;
  sub_topic_id: string;
  focus_areas?: string[] | null;
  legacy_id: string | null;
  description: string;
  position: number;
}
interface PromptRow {
  id: string;
  updated_at?: string;
  dot_point_id: string;
  legacy_id: string | null;
  question: string;
  total_marks: number;
  verb: string | null;
  scenario: string | null;
  marking_criteria: string | null;
  linked_outcomes: string[];
  related_topics: string[];
  prerequisite_knowledge: string[];
  marker_notes: string[];
  common_student_errors: string[];
  keywords: string[];
  is_past_hsc: boolean;
  hsc_year: number | null;
  hsc_question_number: string | null;
  /** Added after the first deployments; absent on a database without it. */
  hsc_section?: string | null;
  hsc_text?: string | null;
  scenario_image_path: string | null;
  scenario_image_alt: string | null;
  scenario_image_updated_at: string | null;
  scenario_image_src?: string | null;
}
interface SampleAnswerRow {
  id: string;
  updated_at?: string;
  prompt_id: string;
  legacy_id: string | null;
  band: number;
  mark: number;
  answer: string;
  source: SampleAnswer['source'] | null;
  derived_from_student?: boolean;
  feedback: string | null;
  quick_tip: string | null;
  prescribed_text?: string | null;
  /**
   * Set only on the rows synthesised from `withheld_sample_answers()`. The
   * table itself has no such column — a withheld exemplar is not a row with a
   * flag on it, it is a row the policy refused to return at all.
   */
  withheld?: boolean;
}

/** What `withheld_sample_answers()` returns — no column that could carry prose. */
interface WithheldAnswerRow {
  id: string;
  prompt_id: string;
  legacy_id: string | null;
  band: number;
  mark: number;
  source: SampleAnswer['source'] | null;
}

export interface CurriculumRows {
  courses: CourseRow[];
  outcomes: OutcomeRow[];
  topics: TopicRow[];
  subTopics: SubTopicRow[];
  dotPoints: DotPointRow[];
  prompts: PromptRow[];
  sampleAnswers: SampleAnswerRow[];
}

// --- Mapping helpers ---------------------------------------------------------

// App-facing id preserves the original JSON id (`legacy_id`) when present so
// deep links / cached data keep matching; otherwise the DB uuid is used.
const appId = (row: { legacy_id?: string | null; id: string }): string => row.legacy_id || row.id;

const groupBy = <T, K extends string>(rows: T[], keyFn: (row: T) => K): Map<K, T[]> => {
  const map = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyFn(row);
    const bucket = map.get(key);
    if (bucket) bucket.push(row);
    else map.set(key, [row]);
  }
  return map;
};

const byPosition = <T extends { position?: number }>(a: T, b: T): number =>
  (a.position ?? 0) - (b.position ?? 0);

// Guard against duplicate app-facing ids (React keys). Two rows can share a
// legacy_id if, e.g., a user contributes a copy of already-seeded content and
// both get approved; keep the first so the UI never renders duplicate keys.
const dedupeById = <T extends { id: string }>(items: T[]): T[] => {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
};

const mapSampleAnswer = (row: SampleAnswerRow): SampleAnswer => ({
  id: appId(row),
  ...(row.updated_at ? { sharedUpdatedAt: row.updated_at } : {}),
  band: row.band,
  mark: row.mark,
  answer: row.answer,
  source: row.source ?? 'AI',
  ...(row.derived_from_student ? { derivedFromStudent: true } : {}),
  feedback: row.feedback ?? undefined,
  quickTip: row.quick_tip ?? undefined,
  ...(row.prescribed_text ? { prescribedText: row.prescribed_text } : {}),
  ...(row.withheld ? { withheld: true } : {}),
});

const mapSampleAnswers = (answers: SampleAnswerRow[]): SampleAnswer[] =>
  dedupeById(
    answers
      .slice()
      .sort((a, b) => a.band - b.band)
      .map(mapSampleAnswer)
  );

const mapPrompt = (row: PromptRow, answers: SampleAnswerRow[]): Prompt => ({
  id: appId(row),
  ...(row.updated_at ? { sharedUpdatedAt: row.updated_at } : {}),
  question: row.question,
  // Prototype content always carries a verb; fall back to a neutral one rather
  // than emit an invalid empty value if a row somehow lacks it.
  verb: (row.verb || 'EXPLAIN') as PromptVerb,
  totalMarks: row.total_marks ?? 0,
  scenario: row.scenario ?? undefined,
  // A guide stored before the HSC-style rules arrived is shown in canonical shape.
  markingCriteria: row.marking_criteria ? normaliseGuideRows(row.marking_criteria) : undefined,
  linkedOutcomes: row.linked_outcomes ?? [],
  relatedTopics: row.related_topics ?? [],
  prerequisiteKnowledge: row.prerequisite_knowledge ?? [],
  markerNotes: row.marker_notes ?? [],
  commonStudentErrors: row.common_student_errors ?? [],
  keywords: row.keywords ?? [],
  isPastHSC: row.is_past_hsc ?? false,
  hscYear: row.hsc_year ?? undefined,
  hscQuestionNumber: row.hsc_question_number ?? undefined,
  hscSection: row.hsc_section ?? undefined,
  hscText: row.hsc_text ?? undefined,
  scenarioImage:
    row.scenario_image_path || row.scenario_image_src
      ? {
          id: appId(row),
          alt: row.scenario_image_alt ?? undefined,
          updatedAt: row.scenario_image_updated_at
            ? new Date(row.scenario_image_updated_at).getTime()
            : Date.now(),
          ...(row.scenario_image_path ? { storagePath: row.scenario_image_path } : {}),
          ...(row.scenario_image_src ? { src: row.scenario_image_src } : {}),
        }
      : undefined,
  sampleAnswers: mapSampleAnswers(answers),
});

/**
 * Pure assembler: turns the seven flat row sets into the nested `Course[]`
 * tree, wiring children to parents by foreign key and ordering by `position`.
 * Kept free of any Supabase/IO dependency so it can be unit-tested directly.
 */
export const assembleCourses = (rows: CurriculumRows, deferSamples = false): Course[] => {
  const answersByPrompt = groupBy(rows.sampleAnswers, (r) => r.prompt_id);
  const promptsByDot = groupBy(rows.prompts, (r) => r.dot_point_id);
  const dotsBySub = groupBy(rows.dotPoints, (r) => r.sub_topic_id);
  const subsByTopic = groupBy(rows.subTopics, (r) => r.topic_id);
  const topicsByCourse = groupBy(rows.topics, (r) => r.course_id);
  const outcomesByCourse = groupBy(rows.outcomes, (r) => r.course_id);

  const buildDotPoint = (row: DotPointRow): DotPoint => ({
    id: appId(row),
    description: row.description,
    ...(row.focus_areas ? { focusAreas: row.focus_areas } : {}),
    // The prompts table has no position column; sort by id for a stable order.
    prompts: dedupeById(
      (promptsByDot.get(row.id) ?? [])
        .slice()
        .sort((a, b) => appId(a).localeCompare(appId(b)))
        .map((p) => {
          const prompt = mapPrompt(p, deferSamples ? [] : (answersByPrompt.get(p.id) ?? []));
          if (deferSamples) prompt.pendingSampleAnswersId = p.id;
          return prompt;
        })
    ),
  });

  const buildSubTopic = (row: SubTopicRow): SubTopic => ({
    id: appId(row),
    name: row.name,
    dotPoints: (dotsBySub.get(row.id) ?? []).slice().sort(byPosition).map(buildDotPoint),
  });

  const buildTopic = (row: TopicRow): Topic => ({
    id: appId(row),
    name: row.name,
    // Written only for Year 11: absence is how Year 12 is spelled everywhere
    // in this app, and a null from the database means the same thing.
    ...(row.year === 'year11' ? { year: 'year11' as const } : {}),
    performanceBandDescriptors: row.band_descriptors ?? [],
    subTopics: (subsByTopic.get(row.id) ?? []).slice().sort(byPosition).map(buildSubTopic),
  });

  const buildOutcome = (row: OutcomeRow): CourseOutcome => ({
    code: row.code,
    description: row.description,
    // Same rule as a topic's year: only 'year11' is ever written, so a null
    // column and a missing field both read as Year 12.
    ...(row.year === 'year11' ? { year: 'year11' as const } : {}),
  });

  return rows.courses.map((row) => ({
    id: appId(row),
    name: row.name,
    subject: row.subject ?? undefined,
    // Only a non-approved status is ever written client-side (see
    // Course.status in types.ts) — 'approved' reads as the default "published".
    ...(row.status && row.status !== 'approved' ? { status: 'draft' as const } : {}),
    outcomes: (outcomesByCourse.get(row.id) ?? []).slice().sort(byPosition).map(buildOutcome),
    topics: (topicsByCourse.get(row.id) ?? []).slice().sort(byPosition).map(buildTopic),
  }));
};

// --- Remote fetch ------------------------------------------------------------

/**
 * The exemplars this reader is not being sent, as rows with no prose in them.
 *
 * The band ceiling used to be `blur-sm` over text the server had already
 * delivered; schema.sql §25 makes the policy drop the row instead, so the free
 * tier's request simply does not come back with a band-6 answer in it. That
 * closes the hole and takes the upsell with it — a lock the client cannot see
 * is a lock it cannot offer to lift.
 *
 * `withheld_sample_answers()` gives back everything ABOUT those rows (band,
 * mark, source) and nothing OF them: the function does not select `answer`,
 * `feedback` or `quick_tip` at all, so this path cannot become the leak the
 * policy exists to prevent. They rejoin the tree as ordinary exemplars carrying
 * `withheld`, which is what the workspace draws its locked card from.
 *
 * Degrades to nothing at all, deliberately. A deployment that has not applied
 * §25 yet has no such function, and PostgREST answers a missing RPC with an
 * error — the same shape of problem `withYear` above handles for a column that
 * arrived late. The curriculum must never fail to load over a lock that cannot
 * be described; the worst case is the old behaviour, which is that nothing is
 * offered for sale here.
 */
const mapWithheldAnswer = (row: WithheldAnswerRow): SampleAnswerRow => ({
  ...row,
  answer: '',
  source: row.source ?? 'AI',
  feedback: null,
  quick_tip: null,
  withheld: true,
});

const withheldSampleAnswers = async (client: SupabaseClient): Promise<SampleAnswerRow[]> => {
  try {
    const { data, error } = await client.rpc('withheld_sample_answers');
    if (error || !Array.isArray(data)) return [];
    return (data as WithheldAnswerRow[]).map(mapWithheldAnswer);
  } catch {
    return [];
  }
};

export const isCurriculumRemote = (): boolean => isSupabaseConfigured;

/**
 * Marking waits on a question's examples, so a stalled request has to end in the
 * retry state. Without a deadline, a hung connection leaves the question loading.
 */
const SAMPLE_ANSWER_LOAD_LIMIT_MS = 15_000;

const withinLoadLimit = <T>(work: Promise<T>, message: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), SAMPLE_ANSWER_LOAD_LIMIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
};

const loadRemoteSampleAnswers = async (promptId: string): Promise<SampleAnswer[]> => {
  const client = await getSupabase();
  if (!client) throw new Error('Supabase is unavailable.');
  const { data: auth } = await client.auth.getUser();
  const uid = auth.user?.id;
  const visible = fetchAllRowsById<SampleAnswerRow>(() => {
    const query = client.from('sample_answers').select('*').eq('prompt_id', promptId);
    return uid
      ? query.or(`status.eq.approved,created_by.eq.${uid}`)
      : query.eq('status', 'approved');
  }, 'Sample answers could not be loaded');
  const missingRpc = (failure: unknown): boolean =>
    failure instanceof Error && 'code' in failure && failure.code === 'PGRST202';
  const withheld = async (): Promise<WithheldAnswerRow[]> => {
    const label = 'Locked sample answer labels could not be loaded';
    // These rows only describe locked examples. A slow or unavailable label
    // endpoint must not hold up the visible examples used for marking.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      try {
        return await fetchAllRowsById<WithheldAnswerRow>(
          () =>
            client
              .rpc('withheld_sample_answers', { p_prompt_id: promptId })
              .abortSignal(controller.signal),
          label
        );
      } catch (error) {
        if (!missingRpc(error)) throw error;
        // The original RPC supports a prompt filter while the new schema rolls out.
        return await fetchAllRowsById<WithheldAnswerRow>(
          () =>
            client
              .rpc('withheld_sample_answers')
              .eq('prompt_id', promptId)
              .abortSignal(controller.signal),
          label
        );
      }
    } catch {
      return [];
    } finally {
      clearTimeout(timeout);
    }
  };
  const [answers, locked] = await Promise.all([visible, withheld()]);
  return mapSampleAnswers([...answers, ...locked.map(mapWithheldAnswer)]);
};

export const fetchRemoteSampleAnswers = (promptId: string): Promise<SampleAnswer[]> =>
  withinLoadLimit(
    loadRemoteSampleAnswers(promptId),
    'Sample answers could not be loaded. Try again.'
  );

/**
 * Pages of each curriculum table read at once. The prompts table (about 8,500 rows)
 * is nine pages: three round trips at four a time, where one page at a time took nine.
 */
const CURRICULUM_READ_CONCURRENCY = 4;

/**
 * Loads the full visible curriculum from Supabase and assembles it into
 * `Course[]`. Fetches each table in parallel (paged past PostgREST's row cap)
 * and joins in memory rather than using deep PostgREST embeds, so ordering and
 * filtering stay simple. Throws on any query error so the caller can fall back
 * to the local cache.
 */
export const fetchRemoteCourses = async (deferSamples = false): Promise<Course[]> => {
  const client = await getSupabase();
  if (!client) return [];

  // Visibility rule for the status-bearing tables: everything APPROVED, plus
  // the caller's OWN rows — so a just-submitted (pending) contribution doesn't
  // vanish from its author's tree while it waits for review. Signed-out
  // callers get approved-only. Other users' drafts stay out of the tree (and
  // RLS wouldn't serve them anyway); reviewers see the full drafts list in the
  // review queue, not here. The uid comes from the Auth server, so it is safe
  // to interpolate into the filter.
  const { data: auth } = await client.auth.getUser();
  const uid = auth.user?.id;
  const visible = (table: string, columns: string) => {
    const query = client.from(table).select(columns);
    return uid
      ? query.or(`status.eq.approved,created_by.eq.${uid}`)
      : query.eq('status', 'approved');
  };

  /**
   * Read year and focus areas on deployments that support them. Structural rows
   * use the same visibility filter as prompts so archived rows stay out of the tree.
   *
   * `year` arrived with the Year 11 / Year 12 split (supabase/schema.sql §22 for
   * topics, §23 for outcomes). Naming a column PostgREST does not know about
   * fails the whole request, and these requests ARE the curriculum — so a
   * deployment that has not applied those sections yet would lose all of its
   * content rather than one optional field. Asked for, then asked for again
   * without it. Same fallback shape as `fetchMyClasses` uses for its own newer
   * RPC.
   */
  const withOptionalColumn = <T>(table: string, columns: string, extra: string): Promise<T[]> =>
    fetchAllRows<T>(
      () =>
        table === 'course_outcomes'
          ? client.from(table).select(`${columns}, ${extra}`)
          : visible(table, `${columns}, ${extra}`),
      label,
      PAGE_SIZE,
      CURRICULUM_READ_CONCURRENCY
    ).catch(() =>
      fetchAllRows<T>(
        () =>
          table === 'course_outcomes'
            ? client.from(table).select(columns)
            : visible(table, columns),
        label,
        PAGE_SIZE,
        CURRICULUM_READ_CONCURRENCY
      )
    );

  // Every curriculum table is read in pages, four at a time (see fetchAllRows).
  const pageRead = <T>(build: () => PageableQuery, label: string): Promise<T[]> =>
    fetchAllRows<T>(build, label, PAGE_SIZE, CURRICULUM_READ_CONCURRENCY);

  const label = 'Curriculum load failed';
  const [courses, outcomes, topics, subTopics, dotPoints, prompts, sampleAnswers, withheld] =
    await Promise.all([
      pageRead<CourseRow>(() => visible('courses', 'id, legacy_id, name, subject, status'), label),
      withOptionalColumn<OutcomeRow>(
        'course_outcomes',
        'course_id, code, description, position',
        'year'
      ),
      withOptionalColumn<TopicRow>(
        'topics',
        'id, course_id, legacy_id, name, position, band_descriptors',
        'year'
      ),
      pageRead<SubTopicRow>(
        () => visible('sub_topics', 'id, topic_id, legacy_id, name, position'),
        label
      ),
      withOptionalColumn<DotPointRow>(
        'dot_points',
        'id, sub_topic_id, legacy_id, description, position',
        'focus_areas'
      ),
      pageRead<PromptRow>(() => visible('prompts', '*'), label),
      deferSamples
        ? []
        : fetchAllRowsById<SampleAnswerRow>(() => visible('sample_answers', '*'), label),
      deferSamples ? [] : withheldSampleAnswers(client),
    ]);

  return assembleCourses(
    {
      courses,
      outcomes,
      topics,
      subTopics,
      dotPoints,
      prompts,
      sampleAnswers: [...sampleAnswers, ...withheld],
    },
    deferSamples
  );
};
