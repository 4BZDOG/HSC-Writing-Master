/**
 * Reports a teacher can keep or hand on: two spreadsheets (CSV) and a printable
 * class report. Every mark is the one that counts in the class, the teacher's
 * when they moderated, and each says whether it was moderated. Pure.
 */
import {
  formatShare,
  latestAttempts,
  markOf,
  questionText,
  type ClassAttempt,
  type ClassOverview,
  type ClassRecord,
  type QuestionPlace,
} from './classRecords';
import { assignmentProgress } from './assignments';
import { agreementSummary, bandOf } from './moderation';
import { formatVerbLabel } from './profileHistory';

// ----------------------------------------------------------------------------
// CSV
// ----------------------------------------------------------------------------

/**
 * One CSV cell. Text a spreadsheet would read as a formula is prefixed with an
 * apostrophe, since names and answers come from students' own files.
 */
export const csvCell = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const toCsv = (rows: (string | number | null | undefined)[][]): string =>
  // A byte-order mark so Excel reads the file as UTF-8.
  '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

/** One row per student: their figures, flags and how far through each assignment. */
export const classResultsCsv = (
  record: ClassRecord,
  overview: ClassOverview,
  attempts: ClassAttempt[],
  now: number
): string => {
  const assignments = record.assignments ?? [];
  const progress = assignments.map((a) => assignmentProgress(a, record.students, attempts, now));
  const moderatedBy = new Map<string, number>();
  for (const a of latestAttempts(attempts)) {
    if (a.moderation) moderatedBy.set(a.studentId, (moderatedBy.get(a.studentId) ?? 0) + 1);
  }
  const header = [
    'Student',
    'Account name',
    'Answers marked',
    'Questions answered',
    'Average (% of marks)',
    'Answers you moderated',
    'Last answer',
    'Flags',
    ...assignments.map((a) => `${a.title} (questions done of ${a.promptIds.length})`),
  ];
  const rows = overview.students.map((s) => [
    s.student.name,
    s.student.username ?? '',
    s.attempts,
    s.questions,
    s.share == null ? '' : Math.round(s.share * 100),
    moderatedBy.get(s.student.id) ?? 0,
    day(s.lastAt),
    s.flags.map((f) => f.label).join('; '),
    ...progress.map((p) => p.rows.find((r) => r.student.id === s.student.id)?.answered ?? 0),
  ]);
  return toCsv([header, ...rows]);
};

/** Every answer on the roll, oldest first, with where its question sits. */
export const answersCsv = (
  record: ClassRecord,
  attempts: ClassAttempt[],
  places: Map<string, QuestionPlace>
): string => {
  const names = new Map(record.students.map((s) => [s.id, s.name]));
  const header = [
    'Student',
    'Date',
    'Course',
    'Topic',
    'Dot point',
    'Question',
    'Command verb',
    'Total marks',
    'AI mark',
    'Your mark',
    'Mark used',
    'Band',
    'Attempt',
    'Reused AI wording',
    'Your note',
  ];
  const rows = attempts
    .filter((a) => names.has(a.studentId))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((a) => {
      const place = places.get(a.promptId);
      return [
        names.get(a.studentId)!,
        day(a.at),
        place?.course.name ?? a.snapshot?.courseName ?? '',
        place?.topicName ?? a.snapshot?.topicName ?? '',
        place?.dotPoint ?? a.snapshot?.dotPoint ?? '',
        questionText(a, places),
        formatVerbLabel(a.verb),
        a.totalMarks,
        a.result.overallMark,
        a.moderation?.mark ?? '',
        markOf(a),
        bandOf(a, markOf(a), places),
        a.attemptNumber,
        a.assisted ? 'Yes' : 'No',
        a.moderation?.note ?? '',
      ];
    });
  return toCsv([header, ...rows]);
};

/** A file name for a class's report, safe on every system. */
export const reportFileName = (record: ClassRecord, what: string, ext: string, now: Date) => {
  const slug =
    record.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'class';
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `${slug}-${what}-${date}.${ext}`;
};

// ----------------------------------------------------------------------------
// Printable report
// ----------------------------------------------------------------------------

const esc = (text: string | number): string =>
  String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const table = (head: string[], rows: (string | number)[][]): string =>
  rows.length
    ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    : '<p class="muted">Nothing to show yet.</p>';

/**
 * A self-contained HTML page of the class's results, laid out for A4 printing
 * or saving as PDF from the browser's print dialogue.
 */
export const classReportHtml = (
  record: ClassRecord,
  overview: ClassOverview,
  attempts: ClassAttempt[],
  author: string,
  now: number
): string => {
  const date = new Date(now).toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const { totals, coverage, weaknesses, verbs, students } = overview;
  const agreement = agreementSummary(attempts, record.students);
  const progress = (record.assignments ?? []).map((a) =>
    assignmentProgress(a, record.students, attempts, now)
  );

  const sections = [
    `<h1>${esc(record.name)}</h1>`,
    `<p class="muted">Class report from Band 6 Writing · ${esc(date)} · Prepared by ${esc(author)}</p>`,
    record.demo
      ? '<p class="note">This is a demo class. The students and answers are made up.</p>'
      : '',
    '<h2>Summary</h2>',
    table(
      [
        'Students',
        'Answers marked',
        'Questions answered',
        'Class average',
        'Answers you moderated',
      ],
      [
        [
          record.students.length,
          totals.attempts,
          totals.questions,
          formatShare(totals.share),
          `${agreement.moderated} of ${agreement.answers}`,
        ],
      ]
    ),
    '<p class="muted">Marks are the AI marker’s unless you moderated them, in which case your mark is used. Figures use each student’s latest answer to each question.</p>',
    '<h2>Students</h2>',
    table(
      ['Student', 'Answers', 'Average', 'Last answer', 'Needs attention'],
      students.map((s) => [
        s.student.name,
        s.attempts,
        formatShare(s.share),
        s.lastAt ? new Date(s.lastAt).toLocaleDateString('en-AU') : '–',
        s.flags.map((f) => f.label).join(', ') || '–',
      ])
    ),
  ];

  if (progress.length) {
    sections.push(
      '<h2>Assignments</h2>',
      table(
        ['Assignment', 'Due', 'Complete', 'Started', 'Not started', 'Overdue'],
        progress.map((p) => [
          p.assignment.title,
          p.assignment.dueOn ?? '–',
          p.complete,
          p.started,
          p.notStarted,
          p.overdue,
        ])
      )
    );
  }

  sections.push(
    '<h2>Syllabus coverage</h2>',
    table(
      ['Topic', 'Questions practised', 'Students', 'Average'],
      coverage.topics.map((t) => [
        t.label,
        `${t.attempted} of ${t.questions}`,
        t.students,
        formatShare(t.share),
      ])
    ),
    `<p class="muted">${coverage.untouched} of ${coverage.dotPoints} dot points with questions have not been practised.</p>`,
    '<h2>Common weaknesses</h2>',
    table(
      ['Area', 'Students', 'Marks lost', 'Teach next'],
      weaknesses.slice(0, 6).map((w) => [w.label, w.students, w.marksLost, w.advice])
    ),
    '<h2>By command verb</h2>',
    table(
      ['Verb', 'Answers', 'Average'],
      verbs.map((v) => [v.label, v.answers, formatShare(v.share)])
    )
  );

  return `<!DOCTYPE html>
<html lang="en-AU"><head><meta charset="utf-8"><title>${esc(record.name)} class report</title>
<style>
@page { size: A4; margin: 16mm; }
body { font: 11pt/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #0f172a; max-width: 180mm; margin: 0 auto; padding: 8mm 0; }
h1 { font-size: 20pt; margin: 0 0 2pt; }
h2 { font-size: 13pt; margin: 18pt 0 6pt; border-bottom: 1px solid #cbd5e1; padding-bottom: 2pt; }
table { width: 100%; border-collapse: collapse; font-size: 9.5pt; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th, td { text-align: left; padding: 4pt 6pt; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
th { background: #f1f5f9; font-weight: 600; }
.muted { color: #475569; font-size: 9pt; }
.note { background: #fef3c7; padding: 6pt 8pt; border-radius: 4pt; }
</style></head><body>
${sections.filter(Boolean).join('\n')}
</body></html>`;
};
