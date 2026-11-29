# Brief: write the app's fields for one year's past HSC questions

You are given a verified **extract** (one year's written-response parts, word for word from NESA) and a
**dot-point list** for the shipped course (`dotpoints.txt`: id, year, topic › sub-topic, description, the outcomes
its questions link to, and how many past questions it already has). Write one JSON file, the writer file, to the
path you were given. **Do not edit the repository and do not run git.** The builder
(`.claude/skills/build-course-data/tools/build_past.py`) turns the extract and your file into questions.

## Shape

One entry per extract part, keyed by its `key` if it has one, otherwise its `number`:

```json
{
  "21(a)": {
    "dpId": "dp-…",
    "verb": "EXPLAIN",
    "linkedOutcomes": ["H4.1"],
    "keywords": ["…", "…", "…", "…"],
    "markerNotes": ["…", "…"],
    "commonStudentErrors": ["…", "…"],
    "samples": [
      {
        "mark": 3,
        "answer": "<NESA's sample answer verbatim, if the extract has one>",
        "feedback": "…"
      },
      { "mark": 2, "answer": "…", "feedback": "…" },
      { "mark": 1, "answer": "…", "feedback": "…" }
    ],
    "_sources": ["<where each fact in your written answers comes from>"],
    "_unverified": ["<any claim you could not confirm>"]
  },
  "27": { "skip": "<reason, only if no dot point covers it>" }
}
```

## Rules

1. **dpId**: the dot point the part assesses. Prefer the most specific statement; match what the part asks the
   student to _do_, not a word in the stimulus. Use a Year 11 dot point only if nothing in Year 12 covers it.
   If no dot point covers the part at all, write `{"skip": "…"}` instead of forcing a match. In a science course,
   skip a calculation-only part the same way; never store CALCULATE there.
2. **verb**: a canonical command term in capitals from `data/commandTerms.ts`. Use the stem's own verb when it is
   one. Exam-form stems store the nearest: EXPLAIN for How/Why, OUTLINE for "What is the purpose of…", INTERPRET
   for "What does … indicate", ASSESS or DISCUSS for "To what extent". Floors by length: 7–9 marks need Tier 3 or
   higher, 10–14 marks Tier 4, 15+ marks Tier 5 (`minimumTierForMarks` in `utils/`), so a 12-mark "Explain" stores
   ANALYSE or ASSESS (whichever the criteria reward), never EXPLAIN.
3. **linkedOutcomes**: copy the outcomes listed for that dot point in `dotpoints.txt`. If none are listed, choose
   1–3 from the course's outcomes that fit (the list ends `dotpoints.txt`).
4. **keywords** (4–10): the syllabus terms a top answer uses. Include the key terms of the dot point and stem.
   Every keyword must appear in the full-mark answer, word for word, or it will be flagged as missing.
   A bare generic word ("development", "technique", "change") is dropped by the app's off-syllabus term filter
   and fails `tests/unit/shippedSyllabusTerms.test.ts`; use the syllabus phrase ("training and development"). Task wording ("close reference", "to what extent")
   is not a term either.
5. **markerNotes** (2–4) and **commonStudentErrors** (2–4): short, specific to this part, in the voice of a senior
   marker. If NESA's sample answer has a factual slip, say so in a marker note.
6. **samples**: a full-mark answer, then lower ones at distinct whole marks. For 1–2 mark parts two samples
   (full and 1); otherwise three (full, a middle mark, a low mark: 5/3/1, 8/5/2, 12/7/3, 20/12/5).
   - **If the extract has a `sampleAnswer`, the full-mark sample is it, character for character.** Do not tidy it.
   - Otherwise write a full-mark answer that meets every bullet of the top criteria row. Aim near NESA's own
     length: about 20 / 33 / 54 / 74 / 93 / 125 / 202 words for 1–6 and 8 marks, about 350 words for 12 marks,
     550 for 15, 700 for 20. Use `answersCouldInclude` from the extract for content.
   - Each lower sample is **shorter** than the one above it and shows the flaws of its criteria row (vague,
     descriptive instead of explaining, one side only, no example), not just fewer words.
   - **feedback** (1–3 sentences) names the criteria row it meets, quotes or points to the part of the answer that
     earns it, and says what would lift it to the next row.
7. **Facts.** No invented statistics, studies, organisations, dates, laws or cases. Use only well-established
   facts you are sure of for NSW/Australia and name them generally if unsure ("a national health promotion
   campaign"). List every specific claim in `_sources`, and anything you are not sure of in `_unverified` — then
   leave it out of the answer.
8. **Writing.** British/Australian English (analyse, organisation, behaviour, centre, programme for a TV show only,
   program otherwise). Plain paragraphs: no headings, no bold, no mention of marks or bands. No filler ("delve",
   "tapestry", "In conclusion,"). Quotations 8 words or fewer.

## Check before you finish

Run from the repository root until it prints no `PROBLEM` lines (without `--write` it changes nothing):

```
python3 .claude/skills/build-course-data/tools/build_past.py --course public/courseData/<File>.json \
  --extract <extract.json> --writer <your writer.json> --prefix <prefix>
```

Then report: each part → dot point, any skips with reasons, and every `_unverified` item.
