# Brief: extract one year's HSC paper, word for word

You are given `pdftotext -layout` text of one NESA HSC paper (`<paper>.txt`) and its marking guidelines
(`<paper>-mg.txt`). The PDFs sit beside them if you need to look at a page layout (`pdftotext -f N -l N -layout`).
Write one JSON file, the extract, to the path you were given. **Do not edit the repository and do not run git.**

## What to extract

Every **written-response part** (short answer, extended response, essay). Leave out, and list in `skipped` with a
reason:

- multiple-choice (Section I) — one entry, `{"number": "1–20", "reason": "Section I multiple-choice"}`;
- parts answered by drawing, plotting, labelling, completing a table, flow chart, Punnett square or diagram;
- parts whose stimulus NESA withheld for copyright (the paper says so, or the stimulus is blank);
- in a **science course** (Biology, Chemistry, Physics, Earth and Environmental Science, Investigating Science),
  calculation-only parts ("Calculate…", "Determine the value…", "Show that…", "Use calculations to…"). The
  owner does not want calculation questions in this app; a part with one numeric step inside a mainly written
  answer is kept. `tests/unit/scienceWrittenOnly.test.ts` holds the line.

A part with a printed figure, graph, table or photograph is **kept**: set `"kind": "visual"`, `"needsStimulus": true`,
and in `stimulus` write a plain description of the figure (axes, units, values read off it, labels, rows), never
what it implies or what the student is asked to work out. Otherwise `"kind": "text"`.

## Shape

```json
{
  "year": 2026,
  "course": "<course name as the paper prints it>",
  "papers": ["2026-hsc-<subject>.pdf", "2026-hsc-<subject>-mg.pdf"],
  "skipped": [{ "number": "1–20", "reason": "Section I multiple-choice" }],
  "edits": [],
  "questions": [
    {
      "number": "21(a)",
      "section": "II",
      "sectionHeading": "Section II (56 marks). Attempt Questions 21–30. Allow about 1 hour and 35 minutes for this section.",
      "marks": 3,
      "kind": "text",
      "needsStimulus": false,
      "stem": "<the question, word for word>",
      "stimulus": "<text the student reads to answer, word for word; \"\" if none>",
      "assessedOn": ["<each bullet of 'In your answer you will be assessed on how well you:'>"],
      "criteria": [
        { "marks": "3", "text": "<top row, bullets joined with '; '>" },
        { "marks": "2", "text": "..." },
        { "marks": "1", "text": "..." }
      ],
      "sampleAnswer": "<NESA's 'Sample answer:' word for word, or \"\">",
      "answersCouldInclude": ["<each 'Answers could include:' bullet>"]
    }
  ]
}
```

## Rules (each has gone wrong before)

1. **Word for word.** Copy stems, stimuli, criteria and sample answers exactly, typos included ("establised").
   Do not fix grammar, spelling or punctuation. Use NESA's characters (– — ’ “ ”) as printed.
2. **Strip layout noise.** pdftotext interleaves the mark column, page numbers, "Office Use Only", dotted answer
   lines and running heads into sentences. None of that belongs in a string. Stray 1–2 digit numbers inside a
   sentence are almost always the mark column.
3. **Number** as printed without "Q": `"21"`, `"21(a)"`, `"31"`. A part (a), (b) of one question is its own entry.
   A two-paper course repeats numbers: add `"key": "p1-1"` / `"p2-1"`.
4. **sectionHeading** is the section's heading from the paper's cover or section page, one line, with the
   question number left out: `"Section III (24 marks). Attempt BOTH Question 31 and Question 32. Allow about 50
minutes for this section."`. Keep the course's earlier form where one exists (look at `hscSection` on that
   course's past questions in `public/courseData/`). A question's own title (an option name such as
   "Question 26 — Consumers (25 marks)") is not part of the section heading; the dot point carries the topic.
5. **A shared stimulus** used by several parts is repeated in full in each part's `stimulus`.
6. **Criteria ladders** run from the part's total down to 1 with no gaps, top row first. The marking guidelines'
   criteria table is laid out in two columns; pdftotext often puts the mark label in the middle of its block, so the
   last bullets of a band drift into the band below. Read each long guide (7+ marks) against the PDF page
   (`pdftotext -f N -l N` without `-layout`, or `-raw`) and make sure every bullet is in the right band. A typical
   long guide has 3–4 bullets in the top bands and 1–2 in the bottom one.
7. **Rows open with a third-person verb.** Only a row's _first_ bullet: a later bullet such as "; May provide an
   example" stays exactly as printed (rewording it to "Provides an example" changes what the row demands). The app requires each criteria row to start with a capitalised
   third-person verb ("Explains", "Provides", "Demonstrates"). If NESA's row does not ("Any relevant information",
   "Demonstrate some…"), reword only the opening word or two and record it in `edits`:
   `"22: row 1 'Any relevant information' -> 'Provides any relevant information'"`.
8. **sampleAnswer** is only NESA's printed "Sample answer:" text. A "Note: Students may…" line after it is not part
   of the sample. "Answers could include:" bullets go in `answersCouldInclude`, never in `sampleAnswer`.
9. **Marks** come from the paper's "(N marks)" label; check each section's parts add to the section total.

## Check before you finish

Run, from the repository root, until it reports no problems:

```
npx tsx scripts/verifyPastPaperExtract.mts <paper.txt> <paper-mg.txt> <your extract.json>
```

Then report: the number of parts extracted, the skipped list, the edits list, and any long guide where you were
unsure which band a bullet belongs to (with the page number).
