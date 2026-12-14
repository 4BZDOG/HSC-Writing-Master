# Teacher experience (roadmap item 8)

The Teacher hub gives a teacher a class-wide view of students' marked writing:
syllabus coverage, common weaknesses, how the class goes on each command verb,
and the students who may need help. Later steps add moderation of AI marks,
assignments with completion tracking, individual revision advice and
assessment-ready reports.

## How it works before Supabase

Until online accounts are set up, every student's attempt history lives on their
own device (`services/attemptJournal.ts`). The hub works with that:

1. A student opens their profile, goes to **Stats** and presses **Save work
   pack**. This downloads a JSON file (`utils/workPack.ts`) holding their marked
   answers, each with a snapshot of the question and where it sat in the
   syllabus, so the file still reads if the question bank changes.
2. The student sends the file to their teacher (email, Google Classroom).
3. The teacher opens **Tools → Teacher hub**, picks or creates a class and
   presses **Add work packs**. Packs are matched to the roll by account name,
   then by name; an unknown student is added to the roll. Answers already in the
   class are not added twice, so a student can hand in a fresh pack at any time.
4. Class records are kept in IndexedDB on the teacher's device
   (`services/classRecordStore.ts`, database `hsc-writing-class-records`).
   Deleting the teacher's account discards them.

A **Demo class** button builds a made-up class from the demo cohort
(`utils/demoClass.ts`) so the hub can be tried on the GitHub Pages test site.

All the analysis is pure and lives in `utils/classRecords.ts`, which takes a
`ClassRecord`, a list of `ClassAttempt`s and the courses. It does not care
where the attempts came from.

## What is limited until Supabase is set up

- Class records stay on one device and one browser. A teacher who uses two
  computers sees two separate sets of classes.
- Students have to hand in a file. Nothing reaches the teacher on its own, so
  the hub is only as current as the last pack each student sent.
- A student's work pack holds their own answers and marks only; there is no
  check that the file was not edited before it was sent. Treat the figures as
  formative, not as an assessment record.
- Teacher moderation, assignments and reports (later steps) are stored with the
  class on the teacher's device; students do not see a moderated mark in their
  own app until it can be synced.

## Moving to Supabase

The hub reads and writes through `classRecordStore`. A Supabase adapter can
replace it without touching the analysis or the UI:

| Local today                    | Supabase                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `ClassRecord` in IndexedDB     | `classes` + `class_members` (already in `supabase/schema.sql`)               |
| `ClassAttempt` from work packs | `responses` (latest per prompt, full evaluation) and `response_events`       |
| Work pack hand-in              | Not needed: RLS lets a class's teacher read its members' responses           |
| Moderation (next step)         | New table, e.g. `response_moderations (response_id, teacher_id, mark, note)` |
| Assignments (next step)        | New tables, e.g. `assignments` and `assignment_prompts`                      |

`response_events` keeps marks only, not each draft, so per-attempt drafts in
the student detail view would come from `responses` (latest draft per question)
unless event drafts are added. The work-pack import can stay as a way to bring
in history written before an account existed.

The schema changes are deliberately not made yet: the RLS test suite runs
against `schema.sql`, and the tables should be designed with the live database.
