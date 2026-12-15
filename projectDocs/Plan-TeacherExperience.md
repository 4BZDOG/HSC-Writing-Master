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

## What the hub does

| Tab         | What it gives the teacher                                                                                                                                            | Code                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Overview    | Class average, syllabus coverage by topic, dot point and outcome, common weaknesses with what to teach next, results by command verb, and students who may need help | `utils/classRecords.ts`                        |
| Students    | The roll with each student's average, trend and flags; one student's marked answers, a revision plan and moderation of each answer                                   | `utils/revisionPlan.ts`, `utils/moderation.ts` |
| Assignments | Questions set with a due date, copied to students as text; who has finished, started or not begun, and who is overdue                                                | `utils/assignments.ts`                         |
| Moderation  | Answers worth checking first (reused AI wording, extended responses), the teacher's mark and note beside the AI's, and how far they agree                            | `utils/moderation.ts`                          |
| Reports     | A printable class report (print or save as PDF), a class results CSV and a CSV of every marked answer                                                                | `utils/classReport.ts`                         |

A teacher's mark never overwrites the AI's: it is kept as `moderation` on the
attempt, and `markOf` makes it the mark every figure, plan and report uses.
Bands for a moderated mark come from `getBandForMark`. Students who need help
are flagged for low marks (under 50% across three or more questions), marks
falling by 15 points or more, three of the last five answers reusing AI
wording, two weeks without an answer, or overdue assignment work.

## What is limited until Supabase is set up

- Class records stay on one device and one browser. A teacher who uses two
  computers sees two separate sets of classes.
- Students have to hand in a file. Nothing reaches the teacher on its own, so
  the hub is only as current as the last pack each student sent.
- A student's work pack holds their own answers and marks only; there is no
  check that the file was not edited before it was sent. Treat the figures as
  formative, not as an assessment record.
- Moderated marks, notes and assignments are stored with the class on the
  teacher's device. Students do not see a moderated mark, and assignments do
  not appear in their app: the teacher copies the question list to them.
- An assignment counts a question as done once any answer to it arrives in a
  work pack, whenever it was written.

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
