// =============================================================================
// Holds a past English question that the paper sets once per prescribed text as
// ONE question a student can answer on whichever text they studied.
//
//   node scripts/consolidatePerTextQuestions.mjs           # rewrite in place
//   node scripts/consolidatePerTextQuestions.mjs --check   # report, change nothing
//
// Then run `npm run content:canonicalise`.
//
// The paper prints one part per text, and each part names its own idea: a concept
// ("courage" for one novel, "resilience" for the next), a critic's view, a pair of
// ideas, or a feature for each form. The library held one question per part, so a
// student saw eleven or fourteen near-identical questions where the exam asks them
// one. Each set below becomes one question:
//
//   • its wording is the paper's, with the per-text idea replaced by a phrase that
//     points to the list ("the concept you have chosen for it"), and worded for any
//     text a student has studied, since a student's school may set another text or
//     the list may have changed since the paper;
//   • its scenario opens with that list, one line per text in the paper's order, so
//     a student finds the idea for their own text, or chooses the one that fits a
//     text not listed, and the marker reads it too;
//   • marker notes, errors and keywords are written for any text, because they reach
//     the student and the AI marker whatever text the student wrote on;
//   • every part's exemplars are kept, labelled with `prescribedText`, so the
//     sample-answer picker offers a ladder on the student's own text;
//   • it keeps the id of the set's first question, and every other id is recorded
//     in data/mergedPromptIds.ts, so attempts and drafts saved on a removed question
//     follow it to the merged one (see utils/mergedPrompts.ts).
//
// Sets whose parts print a different extract or screenshots for each text are not
// here: one question would have to carry every text's extract, and a question
// holds one scenario image. They stay one question per text.
//
// The script is idempotent: a set already merged keeps its parts and exemplars,
// and only its wording (question, the scenario's opening line, marker notes,
// errors and keywords) is brought up to date with the entry below.
// =============================================================================

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'public', 'courseData');
const aliasFile = join(root, 'data', 'mergedPromptIds.ts');
const check = process.argv.includes('--check');

/** "Prose Fiction — George Orwell, Nineteen Eighty-Four" → "Nineteen Eighty-Four"; poetry → the poet. */
const labelFromHscText = (hscText) => {
  const [form, rest] = hscText.split(' — ');
  const comma = rest.indexOf(', ');
  const author = comma === -1 ? rest : rest.slice(0, comma);
  if (/^Poetry$/.test(form) || comma === -1) return author;
  return rest
    .slice(comma + 2)
    .replace(/ from .*$/, '')
    .replace(/ \(.*$/, '');
};

const partOrder = (p) => {
  const m = /^(\d+)(?:\(([a-z])\))?/.exec(p.hscQuestionNumber);
  return Number(m[1]) * 100 + (m[2] ? m[2].charCodeAt(0) - 96 : 0);
};

/**
 * One entry per set. `ids` are the parts, any order; the merged question keeps the
 * lowest-numbered one. `item` reads a part's own idea from its question. `label`
 * names a part's text where its hscText cannot (pairs, and parts with no hscText).
 */
const GROUPS = [
  ...[
    ['HSCEnglishAdvanced.json', 95],
    ['HSCEnglishStandard.json', 158],
  ].map(([file, first]) => ({
    file,
    name: `2019 Common Module, ${file.includes('Advanced') ? 'Advanced' : 'Standard'}`,
    ids: Array.from(
      { length: 14 },
      (_, i) => `prompt-${file.includes('Advanced') ? 'ea' : 'en'}-${first + i}`
    ),
    hscQuestionNumber: '6(a)–(n)',
    question:
      'To what extent does the exploration of human experience in a text you have studied invite you to reconsider your understanding of the concept you have chosen for it?',
    lead: 'The paper set this question once for each prescribed text, each with its own concept, listed below. If you studied a listed text, use its concept; for any other text, choose the concept that fits it best.',
    item: (q) => /understanding of (.+)\?$/.exec(q)[1],
    markerNotes: [
      'Each part set one concept for one text. A student on a listed text works with the concept set for it; a student on any other text chooses one of the listed concepts and should make clear which. Either way the response stays with that one concept: an answer that drifts to another concept, or treats the concept as a general theme, has not answered the question.',
      'The question asks to what extent the text invites a reconsideration. The strongest answers show a common or earlier understanding of the concept, then how the text complicates, extends or qualifies it, and say where the reconsideration stops.',
      'The reconsideration comes from the exploration of human experience. Strong responses ground the concept in particular characters, voices or moments, and show how the composer’s choices of form and language shape the reader’s or audience’s response.',
      'A sustained judgement on the extent, tested against more than one part of the text, separates the top range from responses that agree with the question and then illustrate it.',
    ],
    commonStudentErrors: [
      'Defining the concept in general terms and then retelling the text, without showing how the text changes that understanding.',
      'Agreeing that the text invites a reconsideration without judging how far, so the “to what extent” is never answered.',
      'Moving between concepts, or writing about human experience in general, instead of staying with the one concept the response is built on.',
      'Relying on one scene or character, so the response cannot show how the whole text shapes the reconsideration.',
    ],
    keywords: ['human experience', 'reconsider', 'understanding', 'representation', 'composer'],
  })),
  {
    file: 'HSCEnglishAdvanced.json',
    name: '2019 Module B, Advanced',
    ids: [127, 128, 129, 130, 148, 149, 150, 151, 152, 153, 154, 155].map((n) => `prompt-ea-${n}`),
    hscQuestionNumber: '2–8',
    question:
      'To what extent does the view you have chosen align with your understanding of a text you have studied? In your response, make close reference to the text.',
    lead: 'The paper set this question once for each prescribed text, each with its own view of the text, listed below. If you studied a listed text, use its view; for any other text, choose the view that fits it best.',
    item: (q) => /^(‘.+?’)\s*To what extent/.exec(q)[1],
    markerNotes: [
      'Each part quoted a different view of one prescribed text. The response must test one view (the view set for the student’s text, or for a text not listed, the view they chose) and reach a verdict on how far it aligns with their understanding.',
      'Most views make more than one claim, such as three nouns or two contrasting ideas. Strong responses separate the claims, test each against particular moments in the text and say where the view holds and where it does not.',
      'Module B asks for an informed understanding of the text’s ideas and an evaluation of its distinctive language and stylistic qualities. The strongest answers show how the composer’s style supports or resists the view, rather than arguing from plot alone.',
      'The understanding is the student’s own, but it has to be argued from close reference. Answers that agree with the view in the opening and then illustrate it rarely reach the top rows.',
    ],
    commonStudentErrors: [
      'Agreeing with the view at the start and listing events that confirm it, without testing it against the text.',
      'Treating one word of the view as the whole view, so that its other claims are never discussed.',
      'Discussing the text’s themes in general terms, with the view mentioned only in the introduction and the conclusion.',
      'Quoting a character or narrator as if they gave the text’s final judgement, without considering how the composer frames that voice.',
    ],
    keywords: ['view', 'align', 'understanding', 'distinctive language', 'stylistic qualities'],
  },
  {
    file: 'HSCEnglishAdvanced.json',
    name: '2022 Module B, Advanced',
    ids: [135, 136, 137, 138, 164, 165, 166, 167, 168, 169, 170, 171].map((n) => `prompt-ea-${n}`),
    hscQuestionNumber: '2(a)–(l)',
    question:
      'How has your study of a text altered and expanded your understanding of the concept you have chosen for it? In your response, make detailed reference to the text you have studied. If you studied poetry, make detailed reference to at least TWO poems.',
    lead: 'The paper set this question once for each prescribed text, each with its own concept, listed below. If you studied a listed text, use its concept; for any other text, choose the concept that fits it best.',
    item: (q) => /understanding of (.+?)\? In your/.exec(q)[1],
    markerNotes: [
      'Each part set one concept for one text. The response must show how the study of the text has altered and expanded the student’s understanding of one concept (the concept set for their text, or for a text not listed, the concept they chose), not of the text’s themes in general.',
      '“Altered and expanded” asks for a change. Strong responses show a common or earlier understanding of the concept, then what the text adds to it, complicates or overturns.',
      'Module B values the text’s distinctive language and stylistic qualities. The best answers show, through detailed reference, how the composer’s choices of form, structure and language shape the new understanding.',
      'The poetry parts asked for detailed reference to at least two poems. A response on poetry that works from one poem has not met the question.',
    ],
    commonStudentErrors: [
      'Defining the concept and listing where it appears in the text, without showing how the understanding has changed.',
      'Treating the concept only in its narrowest sense, so the expansion the question asks for never appears.',
      'Retelling the text in order, with the concept named in each paragraph but not analysed.',
      'Relying on a definition from outside the text instead of the text’s own language and moments.',
    ],
    keywords: [
      'altered and expanded',
      'understanding',
      'distinctive qualities',
      'language',
      'form',
    ],
  },
  {
    file: 'HSCEnglishAdvanced.json',
    name: '2025 Module A, Advanced',
    ids: [122, 123, 124, 125, 126, 146, 147].map((n) => `prompt-ea-${n}`),
    hscQuestionNumber: '1(a)–(g)',
    question:
      'Evaluate the role of the concept you have chosen in enhancing your appreciation of the textual connections between a pair of texts you have studied. In your response, make close reference to both texts.',
    lead: 'The paper set this question once for each pair of prescribed texts, each with its own concept, listed below. If you studied a listed pair, use its concept; for any other pair, choose the concept that fits it best.',
    item: (q) => /^Evaluate the role of (.+?) in /.exec(q)[1],
    label: {
      'prompt-ea-122': 'King Richard III and Looking for Richard',
      'prompt-ea-123': 'Mrs Dalloway and The Hours',
      'prompt-ea-146': 'The Stranger and The Meursault Investigation',
      'prompt-ea-124': 'John Donne and W;t',
      'prompt-ea-125': 'John Keats and Bright Star',
      'prompt-ea-147': 'Ariel and Birthday Letters',
      'prompt-ea-126': 'The Tempest and Hag-Seed',
    },
    markerNotes: [
      'Each part set one concept for one pair of texts. The response must evaluate the role of one concept (the concept set for the student’s pair, or for a pair not listed, the concept they chose), judging how far it enhances appreciation of the textual connections, rather than tracing the concept through each text separately.',
      'Strong responses show the concept working at more than one level: as an idea in each text, and as part of how the later composer responds to the earlier text.',
      'Close reference to both texts is required throughout. The best answers set a moment in one text against a moment in the other and say what the connection reveals.',
      'Module A asks how composers are influenced by another text’s concepts and values. Top responses connect the concept to the contexts of both texts and to the later composer’s choices.',
    ],
    commonStudentErrors: [
      'Discussing the earlier text and then the later text in separate halves, so the connections between them are never evaluated.',
      'Treating the concept as a theme the two texts share without saying what it adds to an appreciation of their conversation.',
      'Describing the later text in general terms, with no particular scene, poem or technique.',
      'Stating that the concept enhances appreciation without judging how far, so the evaluation is announced but not carried out.',
    ],
    keywords: ['role', 'textual connections', 'appreciation', 'context', 'values'],
  },
  {
    file: 'HSCEnglishStandard.json',
    name: '2020 Module B, Standard',
    ids: Array.from({ length: 9 }, (_, i) => `prompt-en-${183 + i}`),
    hscQuestionNumber: '2–7',
    question:
      'In what ways does a text you have studied invite questions about the pair of ideas you have chosen for it?',
    lead: 'The paper set this question once for each prescribed text, each with its own pair of ideas, listed below. If you studied a listed text, use its pair; for any other text, choose the pair that fits it best.',
    item: (q) => /questions about (.+?)\?$/.exec(q)[1],
    markerNotes: [
      'Each part set one pair of ideas for one text. The response must deal with both ideas in one pair (the pair set for the student’s text, or for a text not listed, the pair they chose) and show the questions the text raises about them.',
      '“Invite questions” asks how the text opens the ideas up, so the strongest answers show what the text leaves unresolved, not only what it shows.',
      'The pair is often a tension. Strong responses explore how the two ideas bear on each other, rather than treating each in its own half of the response.',
      'Module B asks how a text’s distinctive qualities shape meaning. Top answers show, through well-chosen references, how the composer’s choices of form and language raise the questions.',
    ],
    commonStudentErrors: [
      'Discussing one idea of the pair and dropping the other.',
      'Retelling events without saying what questions the text raises.',
      'Giving the text a simple answer, such as a hero who wins, when the text leaves the question open.',
      'Listing techniques without saying how each one raises a question about the ideas.',
    ],
    keywords: [
      'invite questions',
      'distinctive qualities',
      'form',
      'language',
      'meaning',
      'composer',
    ],
  },
  {
    file: 'HSCEnglishStandard.json',
    name: '2019 Module A, Standard',
    ids: Array.from({ length: 6 }, (_, i) => `prompt-en-${172 + i}`),
    hscQuestionNumber: '1–6',
    question:
      'To what extent do you agree that the form of a text you have studied relies primarily on the feature set for that form to create cultural tension? In your response, make detailed reference to the text.',
    lead: 'The paper set one question for each form of text, such as ‘Prose fiction relies primarily on setting to create cultural tension.’ Use the feature set for the form of the text you studied. The feature for each form:',
    item: (q) => {
      const [, form, feature] = /^(.+?) relies primarily on (.+?) to create/.exec(q);
      return { form, feature };
    },
    line: (_label, { form, feature }) => `${form}: ${feature}`,
    label: {
      'prompt-en-172': 'Henry Lawson',
      'prompt-en-173': 'Contemporary Asian Australian Poets',
      'prompt-en-174': 'Pygmalion',
      'prompt-en-175': 'Unpolished Gem',
      'prompt-en-176': 'The Castle',
      'prompt-en-177': 'Reindeer in my Saami Heart',
    },
    markerNotes: [
      'Each question set one feature for one form, so the response must test the feature set for the form of the student’s text: setting for prose fiction, symbolism for poetry, characterisation for drama, storytelling for nonfiction, dialogue for film and images for media.',
      'Strong answers take the word “primarily” seriously and argue how far the feature carries the cultural tension, testing it against the text’s other features rather than agreeing or disagreeing outright.',
      'Module A asks how language shapes meaning about individuals and cultural groups. The best responses show, through close reading of particular moments, how the feature represents identity and culture.',
      'The cultural tension may sit within a family or a community as well as between cultures. Answers that locate it precisely and follow it through the text reach the upper rows.',
    ],
    commonStudentErrors: [
      'Retelling events without saying how the feature creates cultural tension.',
      'Agreeing or disagreeing outright without testing the word “primarily”.',
      'Writing about a feature other than the one set for the form, or about culture in general.',
      'Treating a character as a type of their culture rather than as a person whose place in it the text examines.',
    ],
    keywords: ['cultural tension', 'form', 'identity', 'culture', 'language', 'representation'],
  },
  {
    file: 'HSCEnglishStandard.json',
    name: '2024 Module A, Standard',
    // Already held as one question per concept, each answered on several texts; their
    // exemplars already name their text. The paper's parts run (a)–(k) in the order
    // the texts are listed, so each text takes its letter from its question's list.
    ids: ['prompt-en-140', 'prompt-en-142', 'prompt-en-144'],
    fromSamples: true,
    hscQuestionNumber: '1(a)–(k)',
    question:
      'How does your study of a text inform your understanding of the concept you have chosen for it and its connection to culture? In your response, make close reference to the text you have studied.',
    lead: 'The paper set this question once for each prescribed text, each with its own concept, listed below. If you studied a listed text, use its concept; for any other text, choose the concept that fits it best.',
    item: (q) => /understanding of (.+?) and its connection to culture/.exec(q)[1],
    markerNotes: [
      'The question asks how the student’s study of the text informs an understanding, so strong responses move from what the text shows to what the student now understands about their concept (place, family or change: the one set for their text, or for a text not listed, the one they chose) and its connection to culture.',
      'The concept must stay at the centre of the response. Answers that drift into a general discussion of identity or culture, without returning to the concept, sit in the middle rows.',
      'Module A asks how language shapes meaning about individuals and cultural groups. The best responses show, through close reference to particular moments, how the text’s language and form represent the concept and its connection to culture.',
      'A personal understanding is asked for, so a thesis the student owns, developed across the response, reaches the upper rows more surely than a list of techniques.',
    ],
    commonStudentErrors: [
      'Writing about identity or culture in general without returning to the concept.',
      'Retelling the text without saying how it informs an understanding of the concept.',
      'Listing techniques without saying how each shapes meaning about the concept and culture.',
      'Treating the connection to culture as a closing sentence rather than the line of the argument.',
    ],
    keywords: [
      'culture',
      'connection to culture',
      'identity',
      'belonging',
      'language',
      'representation',
    ],
  },
];

/** Fields every part of a set must share, or one question cannot stand for them. */
const SHARED = [
  'totalMarks',
  'verb',
  'markingCriteria',
  'hscYear',
  'hscSection',
  'scenario',
  'bandCeiling',
  'isPastHSC',
];

const files = new Map();
const load = (file) => {
  if (!files.has(file)) files.set(file, JSON.parse(readFileSync(join(dataDir, file), 'utf8')));
  return files.get(file);
};

const aliases = {};
const report = [];
let changed = false;

for (const group of GROUPS) {
  const courses = load(group.file);
  const keepId = group.ids[0];
  // Find every part and the dot point it sits under.
  const found = new Map();
  for (const course of courses)
    for (const topic of course.topics)
      for (const subTopic of topic.subTopics)
        for (const dotPoint of subTopic.dotPoints)
          for (const prompt of dotPoint.prompts ?? [])
            if (group.ids.includes(prompt.id)) found.set(prompt.id, { prompt, dotPoint });

  for (const id of group.ids.slice(1)) aliases[id] = keepId;

  const kept = found.get(keepId)?.prompt;
  if (found.size === 1 && kept?.hscQuestionNumber === group.hscQuestionNumber) {
    const [, ...rest] = (kept.scenario ?? '').split('\n');
    const reworded = {
      ...kept,
      question: group.question,
      markerNotes: group.markerNotes,
      commonStudentErrors: group.commonStudentErrors,
      keywords: group.keywords,
      scenario: [group.lead, ...rest].join('\n'),
    };
    if (JSON.stringify(reworded) === JSON.stringify(kept)) {
      report.push(`${group.name}: already one question (${keepId})`);
    } else {
      const { dotPoint } = found.get(keepId);
      dotPoint.prompts = dotPoint.prompts.map((prompt) =>
        prompt.id === keepId ? reworded : prompt
      );
      changed = true;
      report.push(`${group.name}: wording brought up to date (${keepId})`);
    }
    continue;
  }
  const missing = group.ids.filter((id) => !found.has(id));
  if (missing.length) throw new Error(`${group.name}: parts not found: ${missing.join(', ')}`);

  const parts = group.ids
    .map((id) => found.get(id).prompt)
    .sort((a, b) => partOrder(a) - partOrder(b));
  const dotPoint = found.get(keepId).dotPoint;
  for (const part of parts) {
    if (found.get(part.id).dotPoint !== dotPoint)
      throw new Error(`${group.name}: ${part.id} sits under another dot point`);
    for (const field of SHARED)
      if (JSON.stringify(part[field]) !== JSON.stringify(kept[field]))
        throw new Error(`${group.name}: ${part.id} differs from ${keepId} in ${field}`);
  }

  const labelOf = (part) => group.label?.[part.id] ?? labelFromHscText(part.hscText);
  const lines = group.fromSamples
    ? parts
        .flatMap((part) => {
          // Each text in the part's exemplars, in order, against the part's letters in order.
          const letters = [...part.hscQuestionNumber.matchAll(/\(([a-z])\)/g)].map((m) => m[1]);
          const texts = [
            ...new Set((part.sampleAnswers ?? []).map((sample) => sample.prescribedText)),
          ];
          if (texts.length !== letters.length)
            throw new Error(
              `${group.name}: ${part.id} has ${texts.length} texts for ${letters.length} parts`
            );
          const item = group.item(part.question);
          return texts.map((text, i) => ({ letter: letters[i], line: `- ${text}: ${item}` }));
        })
        .sort((a, b) => a.letter.localeCompare(b.letter))
        .map(({ line }) => line)
    : parts.map((part) => {
        const item = group.item(part.question);
        return `- ${group.line ? group.line(labelOf(part), item) : `${labelOf(part)}: ${item}`}`;
      });
  const outcomes = [...new Set(parts.flatMap((p) => p.linkedOutcomes ?? []))];
  const sampleAnswers = parts.flatMap((part) =>
    (part.sampleAnswers ?? []).map((sample) =>
      group.fromSamples ? sample : { ...sample, prescribedText: labelOf(part) }
    )
  );

  const merged = {
    ...kept,
    question: group.question,
    linkedOutcomes: outcomes,
    markerNotes: group.markerNotes,
    commonStudentErrors: group.commonStudentErrors,
    keywords: group.keywords,
    scenario: `${group.lead}\n${lines.join('\n')}${kept.scenario ? `\n\n${kept.scenario}` : ''}`,
    sampleAnswers,
    hscQuestionNumber: group.hscQuestionNumber,
  };
  delete merged.hscText;

  dotPoint.prompts = dotPoint.prompts.flatMap((prompt) =>
    prompt.id === keepId ? [merged] : group.ids.includes(prompt.id) ? [] : [prompt]
  );
  changed = true;
  report.push(
    `${group.name}: ${parts.length} parts → ${keepId} (${group.hscQuestionNumber}), ${sampleAnswers.length} exemplars`
  );
}

const aliasSource = `// Generated by scripts/consolidatePerTextQuestions.mjs. Do not edit by hand.
//
// Questions that were merged into another: each key is a question id the library
// no longer holds, and its value is the question that now stands for it. A
// student's attempts and drafts saved on a removed question follow it here (see
// utils/mergedPrompts.ts).
export const MERGED_PROMPT_IDS: Readonly<Record<string, string>> = {
${Object.entries(aliases)
  .map(([from, to]) => `  '${from}': '${to}',`)
  .join('\n')}
};
`;

for (const line of report) console.log(line);
let aliasChanged = false;
try {
  aliasChanged = readFileSync(aliasFile, 'utf8') !== aliasSource;
} catch {
  aliasChanged = true;
}
if (check) {
  if (changed || aliasChanged) {
    console.error(
      'Per-text questions are not consolidated. Run node scripts/consolidatePerTextQuestions.mjs'
    );
    process.exit(1);
  }
} else {
  for (const [file, courses] of files)
    writeFileSync(join(dataDir, file), `${JSON.stringify(courses, null, 2)}\n`);
  if (aliasChanged) writeFileSync(aliasFile, aliasSource);
}
