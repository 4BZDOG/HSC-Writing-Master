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
import { BAND_HEX } from './renderUtils';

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

/**
 * A table for the printed page. `numeric` lists the columns that hold figures or dates:
 * they sit on the right and stay on one line, so a column of marks lines up down the page.
 */
const table = (
  head: string[],
  rows: (string | number)[][],
  numeric: number[] = [],
  klass = ''
): string => {
  if (!rows.length) return '<p class="muted">Nothing to show yet.</p>';
  const cls = (i: number) => (numeric.includes(i) ? ' class="num"' : '');
  const thead = `<thead><tr>${head.map((h, i) => `<th${cls(i)}>${esc(h)}</th>`).join('')}</tr></thead>`;
  const body = rows
    .map((r) => `<tr>${r.map((c, i) => `<td${cls(i)}>${esc(c)}</td>`).join('')}</tr>`)
    .join('');
  const open = klass ? `<table class="${klass}">` : '<table>';
  return `${open}${thead}<tbody>${body}</tbody></table>`;
};

const stat = (label: string, value: string | number): string =>
  `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;

/** The six band colours, in order: the strip under the letterhead. */
const BAND_STRIP = [1, 2, 3, 4, 5, 6].map((band) => BAND_HEX[band]);

/**
 * The app's mark for the page: the ink tile, six rungs and the caret of `public/favicon.svg`,
 * drawn with the band colours. Written inline so a report saved as a file keeps it.
 */
const MARK_SVG = [
  '<svg class="mark" viewBox="0 0 64 64" width="30" height="30" aria-hidden="true" focusable="false">',
  '<rect width="64" height="64" rx="20" fill="#0f172a"/>',
  `<rect x="8" y="39" width="6" height="16" fill="${BAND_STRIP[0]}"/>`,
  `<rect x="16.4" y="39" width="6" height="16" fill="${BAND_STRIP[1]}"/>`,
  `<rect x="24.8" y="39" width="6" height="16" fill="${BAND_STRIP[2]}"/>`,
  `<rect x="33.2" y="39" width="6" height="16" fill="${BAND_STRIP[3]}"/>`,
  `<rect x="41.6" y="39" width="6" height="16" fill="${BAND_STRIP[4]}"/>`,
  `<rect x="50" y="26" width="6" height="29" fill="${BAND_STRIP[5]}"/>`,
  '<g transform="translate(47 8) scale(0.857 0.875)">',
  '<path d="M7 16 L1 5 A6 6 0 1 1 13 5 Z" fill="#ffffff"/>',
  `<circle cx="7" cy="5.5" r="2.2" fill="${BAND_STRIP[5]}"/>`,
  '</g></svg>',
].join('');

/**
 * A self-contained HTML page of the class's results, laid out for A4 printing
 * or saving as PDF from the browser's print dialogue.
 *
 * The printed page carries the student names, so every page has the privacy line
 * and a page count in its footer (CSS page margin boxes, as the PDF report does).
 * Print colours are kept, so the table heads, the strip and the demo note print as
 * they show on screen.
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
    `<header class="letterhead">${MARK_SVG}<div class="wordmark">BAND 6<span>HSC Writing Coach</span></div></header>`,
    `<div class="strip" aria-hidden="true">${BAND_STRIP.map((c) => `<span style="background:${c}"></span>`).join('')}</div>`,
    '<p class="eyebrow">Class report</p>',
    `<h1>${esc(record.name)}</h1>`,
    `<p class="muted">Prepared by ${esc(author)} · ${esc(date)}</p>`,
    record.demo
      ? '<p class="note">This is a demo class. The students and answers are made up.</p>'
      : '',
    `<dl class="stats">${[
      stat('Students', record.students.length),
      stat('Answers marked', totals.attempts),
      stat('Questions answered', totals.questions),
      stat('Class average', formatShare(totals.share)),
      stat('Answers you moderated', `${agreement.moderated} of ${agreement.answers}`),
    ].join('')}</dl>`,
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
      ]),
      [1, 2, 3],
      'names'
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
        ]),
        [1, 2, 3, 4, 5]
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
      ]),
      [1, 2, 3]
    ),
    `<p class="muted">${coverage.untouched} of ${coverage.dotPoints} dot points with questions have not been practised.</p>`,
    '<h2>Common weaknesses</h2>',
    table(
      ['Area', 'Students', 'Marks lost', 'Teach next'],
      weaknesses.slice(0, 6).map((w) => [w.label, w.students, w.marksLost, w.advice]),
      [1, 2]
    ),
    '<h2>By command verb</h2>',
    table(
      ['Verb', 'Answers', 'Average'],
      verbs.map((v) => [v.label, v.answers, formatShare(v.share)]),
      [1, 2]
    )
  );

  return `<!DOCTYPE html>
<html lang="en-AU"><head><meta charset="utf-8"><meta name="color-scheme" content="light"><title>${esc(record.name)} class report</title>
<style>
@page {
  size: A4;
  margin: 16mm 16mm 20mm;
  @bottom-left { content: "Contains student names. Handle in line with your school's privacy policy."; font: 7.5pt system-ui, -apple-system, "Segoe UI", sans-serif; color: #4b5563; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5pt system-ui, -apple-system, "Segoe UI", sans-serif; color: #4b5563; }
}
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 10.5pt/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #0f172a; max-width: 178mm; margin: 0 auto; padding: 8mm 0; }
@media print { body { padding: 0; } }
.letterhead { display: flex; align-items: center; gap: 3mm; }
.mark { width: 9mm; height: 9mm; flex: none; }
.wordmark { font-size: 13pt; font-weight: 800; font-style: italic; line-height: 1; }
.wordmark span { display: block; margin-top: 1mm; font: 400 7.5pt/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; font-style: normal; color: #475569; }
.strip { display: flex; height: 1.1mm; margin: 3mm 0 6mm; }
.strip span { flex: 1; }
.eyebrow { margin: 0; font-size: 9pt; font-weight: 700; color: #475569; }
h1 { font-size: 20pt; line-height: 1.15; margin: 1mm 0 1.5mm; }
h2 { font-size: 12.5pt; margin: 6.5mm 0 2mm; padding-bottom: 1.2mm; border-bottom: .3mm solid #cbd5e1; break-after: avoid; page-break-after: avoid; }
.muted { color: #475569; font-size: 9pt; margin: 1.5mm 0 0; }
.note { margin: 4mm 0 0; padding: 2.5mm 3.5mm; background: #fef3c7; border-left: 1mm solid #d97706; font-size: 9pt; }
.stats { display: grid; grid-template-columns: repeat(5, 1fr); margin: 5mm 0 0; border: .3mm solid #e2e8f0; border-radius: 2mm; background: #f8fafc; }
.stats div { padding: 3mm 3.5mm; border-left: .3mm solid #e2e8f0; }
.stats div:first-child { border-left: 0; }
.stats dt { font-size: 8pt; font-weight: 600; color: #475569; }
.stats dd { margin: 1mm 0 0; font-size: 16pt; font-weight: 700; font-variant-numeric: tabular-nums; }
table { width: 100%; border-collapse: collapse; font-size: 9pt; margin: 1.5mm 0 0; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th, td { text-align: left; padding: 1.3mm 2mm; border-bottom: .2mm solid #e2e8f0; vertical-align: top; }
th { background: #f1f5f9; font-size: 8pt; font-weight: 600; color: #334155; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.names td:first-child, .names th:first-child { white-space: nowrap; }
</style></head><body>
${sections.filter(Boolean).join('\n')}
</body></html>`;
};
