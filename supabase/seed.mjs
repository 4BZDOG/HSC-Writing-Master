// =============================================================================
// HSC AI Evaluator — Supabase seed script
// =============================================================================
// Imports the existing courseData/*.json files (your prototype/template
// content) into the Supabase schema as `approved` library content owned by an
// admin. Safe to re-run: it upserts on `legacy_id` so existing rows are reused
// rather than duplicated.
//
// Usage:
//   1. Apply supabase/schema.sql first (Supabase SQL editor or `supabase db push`).
//   2. npm i @supabase/supabase-js          # if not already installed
//   3. Set env vars (NEVER commit these — service role key bypasses RLS):
//        export SUPABASE_URL="https://<project>.supabase.co"
//        export SUPABASE_SERVICE_ROLE_KEY="<service-role-key>"
//        export SEED_ADMIN_ID="<uuid of an existing admin profile>"  # optional
//   4. npm run content:check   # the files must be canonical — see below
//   5. node supabase/seed.mjs
//      Set SEED_COURSE_FILES to a comma-separated list of manifest filenames
//      to resume an interrupted import or refresh just the courses that changed.
//
// The files are uploaded AS THEY ARE, so run `npm run content:canonicalise`
// after editing anything under public/courseData/ (CI fails until you do). It
// re-derives every sample answer's `band` from its mark — the paywall below
// (`sample_answer_withheld`) reads the STORED band, and 675 shipped bands had
// drifted from the one the app shows — and writes the command verb for any
// question that had none, listing each so you can confirm the guess. Re-running
// this seed then updates rows already in the database, since it upserts on
// legacy_id.
//
// The manifest at courseData/manifest.json decides which files load. Files of
// type "course" are imported as full courses; "topic" entries are skipped here
// (they attach to an existing course and are better handled in-app).
// =============================================================================

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { upsertSeedRows } from './seedBatch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
// The syllabus JSON lives under public/ so the Vite build ships it; this script
// reads it from there. (It pointed at a bare `courseData/` that no longer
// exists, which meant the seed could not run at all.)
const COURSE_DATA_DIR = resolve(__dirname, '..', 'public', 'courseData');

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SEED_ADMIN_ID } = process.env;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Missing env. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before running.');
  process.exit(1);
}

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const createdBy = SEED_ADMIN_ID?.toLowerCase() || null; // owner of seeded content

const arr = (v) => (Array.isArray(v) ? v : []);

// The year of a topic or an outcome, written the one way the whole app writes
// it: only 'year11', never 'year12'. Absence IS Year 12 (schema.sql §22, §23),
// so an all-HSC course — which is every course in courseData today — inserts
// rows byte-identical to what it inserted before the columns existed, and seeds
// fine against a database that has not applied those sections yet.
const yearCol = (item) => (item?.year === 'year11' ? { year: 'year11' } : {});

// --- import one course tree -------------------------------------------------

async function importCourse(course, subject) {
  const [courseId] = await upsertSeedRows(
    db,
    'courses',
    [
      {
        legacy_id: course.id,
        name: course.name,
        subject: course.subject || subject || null,
        status: 'approved',
        created_by: createdBy,
      },
    ],
    createdBy
  );

  // Outcomes (clear + reinsert keeps them in sync without legacy ids)
  const { error: deleteError } = await db
    .from('course_outcomes')
    .delete()
    .eq('course_id', courseId);
  if (deleteError) throw new Error(`outcomes reset failed: ${deleteError.message}`);
  const outcomes = arr(course.outcomes).map((o, i) => ({
    course_id: courseId,
    code: o.code,
    description: o.description,
    position: i,
    ...yearCol(o),
  }));
  if (outcomes.length) {
    const { error } = await db.from('course_outcomes').insert(outcomes);
    if (error) throw new Error(`outcomes insert failed: ${error.message}`);
  }

  const topics = arr(course.topics);
  const topicIds = await upsertSeedRows(
    db,
    'topics',
    topics.map((topic, position) => ({
      course_id: courseId,
      legacy_id: topic.id,
      name: topic.name,
      position,
      band_descriptors: topic.performanceBandDescriptors ?? [],
      ...yearCol(topic),
      status: 'approved',
    }))
  );

  const subTopics = topics.flatMap((topic, ti) =>
    arr(topic.subTopics).map((sub, position) => ({ sub, position, topicId: topicIds[ti] }))
  );
  const subIds = await upsertSeedRows(
    db,
    'sub_topics',
    subTopics.map(({ sub, position, topicId }) => ({
      topic_id: topicId,
      legacy_id: sub.id,
      name: sub.name,
      position,
      status: 'approved',
    }))
  );

  const dots = subTopics.flatMap(({ sub }, si) =>
    arr(sub.dotPoints).map((dot, position) => ({ dot, position, subId: subIds[si] }))
  );
  const dotIds = await upsertSeedRows(
    db,
    'dot_points',
    dots.map(({ dot, position, subId }) => ({
      sub_topic_id: subId,
      legacy_id: dot.id,
      description: dot.description,
      ...(dot.focusAreas ? { focus_areas: dot.focusAreas } : {}),
      position,
      status: 'approved',
    }))
  );

  const prompts = dots.flatMap(({ dot }, di) =>
    arr(dot.prompts).map((prompt) => ({ prompt, dotId: dotIds[di] }))
  );
  const promptIds = await upsertSeedRows(
    db,
    'prompts',
    prompts.map(({ prompt, dotId }) => ({
      dot_point_id: dotId,
      legacy_id: prompt.id,
      question: prompt.question,
      total_marks: prompt.totalMarks ?? 0,
      verb: prompt.verb ?? null,
      scenario: prompt.scenario ?? null,
      marking_criteria: prompt.markingCriteria ?? null,
      linked_outcomes: arr(prompt.linkedOutcomes),
      related_topics: arr(prompt.relatedTopics),
      prerequisite_knowledge: arr(prompt.prerequisiteKnowledge),
      marker_notes: arr(prompt.markerNotes),
      common_student_errors: arr(prompt.commonStudentErrors),
      keywords: arr(prompt.keywords),
      is_past_hsc: !!prompt.isPastHSC,
      hsc_year: prompt.hscYear ?? null,
      hsc_question_number: prompt.hscQuestionNumber ?? null,
      hsc_section: prompt.hscSection ?? null,
      hsc_text: prompt.hscText ?? null,
      ...(prompt.scenarioImage?.src
        ? {
            scenario_image_src: prompt.scenarioImage.src,
            scenario_image_alt: prompt.scenarioImage.alt ?? null,
          }
        : {}),
      status: 'approved',
      created_by: createdBy,
    })),
    createdBy
  );

  const answers = prompts.flatMap(({ prompt }, pi) =>
    arr(prompt.sampleAnswers).map((answer) => ({
      prompt_id: promptIds[pi],
      legacy_id: answer.id,
      band: answer.band ?? 0,
      mark: answer.mark ?? 0,
      answer: answer.answer ?? '',
      source: answer.source ?? 'AI',
      feedback: answer.feedback ?? null,
      quick_tip: answer.quickTip ?? null,
      prescribed_text: answer.prescribedText ?? null,
      status: 'approved',
      created_by: createdBy,
    }))
  );
  await upsertSeedRows(db, 'sample_answers', answers, createdBy);

  console.log(
    `  ✓ ${course.name}: ${topics.length} topics, ${prompts.length} prompts, ${answers.length} sample answers`
  );
}

// --- retired questions ------------------------------------------------------

/**
 * Seeding never deletes, so a question taken out of the library is still in the
 * database. Set each one in `data/retiredPrompts.json` to `archived`, which
 * takes it out of students' lists and keeps the row. To bring one back, move it
 * into its course file again and re-seed.
 */
async function archiveRetired(files) {
  const retired = JSON.parse(
    await readFile(new URL('../data/retiredPrompts.json', import.meta.url), 'utf8')
  );
  const ids = retired.filter((r) => files.includes(r.courseFile)).map((r) => r.id);
  if (!ids.length) return;
  // Library rows only: a user's own question with the same id is left alone.
  const update = db.from('prompts').update({ status: 'archived' })
    .eq('admin_published', false).in('legacy_id', ids);
  const { data, error } = await (
    createdBy ? update.eq('created_by', createdBy) : update.is('created_by', null)
  ).select('id');
  if (error) throw new Error(`Could not archive retired questions: ${error.message}`);
  console.log(`Archived ${data.length} retired question(s).`);
}

// --- main -------------------------------------------------------------------

async function main() {
  const manifestRaw = await readFile(join(COURSE_DATA_DIR, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  // `templateCourseData.json` ("My Example Course (Template)") is a file format
  // example for teachers writing their own imports, not curriculum: seeded as
  // approved content it sat in every student's library. Topic entries are not
  // seeded either — each repeats a topic already in its course file (the
  // canonicaliser keeps them identical), so the course file carries it.
  const courseEntries = arr(manifest.entries).filter(
    (e) => e.type === 'course' && e.file !== 'templateCourseData.json'
  );
  const selection = process.env.SEED_COURSE_FILES;
  const requested =
    selection === undefined || selection === ''
      ? null
      : new Set(selection.split(',').map((file) => file.trim()));
  if (
    requested &&
    [...requested].some((file) => !courseEntries.some((entry) => entry.file === file))
  ) {
    throw new Error(
      'SEED_COURSE_FILES must contain exact course filenames from the curriculum manifest.'
    );
  }
  const entries = requested
    ? courseEntries.filter((entry) => requested.has(entry.file))
    : courseEntries;

  console.log(`Seeding ${entries.length} course file(s) from courseData/…\n`);

  for (const entry of entries) {
    console.log(`Importing ${entry.file}`);
    const raw = await readFile(join(COURSE_DATA_DIR, entry.file), 'utf8');
    const parsed = JSON.parse(raw);
    // Course files are arrays of Course objects.
    const courses = Array.isArray(parsed) ? parsed : [parsed];
    for (const course of courses) {
      await importCourse(course, entry.subject);
    }
    console.log(`Completed ${entry.file}`);
  }

  await archiveRetired(entries.map((entry) => entry.file));

  console.log('\nDone. Seeded curriculum is marked approved.');
}

main().catch((err) => {
  console.error('\nSeed failed:', err.message);
  process.exit(1);
});
