import { CommandTermInfo, PromptVerb } from '../types';
import { marksLabel } from '../utils/marksLabel';

export const TIER_GROUPS = [
  {
    title: 'Remember & List',
    subtitle: 'Recall the facts, names and data you know, and keep it short.',
    emoji: '🧠',
    tier: 1,
    maxBand: 1,
  },
  {
    title: 'Define & Describe',
    subtitle: 'Show what something is and what it looks like, in your own words.',
    emoji: '📝',
    tier: 2,
    maxBand: 2,
  },
  {
    title: 'Explain & Compare',
    subtitle: 'Link the causes and effects, and show how things connect and compare.',
    emoji: '🔗',
    tier: 3,
    maxBand: 3,
  },
  {
    title: 'Analyse & Apply',
    subtitle: 'Break ideas apart, then put what you know to work in new situations.',
    emoji: '🔍',
    tier: 4,
    maxBand: 4,
  },
  {
    title: 'Discuss, Assess & Justify',
    subtitle: 'Build an argument, weigh up the evidence and take a clear position.',
    emoji: '⚖️',
    tier: 5,
    maxBand: 5,
  },
  {
    title: 'Evaluate, Synthesise & Create',
    subtitle: 'Make your own judgement, bring ideas together and create new understanding.',
    emoji: '🏆',
    tier: 6,
    maxBand: 6,
  },
];

/**
 * A one-word label for a cognitive tier, for table headers and heatmap columns
 * where the full `TIER_GROUPS` title is too long.
 *
 * Derived from that title rather than written out again. Two admin components
 * previously kept their own hand-written copies, and both had drifted: tier 3
 * (`Explain & Compare`) was labelled "Apply", which is a tier-4 verb, and tier 5
 * (`Discuss, Assess & Justify`) was labelled "Synthesise", which is a tier-6
 * verb. Because each wrong label named a tier that also appears in the same
 * table, the mistake read as self-consistent — a teacher acting on
 * "Noah — Synthesise 20%" would have been looking at his Discuss/Assess/Justify
 * work, with his actual synthesis in the column marked "Evaluate".
 */
export const tierShortLabel = (tier: number): string => {
  const group = TIER_GROUPS.find((g) => g.tier === tier);
  // The title's first word is the tier's defining verb in every group; the rest
  // ("& Compare", ", Assess & Justify") is elaboration.
  return group ? group.title.split(/[\s,&]+/)[0] : `Tier ${tier}`;
};

export const commandTermsList: CommandTermInfo[] = [
  // --- Tier 1: Remember & List ---
  {
    term: 'IDENTIFY',
    definition: 'Recognise and name something. No explanation or elaboration required.',
    tip: "Name it in a word or a short sentence, then stop.\nDon't explain. Extra detail won't earn any extra marks.",
    tier: 1,
    markRange: [1, 2],
    charRange: [100, 300],
    pageEstimate: '1/4 or less',
    timeRange: [2, 4],
    syllabusTerms: [1, 2],
    bandDiscrimination:
      'Markers are checking one thing: is the name right? A wrong name earns nothing however much you write around it, and a right name needs nothing added to it.',
    genericMarkingGuide: ['1 mark: Correctly identifies the item or concept'],
    structuralKeywords: ['is', 'are', 'named'],
    exampleQuestion: 'Identify three renewable energy sources from the text provided.',
  },
  {
    term: 'RECALL',
    definition: 'Present remembered facts, ideas, or experiences without elaboration.',
    tip: "Write the facts down as a list or in short sentences.\nDon't elaborate. Accuracy earns the marks, not length.",
    tier: 1,
    markRange: [1, 2],
    charRange: [150, 400],
    pageEstimate: '1/4',
    timeRange: [2, 4],
    syllabusTerms: [1, 2],
    bandDiscrimination:
      'Accuracy, and nothing else. A half-remembered fact hedged with “something like” reads as a guess — state what you know plainly and move on.',
    genericMarkingGuide: ['1 mark: Correctly recalls the specific fact or idea'],
    structuralKeywords: ['state', 'list'],
    exampleQuestion: 'Recall the formula for calculating the area of a circle.',
  },
  {
    term: 'RECOUNT',
    definition: 'Retell a sequence of events in the order they occurred.',
    tip: "Retell the events in the order they happened.\nUse time markers like these:\nfirst, then, next, finally.\nDon't explain why things happened unless the question asks.",
    tier: 1,
    markRange: [1, 3],
    charRange: [200, 600],
    pageEstimate: '1/4-1/2',
    timeRange: [2, 5],
    syllabusTerms: [2, 3],
    bandDiscrimination:
      'Order is the mark. Every event can be correct and still score poorly if it arrives out of sequence, because the marker is following the chronology, not the detail.',
    genericMarkingGuide: [
      '2-3 marks: Accurately recounts the key events in sequence',
      '1 mark: Lists some of the events',
    ],
    structuralKeywords: ['then', 'after', 'following', 'next'],
    exampleQuestion: 'Recount the events leading up to the signing of the treaty.',
  },
  {
    term: 'CALCULATE',
    definition: 'Ascertain/determine from given facts, figures or information.',
    tip: "Write the formula, put in your values, then solve and add units.\nDon't skip the working. It earns marks even when the final answer is wrong.",
    tier: 1,
    markRange: [1, 3],
    charRange: [100, 400],
    pageEstimate: '3-5 lines',
    timeRange: [2, 5],
    syllabusTerms: [1, 2],
    bandDiscrimination:
      'Working earns marks even when the answer is wrong. Show the formula, show the substitution, and put units on the result — a bare number risks everything on one line.',
    genericMarkingGuide: [
      '3 marks: Correctly calculates the answer, showing working and units',
      '2 marks: Applies a correct method with working, but the answer or units are incorrect',
      '1 mark: Identifies a correct method or formula',
    ],
    structuralKeywords: ['equals', 'result', 'sum', 'formula'],
    exampleQuestion: 'Calculate the velocity of the car based on the distance and time provided.',
  },
  {
    term: 'EXTRACT',
    definition: 'Select and present specific information from a given source, graph, or stimulus.',
    tip: "Pull the exact figure or words from the source and say what they show.\nDon't interpret or add your own knowledge. The answer is in the source.",
    tier: 1,
    markRange: [1, 3],
    charRange: [150, 500],
    pageEstimate: '1/4-1/2',
    timeRange: [2, 5],
    syllabusTerms: [1, 2],
    bandDiscrimination:
      'Relevance, not quantity. Take only what the question asked for from the source; copying a whole row or paragraph shows you have not decided which part matters.',
    genericMarkingGuide: ['1 mark: Extracts the correct information'],
    structuralKeywords: ['from', 'data', 'source'],
    exampleQuestion: 'Extract the population data for 1990 from the table.',
  },

  // --- Tier 2: Define & Describe ---
  {
    term: 'DEFINE',
    definition:
      'State the precise meaning of a word, term, or concept, including its essential qualities.',
    tip: "Give the precise meaning in one sentence. Use the syllabus wording where you can.\nInclude the feature that sets the term apart.\nDon't define a word with itself or with a loose synonym.",
    tier: 2,
    markRange: [1, 3],
    charRange: [200, 500],
    pageEstimate: '1/4-1/2',
    timeRange: [2, 5],
    syllabusTerms: [2, 3],
    bandDiscrimination:
      'Precision. A definition that would fit the term beside it has not defined anything — name the essential quality that makes this thing itself.',
    genericMarkingGuide: [
      '2 marks: Provides a comprehensive definition that includes the essential qualities',
      '1 mark: Provides a basic definition',
    ],
    structuralKeywords: ['means', 'refers to', 'is defined as'],
    exampleQuestion: "Define the term 'osmosis'.",
  },
  {
    term: 'OUTLINE',
    definition: 'Sketch the main features or general principles of a topic without fine detail.',
    tip: "Give the main points in order, one sentence each.\nDon't add examples or fine detail. An outline shows the broad shape.",
    tier: 2,
    markRange: [2, 4],
    charRange: [400, 900],
    pageEstimate: '1/2',
    timeRange: [4, 7],
    syllabusTerms: [3, 4],
    bandDiscrimination:
      'Coverage beats depth. Every main feature present in brief scores above two explored well, because an outline is judged on the shape of the whole.',
    genericMarkingGuide: [
      '2+ marks: Outlines each main feature accurately, with one mark for each feature outlined',
      '1 mark: Outlines one main feature',
    ],
    structuralKeywords: ['mainly', 'features', 'overview', 'briefly'],
    exampleQuestion: 'Outline the main stages of the water cycle.',
  },
  {
    term: 'DESCRIBE',
    definition: 'Provide characteristics and features.',
    tip: "Give the main features or characteristics, each with a specific detail.\nCover what it is, what its parts do and how it works.\nDon't explain causes or judge. Describing means saying what something is like.",
    tier: 2,
    markRange: [2, 4],
    charRange: [500, 1000],
    pageEstimate: '1/2',
    timeRange: [4, 7],
    syllabusTerms: [3, 5],
    bandDiscrimination:
      'Specificity. “Large and colourful” describes almost anything; the marks are in characteristics precise enough that a reader could pick your subject out of a line-up.',
    genericMarkingGuide: [
      '3+ marks: Provides a detailed description of the features',
      '1-2 marks: Identifies characteristics',
    ],
    structuralKeywords: ['characteristics', 'features', 'consists of', 'looks like'],
    exampleQuestion: 'Describe the appearance and properties of sedimentary rock.',
  },
  {
    term: 'SUMMARISE',
    definition: 'Express, concisely, the relevant details.',
    tip: "State the key points in as few words as you can.\nKeep the order and emphasis of the original.\nDon't include examples, quotations or your own opinion.",
    tier: 2,
    markRange: [2, 4],
    charRange: [300, 700],
    pageEstimate: '1/4-1/2',
    timeRange: [4, 7],
    syllabusTerms: [3, 4],
    bandDiscrimination:
      'What you leave out. A summary that keeps the examples and the elaboration is just a shorter copy — the judgement being marked is which ideas were the important ones.',
    genericMarkingGuide: [
      '2+ marks: Concisely links the main points without unnecessary detail',
      '1 mark: Identifies the main points',
    ],
    structuralKeywords: ['in summary', 'briefly', 'overall', 'key points'],
    exampleQuestion: "Summarise the author's main argument in the first chapter.",
  },
  {
    term: 'CLARIFY',
    definition: 'Make a statement or situation less confused and more comprehensible.',
    tip: 'Restate the idea in plain words, one step at a time.\nBridge from the confusing version to the clear one:\n"In other words, ..."\nDon\'t add new information. The aim is to make the same idea easier to follow.',
    tier: 2,
    markRange: [2, 4],
    charRange: [400, 900],
    pageEstimate: '1/2',
    timeRange: [4, 7],
    syllabusTerms: [3, 4],
    bandDiscrimination:
      'Whether the confusion is actually gone. Name the ambiguity first, then resolve it; restating the original in different words leaves the reader where they started.',
    genericMarkingGuide: [
      '2+ marks: Clearly explains the point to resolve the confusion',
      '1 mark: Identifies the ambiguity',
    ],
    structuralKeywords: ['specifically', 'meaning', 'clarification', 'in other words'],
    exampleQuestion: 'Clarify the difference between a bill and an act of parliament.',
  },
  {
    term: 'CLASSIFY',
    definition: 'Arrange or sort into classes or categories based on shared characteristics.',
    tip: "Name each category, then place each item in one.\nSay which shared feature puts an item in its group.\nDon't just list the items. The sorting is what earns the marks.",
    tier: 2,
    markRange: [2, 4],
    charRange: [400, 900],
    pageEstimate: '1/2',
    timeRange: [4, 7],
    syllabusTerms: [3, 5],
    bandDiscrimination:
      'The basis of the sort. Correct groups earn the mark, but the marker looks for the shared characteristic you sorted on — categories with no stated principle read as guesswork.',
    genericMarkingGuide: [
      '2 marks: Correctly classifies and justifies the classification where required',
      '1 mark: Correctly classifies',
    ],
    structuralKeywords: ['category', 'class', 'group', 'type'],
    exampleQuestion: 'Classify the following animals as either mammals, reptiles, or amphibians.',
  },

  // --- Tier 3: Explain & Compare ---
  {
    term: 'EXPLAIN',
    definition:
      'Relate cause and effect; make the relationships between things evident; provide why and/or how.',
    tip: "Say what happens, then why or how it happens.\nLink each point to the next with cause and effect words:\nbecause, leads to, results in, therefore.\nDon't list facts on their own. The links between them are the explanation.",
    tier: 3,
    markRange: [3, 6],
    charRange: [600, 1400],
    pageEstimate: '1/2-3/4',
    timeRange: [5, 11],
    syllabusTerms: [4, 6],
    bandDiscrimination:
      'The link, not the two ends. Naming a cause and naming an effect is a low-band answer; the marks live in the sentence that says how one produces the other.',
    genericMarkingGuide: [
      '3-4 marks: Explains the link between the cause and its effect, with accurate and relevant detail',
      '2 marks: Identifies both the cause and the effect',
      '1 mark: Identifies the cause or the effect',
    ],
    structuralKeywords: ['because', 'therefore', 'consequently', 'due to', 'leads to'],
    exampleQuestion: 'Explain why the Industrial Revolution began in Britain.',
  },
  {
    term: 'COMPARE',
    definition: 'Show how things are similar or different.',
    tip: 'Take one feature at a time and set both things against it.\nUse a balanced structure:\n"Both X and Y ... However, X ... whereas Y ..."\nDon\'t describe one thing and then the other. Put them side by side.',
    tier: 3,
    markRange: [3, 6],
    charRange: [800, 1800],
    pageEstimate: '3/4-1',
    timeRange: [5, 11],
    syllabusTerms: [5, 7],
    bandDiscrimination:
      'Both halves, held together. Similarities and differences are both required, and a response that lists one and then the other scores below one that sets them side by side.',
    genericMarkingGuide: [
      '4+ marks: Identifies similarities and differences and draws a synthesis or conclusion',
      '2-3 marks: Identifies similarities and differences',
      '1 mark: Identifies a similarity or a difference',
    ],
    structuralKeywords: ['similarly', 'likewise', 'however', 'whereas', 'both'],
    exampleQuestion: 'Compare the themes of love in Romeo and Juliet and The Great Gatsby.',
  },
  {
    term: 'CONTRAST',
    definition: 'Show how things are different or opposite.',
    tip: "Take one feature at a time and show how the two differ.\nUse words that mark a difference:\nunlike, whereas, in contrast, on the other hand.\nDon't spend words on similarities. The question asks for differences.",
    tier: 3,
    markRange: [3, 5],
    charRange: [600, 1400],
    pageEstimate: '1/2-3/4',
    timeRange: [5, 9],
    syllabusTerms: [4, 6],
    bandDiscrimination:
      'Differences only, each one explained. Slipping in similarities spends words on marks you cannot earn here, and a bare list without the “whereas” does half the job.',
    genericMarkingGuide: [
      '2+ marks: Explains each valid point of contrast',
      '1 mark: Identifies a difference',
    ],
    structuralKeywords: ['unlike', 'on the other hand', 'conversely', 'differs'],
    exampleQuestion: 'Contrast the political systems of a democracy and a dictatorship.',
  },
  {
    term: 'DEMONSTRATE',
    definition: 'Show by example.',
    tip: "State the idea, then show it at work in a specific example.\nChoose an example from the syllabus or the stimulus where you can.\nDon't leave the example to speak for itself. Say how it shows the idea.",
    tier: 3,
    markRange: [3, 6],
    charRange: [800, 1600],
    pageEstimate: '3/4',
    timeRange: [5, 11],
    syllabusTerms: [4, 6],
    bandDiscrimination:
      'Whether the example actually shows the concept working. A relevant example carries the marks; a generic one bolted to a correct definition shows knowledge, not demonstration.',
    genericMarkingGuide: [
      '2+ marks: Provides a clear, relevant example showing the concept in action',
      '1 mark: States the concept',
    ],
    structuralKeywords: ['for example', 'such as', 'shown by', 'illustrates'],
    exampleQuestion: 'Demonstrate how to safely handle chemicals in the laboratory.',
  },
  {
    term: 'PREDICT',
    definition: 'Suggest what may happen based on available information or evidence.',
    tip: 'State what is likely to happen, then the evidence that points to it.\nStart from the data or trend given:\n"Based on ..., it is likely that ..."\nDon\'t guess. A prediction needs evidence behind it.',
    tier: 3,
    markRange: [2, 4],
    charRange: [400, 900],
    pageEstimate: '1/2',
    timeRange: [4, 7],
    syllabusTerms: [3, 4],
    bandDiscrimination:
      'What the prediction rests on. Anyone can name an outcome — the marks are for tying it to the evidence or trend in front of you rather than to general expectation.',
    genericMarkingGuide: [
      '2 marks: Justifies the prediction using the available information',
      '1 mark: States a prediction',
    ],
    structuralKeywords: ['likely', 'will', 'expect', 'outcome'],
    exampleQuestion: 'Predict the outcome of the reaction if the temperature is doubled.',
  },
  {
    term: 'ACCOUNT',
    definition:
      'State reasons for; report on. Give an account of; narrate a series of events or transactions.',
    tip: 'Give the reasons in the order they led to the outcome.\nBuild a chain of cause and effect:\n"A happened because of B, which led to C."\nDon\'t list reasons separately. Show how each one leads to the next.',
    tier: 3,
    markRange: [3, 6],
    charRange: [800, 1700],
    pageEstimate: '3/4-1',
    timeRange: [5, 11],
    syllabusTerms: [5, 7],
    bandDiscrimination:
      'How completely the reasons cover it. One reason explains part of a phenomenon; the marker is looking for the set that together accounts for why it happened.',
    genericMarkingGuide: [
      '2+ marks: Provides detailed reasons for its occurrence',
      '1 mark: Identifies the event or phenomenon',
    ],
    structuralKeywords: ['reasons for', 'caused by', 'resulted from', 'explanation'],
    exampleQuestion: 'Account for the rapid urbanization in the 20th century.',
  },

  // --- Tier 4: Analyse & Apply ---
  {
    term: 'ANALYSE',
    definition:
      'Identify components and the relationships between them; draw out and relate implications.',
    tip: "Break the topic into its parts, one paragraph for each.\nShow how the parts relate, then finish with what follows from them.\nDon't just list the parts. Each paragraph must show a relationship or an implication.",
    tier: 4,
    markRange: [4, 8],
    charRange: [1000, 2200],
    pageEstimate: '1-1.5',
    timeRange: [7, 14],
    syllabusTerms: [6, 10],
    bandDiscrimination:
      'Whether you got past the parts. Naming components is the entry price — analysis is the relationships between them and what those relationships imply.',
    genericMarkingGuide: [
      '5+ marks: Analyses the components, explains the relationships between them and discusses the implications',
      '3-4 marks: Identifies the components and explains some relationships between them',
      '1-2 marks: Identifies some components',
    ],
    structuralKeywords: ['relationship', 'component', 'implication', 'connection', 'impact'],
    exampleQuestion: 'Analyse the impact of social media on teenage self-esteem.',
  },
  {
    term: 'APPLY',
    definition: 'Use in a different, new or unfamiliar situation.',
    tip: 'State the concept, then use it on the situation in the question.\nMake the link explicit, with a phrase like this:\n"In this case, ..."\nDon\'t restate the theory on its own. The marks are for using it on the new situation.',
    tier: 4,
    markRange: [4, 8],
    charRange: [1000, 2200],
    pageEstimate: '1-1.5',
    timeRange: [7, 14],
    syllabusTerms: [6, 10],
    bandDiscrimination:
      'Fit to this scenario. A correct principle recited in general terms scores low; the marks are in the details of this context changing how the principle plays out.',
    genericMarkingGuide: [
      '3+ marks: Correctly applies the principle to the specific scenario',
      '1-2 marks: Identifies the relevant principle',
    ],
    structuralKeywords: ['using', 'applying', 'in this case', 'scenario'],
    exampleQuestion:
      'Apply the principle of supply and demand to explain the recent rise in coffee prices.',
  },
  {
    term: 'EXAMINE',
    definition: 'Inquire into.',
    tip: "Choose two or three key aspects and look closely at each, with evidence.\nSay what each aspect shows about the whole.\nDon't skim many points. Depth earns more than coverage.",
    tier: 4,
    markRange: [4, 8],
    charRange: [1000, 2200],
    pageEstimate: '1-1.5',
    timeRange: [7, 14],
    syllabusTerms: [6, 10],
    bandDiscrimination:
      'How far past the surface you go. The first issues are the obvious ones, and an examination that stops there reads as a description with a harder verb on the front.',
    genericMarkingGuide: [
      '3+ marks: Probes the details and context of the key issues',
      '1-2 marks: Identifies the key issues',
    ],
    structuralKeywords: ['explore', 'inspect', 'look into', 'scrutinise'],
    exampleQuestion: 'Examine the role of technology in modern healthcare.',
  },
  {
    term: 'DISTINGUISH',
    definition:
      'Recognise or note/indicate as being distinct or different from; note points of difference.',
    tip: 'Name the point of difference, then say how each thing differs on it.\nUse a point-by-point structure:\n"X is ... whereas Y is ..."\nDon\'t list the features of each. State the difference itself.',
    tier: 4,
    markRange: [4, 8],
    charRange: [1000, 2000],
    pageEstimate: '1',
    timeRange: [7, 14],
    syllabusTerms: [6, 8],
    bandDiscrimination:
      'The dividing line itself. Describing two things separately leaves the marker to do the work — say outright what one has that the other does not.',
    genericMarkingGuide: [
      '2+ marks: Clearly explains the distinguishing factor or factors',
      '1 mark: Identifies the entities',
    ],
    structuralKeywords: ['distinct', 'difference', 'unique', 'separates'],
    exampleQuestion: 'Distinguish between viral and bacterial infections.',
  },
  {
    term: 'INTERPRET',
    definition: 'Draw meaning from information, data, or a text; explain what it signifies.',
    tip: "Say what the information means, beyond what it literally shows.\nFor a graph, say what the trend implies. For a text, say what the writer is suggesting.\nDon't just describe the data or repeat the quotation.",
    tier: 4,
    markRange: [3, 6],
    charRange: [800, 1800],
    pageEstimate: '3/4-1',
    timeRange: [5, 11],
    syllabusTerms: [5, 7],
    bandDiscrimination:
      'Meaning, not readings. Reporting what the data says is the low-band answer; interpretation says what it signifies, and the marker is looking for the inference.',
    genericMarkingGuide: [
      '2+ marks: Infers meaning or trends from the data or text',
      '1 mark: Provides a basic reading of the data',
    ],
    structuralKeywords: ['suggests', 'indicates', 'implies', 'means'],
    exampleQuestion: 'Interpret the trend shown in the graph regarding global temperatures.',
  },
  {
    term: 'EXTRAPOLATE',
    definition: 'Infer from what is known.',
    tip: 'Find the pattern in the data, then extend it beyond what is given.\nSay what the pattern points to:\n"If this trend continues, ..."\nDon\'t go further than the data can support.',
    tier: 4,
    markRange: [3, 6],
    charRange: [800, 1600],
    pageEstimate: '3/4-1',
    timeRange: [5, 11],
    syllabusTerms: [5, 7],
    bandDiscrimination:
      'Whether the extension is defensible. Going beyond the data is the task, but the marks are for the reasoning that makes the leap reasonable, not the size of it.',
    genericMarkingGuide: [
      '2 marks: Logically extends the data into new territory',
      '1 mark: Uses the known data',
    ],
    structuralKeywords: ['extend', 'project', 'future', 'predict'],
    exampleQuestion:
      'Extrapolate the future growth of the bacteria colony based on the current data.',
  },
  {
    term: 'CONSTRUCT',
    definition: 'Make; build; put together items or arguments to create something coherent.',
    tip: "Build it in clear steps, whether it is an argument, a table, a graph or a plan.\nLabel each part so the marker can follow the structure.\nDon't leave out the labels, units or headings the form needs.",
    tier: 4,
    markRange: [4, 8],
    charRange: [1000, 2200],
    pageEstimate: '1-1.5',
    timeRange: [7, 14],
    syllabusTerms: [6, 10],
    bandDiscrimination:
      'Coherence of the whole. Every right element loosely assembled scores below fewer elements built into something that holds together and does its job.',
    genericMarkingGuide: [
      '2+ marks: Constructs a logical, coherent structure or build',
      '1 mark: Includes some of the basic elements',
    ],
    structuralKeywords: ['build', 'create', 'develop', 'timeline', 'plan'],
    exampleQuestion: 'Construct a timeline showing the major battles of World War II.',
  },

  // --- Tier 5: Discuss, Assess & Justify ---
  {
    term: 'DISCUSS',
    definition:
      'Identify issues and provide points for and/or against, exploring from different perspectives.',
    tip: "Set out the issue, give points for and points against, then state your position.\nGive each side its strongest evidence.\nDon't argue one side. The question asks for different perspectives.",
    tier: 5,
    markRange: [5, 10],
    charRange: [1500, 3000],
    pageEstimate: '1.5-2',
    timeRange: [9, 18],
    syllabusTerms: [8, 12],
    bandDiscrimination:
      'Balance, then a position. Both sides are required and neither can be a token paragraph — but a discussion that never arrives anywhere scores below one that weighs and concludes.',
    genericMarkingGuide: [
      '5+ marks: Discusses points for and against and draws a synthesis or conclusion',
      '3-4 marks: Provides points for and against',
      '1-2 marks: Provides points for or against',
    ],
    structuralKeywords: ['on one hand', 'conversely', 'however', 'argument', 'perspective'],
    exampleQuestion: 'Discuss the advantages and disadvantages of nuclear power.',
  },
  {
    term: 'ASSESS',
    definition: 'Make a judgement of value, quality, outcomes, results, or size.',
    tip: 'Name the criteria you are judging by, then weigh strengths against weaknesses.\nOpen with your criteria:\n"This will be assessed against ..."\nFinish with a clear judgement of how far, how well or how much.\nDon\'t describe both sides and stop. The judgement is what earns the top marks.',
    tier: 5,
    markRange: [6, 10],
    charRange: [1800, 3600],
    pageEstimate: '1.5-2.5',
    timeRange: [11, 18],
    syllabusTerms: [10, 14],
    bandDiscrimination:
      'The criteria behind the judgement. A verdict with no stated basis is an opinion; the marker wants the standard you measured against before the judgement you reached.',
    genericMarkingGuide: [
      '2+ marks: Makes a clear judgement supported by criteria and evidence',
      '1 mark: Makes a judgement',
    ],
    structuralKeywords: ['judgement', 'value', 'extent', 'quality', 'outcome'],
    exampleQuestion: "Assess the effectiveness of the government's fiscal policy.",
  },
  {
    term: 'JUSTIFY',
    definition: 'Support an argument or conclusion with evidence, reasoning, and logic.',
    tip: 'State your position, then support it with evidence and reasoning.\nTie each piece of evidence to the claim:\n"This is supported by ..."\nDon\'t give both sides equal weight. The task is to make the case for your position.',
    tier: 5,
    markRange: [6, 10],
    charRange: [1800, 3600],
    pageEstimate: '1.5-2.5',
    timeRange: [11, 18],
    syllabusTerms: [10, 14],
    bandDiscrimination:
      'The strength of the support, not the confidence of the claim. Every step needs evidence or reasoning under it — an assertion repeated more firmly is still an assertion.',
    genericMarkingGuide: [
      '3+ marks: Provides robust support for the conclusion with evidence and logic',
      '1 mark: States the argument or conclusion',
    ],
    structuralKeywords: ['because', 'reason', 'support', 'evidence'],
    exampleQuestion:
      'Select one energy solution and justify your choice with environmental and economic evidence.',
  },
  {
    term: 'DEDUCE',
    definition: 'Draw conclusions from available evidence or reasoning.',
    tip: 'Start from the evidence and reason step by step to the conclusion.\nMake each step visible:\n"Given A and B, it follows that C."\nDon\'t jump to the answer. The reasoning is what earns the marks.',
    tier: 5,
    markRange: [4, 8],
    charRange: [1000, 2200],
    pageEstimate: '1-1.5',
    timeRange: [7, 14],
    syllabusTerms: [6, 10],
    bandDiscrimination:
      'Whether the conclusion actually follows. A right answer reached by a broken chain earns little; the marks are in the visible steps from evidence to result.',
    genericMarkingGuide: [
      '2 marks: Draws a logical conclusion based on the evidence',
      '1 mark: Uses the evidence',
    ],
    structuralKeywords: ['conclude', 'it follows that', 'therefore', 'derived from'],
    exampleQuestion: "Deduce the genotype of the parents based on the offspring's characteristics.",
  },
  {
    term: 'RECOMMEND',
    definition: 'Provide reasons in favour of a chosen course of action or position.',
    tip: "Weigh the options briefly, then name the one you recommend.\nGive the reasons it is the best choice for this situation.\nDon't leave the choice open. End with a clear recommendation.",
    tier: 5,
    markRange: [5, 10],
    charRange: [1500, 3000],
    pageEstimate: '1.5-2',
    timeRange: [9, 18],
    syllabusTerms: [8, 12],
    bandDiscrimination:
      'Why this course and not the alternatives. Making a recommendation is easy — the marks are in reasons strong enough that a reader would act on them.',
    genericMarkingGuide: [
      '2+ marks: Provides valid reasons supporting the recommendation',
      '1 mark: Makes a recommendation',
    ],
    structuralKeywords: ['suggest', 'favour', 'reason', 'should'],
    exampleQuestion: 'Recommend a course of action for the business to improve employee retention.',
  },
  {
    term: 'APPRECIATE',
    definition: 'Make a judgement about the value of.',
    tip: "Say what makes it valuable or significant, and to whom.\nSupport the judgement with specific qualities or effects.\nDon't just praise it. Explain why it matters.",
    tier: 5,
    markRange: [4, 8],
    charRange: [1000, 2200],
    pageEstimate: '1-1.5',
    timeRange: [7, 14],
    syllabusTerms: [6, 10],
    bandDiscrimination:
      'Sensitivity to value. Stating that something is significant is not appreciation; the marks are in showing what makes it so, and for whom.',
    genericMarkingGuide: [
      '2+ marks: Explains and justifies the value or quality',
      '1 mark: States the value',
    ],
    structuralKeywords: ['value', 'significance', 'quality', 'worth'],
    exampleQuestion: "Appreciate the aesthetic qualities of the artist's use of light and shadow.",
  },

  // --- Tier 6: Evaluate, Synthesise & Create ---
  {
    term: 'EVALUATE',
    definition:
      'Make a judgement based on criteria; determine the value, quality, or significance of something.',
    tip: "State your criteria, test the evidence against each one, then give a clear verdict.\nSay how far the evidence supports the verdict.\nDon't sit on the fence. A judgement is what the question asks for.",
    tier: 6,
    markRange: [8, 15],
    charRange: [2200, 4500],
    pageEstimate: '2-3',
    timeRange: [14, 27],
    syllabusTerms: [12, 18],
    bandDiscrimination:
      'Explicit criteria, applied. This is the verb most often answered as though it said “discuss” — a Band 6 evaluation names its criteria, weighs evidence against them, and commits.',
    genericMarkingGuide: [
      '5+ marks: Makes a judgement using criteria and weighs the evidence',
      '3-4 marks: Uses criteria with some weighing of the evidence',
      '1-2 marks: Makes a judgement',
    ],
    structuralKeywords: ['criteria', 'evaluate', 'weigh', 'determine'],
    exampleQuestion: 'Evaluate the success of the marketing campaign based on the sales data.',
  },
  {
    term: 'CRITICALLY ANALYSE',
    definition:
      'Use interpretation and reasoning to assess a range of evidence and make judgements based on detailed analysis.',
    tip: "Break the evidence into its parts and judge how strong each one is.\nQuestion the assumptions, look for bias and say what the evidence leaves out.\nDon't accept a source at face value.",
    tier: 6,
    markRange: [8, 15],
    charRange: [2800, 6000],
    pageEstimate: '2.5-4',
    timeRange: [14, 27],
    syllabusTerms: [15, 20],
    bandDiscrimination:
      'Whether the critique is turned on the reasoning itself. Analysis takes the parts apart; a critical analysis also asks what the argument assumes, what it leaves out, and where that weakens it.',
    genericMarkingGuide: [
      '6+ marks: Analyses the evidence, makes a judgement and reflects critically on the question',
      '3-5 marks: Analyses the evidence and makes a judgement',
      '1-2 marks: Provides some analysis of the evidence',
    ],
    structuralKeywords: ['critique', 'question', 'validity', 'logic', 'reflection'],
    exampleQuestion: 'Critically analyse the claim that history is written by the victors.',
  },
  {
    term: 'CRITICALLY EVALUATE',
    definition:
      'Add a degree or level of accuracy, knowledge and understanding, logic, questioning, reflection and quality to evaluate.',
    tip: "Test the evidence against each of your criteria, then reach a judgement.\nQuestion your own judgement. Say where it is limited or open to challenge.\nDon't give a verdict before weighing its limits.",
    tier: 6,
    markRange: [8, 15],
    charRange: [2800, 6000],
    pageEstimate: '2.5-4',
    timeRange: [14, 27],
    syllabusTerms: [15, 20],
    bandDiscrimination:
      'Whether you judged your own judgement. Applying criteria rigorously earns a strong evaluation — the critical marks are for naming the limits of those criteria and where your verdict could be contested.',
    genericMarkingGuide: [
      '6+ marks: Evaluates against criteria, makes a judgement and reflects critically on the question',
      '3-5 marks: Evaluates against criteria and makes a judgement',
      '1-2 marks: Makes a judgement',
    ],
    structuralKeywords: ['critique', 'question', 'validity', 'logic', 'reflection'],
    exampleQuestion: 'Critically evaluate the claim that history is written by the victors.',
  },
  {
    term: 'SYNTHESISE',
    definition: 'Put together various elements to make a whole.',
    tip: 'Bring the sources or ideas together, then state the new insight they produce.\nUse a linking structure:\n"Together, these suggest ..."\nDon\'t summarise each source in turn. Show what they add up to.',
    tier: 6,
    markRange: [8, 15],
    charRange: [2200, 4500],
    pageEstimate: '2-3',
    timeRange: [14, 27],
    syllabusTerms: [12, 18],
    bandDiscrimination:
      'Whether something new was made. Elements summarised in sequence is not synthesis; the marks are for the coherent whole that none of the parts said on its own.',
    genericMarkingGuide: [
      '3+ marks: Combines the elements into a new, coherent conclusion or whole',
      '1-2 marks: Identifies the separate elements',
    ],
    structuralKeywords: ['combine', 'integrate', 'overall', 'holistic'],
    exampleQuestion:
      'Synthesise the information from the three sources to form a conclusion about the health of the river system.',
  },
  {
    term: 'PROPOSE',
    definition: 'Put forward an idea, plan, or suggestion for consideration or action.',
    tip: "Put forward one clear idea or plan and the evidence behind it.\nCover what should happen, why, and what outcome you expect.\nDon't leave it as a general aim. Say what should be done.",
    tier: 6,
    markRange: [8, 15],
    charRange: [2200, 4500],
    pageEstimate: '2-3',
    timeRange: [14, 27],
    syllabusTerms: [12, 18],
    bandDiscrimination:
      'Feasibility as much as originality. A proposal is marked on whether it could actually be carried out, and on the argument that it should be.',
    genericMarkingGuide: [
      '2+ marks: Justifies the proposal with a supporting argument',
      '1 mark: Makes a clear proposal',
    ],
    structuralKeywords: ['suggest', 'recommendation', 'plan', 'strategy'],
    exampleQuestion: 'Propose a strategy to reduce plastic waste in the school canteen.',
  },
  {
    term: 'COMPOSE',
    definition:
      'Create an original piece of writing (imaginative, discursive or persuasive) for a given audience, purpose and form.',
    tip: "Plan before you write. Choose one controlling idea, image or voice.\nMake every stylistic choice serve that idea, and land it in the ending.\nDon't try to fit in every technique you know. A few, used with purpose, earn more.",
    tier: 6,
    markRange: [5, 20],
    charRange: [1000, 4200],
    pageEstimate: '1-3',
    timeRange: [9, 36],
    syllabusTerms: [8, 15],
    bandDiscrimination:
      'Control and crafting, not length or plot. The top rows reward a piece whose language, structure and voice are deliberately shaped to its purpose; a competent story told in sequence sits in the middle.',
    genericMarkingGuide: [
      '3+ marks: Composes a skilfully crafted piece with sustained control of language and form',
      '1-2 marks: Composes a piece with some appropriate features',
    ],
    structuralKeywords: ['craft', 'voice', 'image', 'form', 'audience'],
    exampleQuestion:
      'Compose a piece of imaginative writing that uses an image of a threshold to explore change.',
  },
  {
    term: 'INVESTIGATE',
    definition:
      'Plan, inquire into, and draw conclusions about a topic through systematic research.',
    tip: "Plan the inquiry, gather evidence, then draw conclusions from it.\nSet it out like a short report, covering question, method, findings, analysis and conclusion.\nDon't state conclusions the evidence does not support.",
    tier: 6,
    markRange: [8, 15],
    charRange: [2800, 6000],
    pageEstimate: '2.5-4',
    timeRange: [14, 27],
    syllabusTerms: [15, 20],
    bandDiscrimination:
      'The whole arc, not just the finding. Method, inquiry and conclusion are each marked — a strong conclusion resting on no visible method loses most of what is available.',
    genericMarkingGuide: [
      '5+ marks: Plans a method, carries out the inquiry and analysis, and draws a conclusion',
      '3-4 marks: Plans a method and carries out an inquiry',
      '1-2 marks: Plans a method',
    ],
    structuralKeywords: ['research', 'findings', 'conclusion', 'evidence'],
    exampleQuestion: 'Investigate the effect of sunlight on plant growth.',
  },
  // Legacy support
  {
    term: 'STATE',
    definition: 'Give the fact or answer plainly. No explanation needed.',
    tip: "Give the fact or answer in one plain sentence.\nDon't explain or give examples. They earn no extra marks.",
    tier: 1,
    markRange: [1, 2],
    charRange: [100, 300],
    pageEstimate: '1/4 or less',
    timeRange: [2, 4],
    syllabusTerms: [1, 2],
    bandDiscrimination:
      'Accuracy and brevity together. The fact must be right, and anything added around it earns nothing while costing time you need elsewhere.',
    genericMarkingGuide: ['1 mark: Correctly states the information'],
    structuralKeywords: ['state', 'give', 'name'],
    exampleQuestion: 'State the boiling point of water.',
  },
  {
    term: 'DIFFERENTIATE',
    definition: 'Recognise or determine the differences between two or more things.',
    tip: 'Take one feature at a time and state how the things differ on it.\nUse a point-by-point structure:\n"X is ... whereas Y is ..."\nDon\'t describe each thing in turn and leave the reader to find the difference.',
    tier: 4,
    markRange: [4, 8],
    charRange: [1000, 2000],
    pageEstimate: '1',
    timeRange: [7, 14],
    syllabusTerms: [6, 8],
    bandDiscrimination:
      'The precision of the difference. Two accurate descriptions side by side is not differentiation — name the specific attribute on which they diverge.',
    genericMarkingGuide: [
      '2+ marks: Explains the differences between the entities',
      '1 mark: Identifies the entities',
    ],
    structuralKeywords: ['distinct', 'difference'],
    exampleQuestion: 'Differentiate between the two types of cells.',
  },
];

export const commandTerms = new Map<PromptVerb, CommandTermInfo>(
  commandTermsList.map((term) => [term.term, term])
);

const fallbackTerm: CommandTermInfo = {
  term: 'EXPLAIN',
  definition:
    'Relate cause and effect; make the relationships between things evident; provide why and/or how.',
  tip: "Say what happens, then why or how it happens.\nLink each point to the next with cause and effect words:\nbecause, leads to, results in, therefore.\nDon't list facts on their own. The links between them are the explanation.",
  tier: 3,
  markRange: [1, 20] as [number, number],
  charRange: [600, 1400] as [number, number],
  pageEstimate: '1/2-3/4',
  timeRange: [5, 11] as [number, number],
  syllabusTerms: [4, 6] as [number, number],
  bandDiscrimination:
    'This verb is not in the guide yet, so take what follows as general advice: answer exactly what was asked, and show the reasoning behind each claim.',
  genericMarkingGuide: ['1+ marks: Provides a clear, accurate answer to the question'],
  structuralKeywords: ['because', 'therefore'],
  exampleQuestion: 'Explain the concept.',
};

export const getCommandTermInfo = (verb?: PromptVerb): CommandTermInfo => {
  if (!verb) return fallbackTerm;
  // Map keys are the canonical UPPERCASE terms, but verbs reach here from
  // model output and stored prompts in whatever case they were saved with.
  // An exact-case-only lookup silently mis-filed every mixed-case verb as
  // the EXPLAIN fallback (tier 2) — wrong band ceiling, wrong marking guide.
  return (
    commandTerms.get(verb) || commandTerms.get(verb.toUpperCase() as PromptVerb) || fallbackTerm
  );
};

/**
 * Where a course sets a question's top band rather than its verb's tier.
 *
 * - English Standard, Studies and EAL/D: a composition (COMPOSE) reaches Band 5,
 *   and every other question keeps its verb's tier, so a 20-mark DISCUSS or
 *   "To what extent…" essay stays at Band 5. In these courses the top band is
 *   rarely awarded, and at Band 5 one NESA row (17-20, 13-16 …) falls to each band.
 * - Every other course: an extended response (15 marks or more,
 *   `EXTENDED_RESPONSE_MARKS`) reaches Band 6 whatever its verb. A 20/20 module
 *   essay in Advanced, or a 20/20 Business Studies or Geography response set as
 *   Discuss or Assess, is the top-row work NESA's Band 6 describes, so it is not
 *   held at its verb's Band 5.
 *
 * Rules are tried in order and the first that matches wins; a `ceiling` of null
 * means the verb's tier stands.
 */
const STANDARD_ENGLISH = /\benglish\s+(standard|studies|eal\s*\/?\s*d)\b/i;
const COURSE_BAND_CEILINGS: {
  course: RegExp;
  verbs?: ReadonlySet<string>;
  minMarks?: number;
  ceiling: number | null;
}[] = [
  { course: STANDARD_ENGLISH, verbs: new Set(['COMPOSE']), ceiling: 5 },
  { course: STANDARD_ENGLISH, ceiling: null },
  { course: /./, minMarks: 15, ceiling: 6 },
];

/** The band ceiling a question takes from its course, or undefined when its verb's tier stands. */
export const courseBandCeiling = (
  courseName: string | undefined,
  verb: PromptVerb | string | undefined,
  totalMarks = 0
): number | undefined => {
  if (!courseName || !verb) return undefined;
  const v = String(verb).toUpperCase();
  const tier = getCommandTermInfo(v as PromptVerb).tier;
  const rule = COURSE_BAND_CEILINGS.find(
    (r) =>
      r.course.test(courseName) &&
      (!r.verbs || r.verbs.has(v)) &&
      (r.minMarks === undefined || totalMarks >= r.minMarks)
  );
  // A rule that only restates the verb's own tier is not recorded.
  return rule?.ceiling != null && rule.ceiling !== tier ? rule.ceiling : undefined;
};

/**
 * The command term as this question applies it: the verb's own entry, with the
 * tier set to the question's ceiling. The ceiling is its `bandCeiling` when its
 * course gives one, else its verb's tier, and it is held to the length cap
 * (`getQuestionBandCeiling`) whenever `totalMarks` is passed. Pass `totalMarks`
 * wherever the question is in hand, so the colour, the ladder and the band
 * ceiling agree: a 6-mark Evaluate is drawn in Band 5's colour, not Band 6's.
 */
export const getPromptTermInfo = (
  prompt: { verb?: PromptVerb; bandCeiling?: number; totalMarks?: number } | null | undefined
): CommandTermInfo => {
  const info = getCommandTermInfo(prompt?.verb);
  const ceiling = prompt?.bandCeiling;
  const verbTier = ceiling && ceiling >= 1 && ceiling <= 6 ? ceiling : info.tier;
  const tier = prompt?.totalMarks ? getQuestionBandCeiling(prompt.totalMarks, verbTier) : verbTier;
  return tier !== info.tier ? { ...info, tier } : info;
};

/**
 * Robustly extracts the most significant command verb from a string.
 * Finds all known verbs in the text and returns the one with the highest cognitive Tier.
 * If tiers are equal, prefers the longer/more specific verb.
 */
export const extractCommandVerb = (text: string): CommandTermInfo | undefined => {
  const normalized = text.trim().toLowerCase();
  const allVerbs = Array.from(commandTerms.values());

  // Find all verbs present in the text as whole words
  const matches = allVerbs.filter((verbInfo) => {
    const verbLower = verbInfo.term.toLowerCase();
    // Escape special regex characters just in case
    const escapedVerb = verbLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escapedVerb}\\b`, 'i');
    return regex.test(normalized);
  });

  if (matches.length === 0) return undefined;

  // Sort matches:
  // 1. Tier Descending (Highest cognitive level first)
  // 2. Length Descending (Specificity)
  matches.sort((a, b) => {
    if (b.tier !== a.tier) {
      return b.tier - a.tier;
    }
    return b.term.length - a.term.length;
  });

  return matches[0];
};

/**
 * The lowest verb tier a question of this length can carry.
 *
 * A mark is only worth one band step while a question is short. Past about ten
 * marks a low-tier verb stops being able to show it: at 20 marks an Explain
 * (Tier 3) has three bands seven marks apart, so a 14 and a 20 read as the same
 * result, where a Tier 5 verb gives NESA's own five bands (17-20 / 13-16 /
 * 9-12 / 5-8 / 1-4). Real papers already write long questions with Discuss,
 * Assess, Evaluate or "To what extent", so this makes the combination the
 * papers avoid impossible to create instead of mending it afterwards.
 *
 * Below 7 marks there is no floor: Identify and Outline are real, common
 * short-answer verbs and every mark is its own step there.
 */
export const minimumTierForMarks = (totalMarks: number): number => {
  if (totalMarks >= 15) return 5;
  if (totalMarks >= 10) return 4;
  if (totalMarks >= 7) return 3;
  return 1;
};

/** True when the verb is allowed to carry a question worth this many marks. */
export const verbFitsLength = (verb: PromptVerb | string, totalMarks: number): boolean =>
  getCommandTermInfo(verb as PromptVerb).tier >= minimumTierForMarks(totalMarks);

/** The verb a too-low-tier verb is raised to, by the tier the length needs. */
const LENGTH_DEFAULT_VERB: Record<number, PromptVerb> = {
  3: 'EXPLAIN' as PromptVerb,
  4: 'ANALYSE' as PromptVerb,
  5: 'DISCUSS' as PromptVerb,
};

/**
 * Returns the verb unchanged when it fits the length, otherwise the default verb
 * for the tier the length needs. `lifted` tells the caller to say so.
 */
export const liftVerbForLength = (
  verb: PromptVerb,
  totalMarks: number
): { verb: PromptVerb; lifted: boolean } => {
  if (verbFitsLength(verb, totalMarks)) return { verb, lifted: false };
  const required = minimumTierForMarks(totalMarks);
  return { verb: LENGTH_DEFAULT_VERB[required] ?? verb, lifted: true };
};

/**
 * Keeps the verbs that can carry this many marks. If none can, the first verb is
 * raised to the default for the length so a caller always has one to build on.
 */
export const fitVerbsToLength = (
  verbs: CommandTermInfo[],
  totalMarks: number
): CommandTermInfo[] => {
  const fitting = verbs.filter((v) => verbFitsLength(v.term, totalMarks));
  if (fitting.length > 0 || verbs.length === 0) return fitting.length > 0 ? fitting : verbs;
  return [getCommandTermInfo(liftVerbForLength(verbs[0].term, totalMarks).verb)];
};

/**
 * Why a verb does not fit, in words a teacher can act on.
 *
 * On an extended response (see EXTENDED_RESPONSE_MARKS) the reason given is the
 * task, not the ladder: NESA marks these questions on a sustained, judged
 * argument, which a lower verb does not ask for.
 */
export const lengthMismatchNote = (verb: PromptVerb | string, totalMarks: number): string => {
  const info = getCommandTermInfo(verb as PromptVerb);
  const bands = bandMarkRanges(totalMarks, info.tier).length;
  const { verb: lifted } = liftVerbForLength(verb as PromptVerb, totalMarks);
  if (totalMarks >= EXTENDED_RESPONSE_MARKS) {
    return (
      `A ${totalMarks}-mark extended response is marked on a sustained, judged argument, ` +
      `which ${info.term} does not ask for. Use ${lifted}, or split the question into parts.`
    );
  }
  return (
    `${info.term} can only show ${bands} band${bands === 1 ? '' : 's'} across ${marksLabel(totalMarks)}, ` +
    `so a few marks would read as the same result. Use ${lifted}, or split the question into parts.`
  );
};

/**
 * The command term a question OPENS with, if it opens with one.
 *
 * The verb that governs a question is the one it leads with — "Explain the
 * technique of memoization. Provide a 'before' and 'after' to demonstrate…" is
 * an EXPLAIN question. `extractCommandVerb` answers a different question (the
 * most demanding verb anywhere in the text) and called that one DEMONSTRATE,
 * raising its band ceiling a tier. Used first wherever a missing verb is
 * inferred from a question; `extractCommandVerb` remains the fallback for a
 * question that leads with something else ("Design a model… Describe…").
 *
 * A quotation mark, bracket or markdown emphasis before the verb is skipped, so
 * a stem written as `"Analyse the extract…"` still opens with ANALYSE. The match
 * is anchored to the start, so a noun such as "the extract" or "state" mid-sentence
 * is never read as a command.
 */
export const leadingCommandVerb = (question: string): CommandTermInfo | undefined => {
  const opening = question.replace(/^[\s"'“”‘’([{*_]+/, '').toLowerCase();
  if (!opening) return undefined;
  let best: CommandTermInfo | undefined;
  for (const info of commandTerms.values()) {
    const term = info.term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`^${term}\\b`).test(opening) && (!best || info.term.length > best.term.length)) {
      best = info;
    }
  }
  return best;
};

export const getCommandTermsForMarks = (
  marks: number
): { terms: CommandTermInfo[]; primaryTerm: CommandTermInfo } => {
  // Target Tier Heuristic for smooth UI progression
  // 1-2: Tier 1
  // 3-4: Tier 2
  // 5-6: Tier 3
  // 7-8: Tier 4
  // 9-10: Tier 5
  // 11-12+: Tier 6
  const targetTier = Math.min(6, Math.ceil(marks / 2));

  const idealMatches = commandTermsList.filter(
    (term) =>
      marks >= term.markRange[0] && marks <= term.markRange[1] && verbFitsLength(term.term, marks)
  );

  if (idealMatches.length > 0) {
    const sortedMatches = idealMatches.sort((a, b) => {
      const distA = Math.abs(a.tier - targetTier);
      const distB = Math.abs(b.tier - targetTier);

      // Prioritise closest tier to target for UI consistency
      if (distA !== distB) {
        return distA - distB;
      }

      // Secondary sort: alphabetical for stability
      return a.term.localeCompare(b.term);
    });
    return { terms: sortedMatches, primaryTerm: sortedMatches[0] };
  }

  // Fallback logic if no direct matches
  let closestTerm = commandTermsList[0];
  let smallestDiff = Infinity;

  commandTermsList.forEach((term) => {
    const diff = Math.min(Math.abs(marks - term.markRange[0]), Math.abs(marks - term.markRange[1]));
    if (diff < smallestDiff) {
      smallestDiff = diff;
      closestTerm = term;
    } else if (diff === smallestDiff) {
      // If mark diff is same, pick the one closer to target tier
      if (Math.abs(term.tier - targetTier) < Math.abs(closestTerm.tier - targetTier)) {
        closestTerm = term;
      }
    }
  });

  return { terms: [closestTerm], primaryTerm: closestTerm };
};

/**
 * The fewest marks that make a question an extended response: a sustained, judged
 * argument, which a low verb does not ask for (see `lengthMismatchNote`).
 *
 * On its own it does NOT lift the band ceiling; only a course rule does
 * (`courseBandCeiling`: every course but English Standard, Studies and EAL/D).
 * Keep the 15 written in that rule in step with this. For two days in October 2026 it did (Band 6
 * whatever the verb), and the result was a question in two colours: the Writing
 * Prompt drew a 20-mark DISCUSS in its tier's blue while the terms, guide and
 * exemplars beside it were purple, and NESA's five rows (17-20 … 1-4) no longer
 * fell one to a band, so an exemplar at the foot of a row read a band below the
 * row. A question's ceiling is its verb's tier, and at most Band 5 on 6 marks or fewer
 * (see getQuestionBandCeiling).
 */
export const EXTENDED_RESPONSE_MARKS = 15;

/**
 * The band ceiling a question can demonstrate: the lower of two caps.
 *
 * - The verb's tier (tier N → Band N), so a tier-3 verb stays at Band 3 however
 *   long the question is.
 * - The length: Band 5 on 6 marks or fewer, Band 6 from 7 marks. A short answer
 *   cannot show the sustained, judged response that Band 6 describes, so a 6-mark
 *   Evaluate reaches Band 5 at full marks and Band 6 needs seven marks. Decided in
 *   November 2026, and it applies in every course.
 *
 * It is the same cap the Writing Prompt is drawn in, so every surface of a
 * question is one colour. `totalMarks` is what makes this the question's ceiling
 * and not only its verb's.
 */
export const getQuestionBandCeiling = (totalMarks: number, tier: number = 4): number => {
  const tierGroup = TIER_GROUPS.find((g) => g.tier === tier);
  const verbCeiling = tierGroup ? tierGroup.maxBand : Math.max(1, Math.min(6, tier));
  const lengthCeiling = totalMarks <= 6 ? 5 : 6;
  return Math.min(verbCeiling, lengthCeiling);
};

/**
 * The band each mark of a short question (under `EXTENDED_RESPONSE_MARKS`) earns.
 * Element i is the band of mark i + 1. Built explicitly so the ladder can be read
 * and tested, rather than worked out by a formula.
 *
 * - At or below the ceiling, one band per mark, counted down from it: 4 marks under
 *   a Band 5 ceiling read [2, 3, 4, 5].
 * - Above it, only full marks earn the ceiling. The other marks are shared evenly
 *   between the bands below it, and any left over go to the middle bands first:
 *   Band 3, then Band 4, then Band 2, then Band 1. So no band swallows the ladder
 *   when a question has many more marks than its ceiling has bands.
 *
 * Examples: 6 marks at a Band 5 ceiling → [1, 2, 3, 3, 4, 5]; 8 marks at Band 6 →
 * [1, 2, 3, 3, 4, 4, 5, 6]; 7 marks at Band 6 → [1, 2, 3, 3, 4, 5, 6]; 8 marks at
 * Band 3 → [1, 1, 1, 2, 2, 2, 2, 3]; 8 marks at Band 4 → [1, 1, 2, 2, 3, 3, 3, 4].
 * The list never falls as marks rise.
 */
export const shortQuestionBands = (totalMarks: number, ceiling: number): number[] => {
  const top = Math.max(1, Math.floor(ceiling));
  const marks = Math.max(0, Math.floor(totalMarks));
  if (marks <= top) return Array.from({ length: marks }, (_, i) => top - marks + i + 1);

  // Full marks alone earn the ceiling. The other marks are shared evenly between the
  // bands below it, and any left over go to the middle bands first (3, then 4, 2, 1).
  const copies = new Map<number, number>([[top, 1]]);
  const below = top - 1;
  if (below === 0) {
    copies.set(1, marks);
  } else {
    const share = Math.floor((marks - 1) / below);
    for (let band = 1; band <= below; band++) copies.set(band, share);
    const order = [3, 4, 2, 1, 5].filter((band) => band <= below);
    for (let k = 0; k < (marks - 1) % below; k++) {
      const band = order[k];
      copies.set(band, (copies.get(band) ?? 0) + 1);
    }
  }

  const ladder: number[] = [];
  for (let band = 1; band <= top; band++) {
    for (let n = 0; n < (copies.get(band) ?? 0); n++) ladder.push(band);
  }
  return ladder;
};

/**
 * Calculates the Performance Band (1-6) a mark earns on a question.
 *
 * Under 15 marks (`EXTENDED_RESPONSE_MARKS`) the mark is read off the ladder in
 * `shortQuestionBands`, with the ceiling from `getQuestionBandCeiling`. Full marks
 * earns the ceiling and each mark below steps down one band. On a 6-mark Evaluate
 * that reads 6/6 → Band 5, 5/6 → Band 4, 4/6 → Band 3, 3/6 → Band 3, 2/6 → Band 2
 * and 1/6 → Band 1. A 4-mark Evaluate reads 4/4 → Band 5 down to 1/4 → Band 2.
 * Bands below the bottom rung are not reachable on a question that short (see
 * {@link bandsForQuestion}).
 *
 * From 15 marks the band is read proportionally, ceil(mark × ceiling / total).
 * NESA's five-row guide (`guideRanges`) is built on that, so long questions keep it.
 *
 * A question whose marking guide is written in mark ranges reads its bands from
 * the guide's rows instead: `promptBandForMark` in `utils/guideBands.ts`. Call that
 * wherever the question is in hand.
 *
 * A proportional rule for short questions was tried and withdrawn. Scaling by the
 * fraction of marks earned put 2/4 and 3/4 two bands apart while 1/4 and 2/4 sat
 * one apart, so the marking guide rows and the colour of each mark stopped
 * stepping evenly. One band per mark is what the marking guide is written against.
 *
 * @param mark The mark achieved or target mark.
 * @param totalMarks The total marks available for the question.
 * @param tier The cognitive tier of the question (1-6). Defaults to 4 if unknown.
 */
export const getBandForMark = (mark: number, totalMarks: number, tier: number = 4): number => {
  if (totalMarks <= 0) return 1;
  if (mark <= 0) return 1;

  const maxBand = getQuestionBandCeiling(totalMarks, tier);
  const clampedMark = Math.min(mark, totalMarks);

  if (totalMarks < EXTENDED_RESPONSE_MARKS) {
    const ladder = shortQuestionBands(totalMarks, maxBand);
    const index = Math.min(ladder.length, Math.max(1, Math.floor(clampedMark))) - 1;
    return ladder[index] ?? 1;
  }

  return Math.min(maxBand, Math.max(1, Math.ceil((clampedMark / totalMarks) * maxBand)));
};

/**
 * The rows a marking guide has on this question, highest first, each with the
 * band it is labelled with.
 *
 * An extended response (`EXTENDED_RESPONSE_MARKS` or more) is written on NESA's
 * own ladder: five even rows, 17-20 / 13-16 / 9-12 / 5-8 / 1-4 on 20 marks,
 * 13-15 … 1-3 on 15, 21-25 … 1-5 on 25. Every past paper in the library marks its
 * long questions this way, so a generated question practises against the paper's
 * shape, and its rows read the same bands as a past question's (each row the band
 * of its top mark: 6, 5, 4, 3, 2 at a Band 6 ceiling). Shorter questions have one
 * row per band, from `bandMarkRanges`.
 */
export const guideRanges = (
  totalMarks: number,
  tier: number = 4
): { band: number; lo: number; hi: number }[] => {
  if (totalMarks < EXTENDED_RESPONSE_MARKS) return bandMarkRanges(totalMarks, tier);
  const rows: { band: number; lo: number; hi: number }[] = [];
  for (let k = 5; k >= 1; k--) {
    const hi = Math.round((totalMarks * k) / 5);
    const lo = Math.round((totalMarks * (k - 1)) / 5) + 1;
    rows.push({ band: getBandForMark(hi, totalMarks, tier), lo, hi });
  }
  return rows;
};

/**
 * The inclusive mark range that earns each band on this question, highest band
 * first. The single source for "which marks are Band 5 here" — the rubric brief
 * builds its rows from this, so a generated marking guide steps through exactly
 * the bands the exemplar ladder does.
 */
export const bandMarkRanges = (
  totalMarks: number,
  tier: number = 4
): { band: number; lo: number; hi: number }[] => {
  const ranges = new Map<number, { band: number; lo: number; hi: number }>();
  for (let mark = 1; mark <= Math.max(0, totalMarks); mark++) {
    const band = getBandForMark(mark, totalMarks, tier);
    const existing = ranges.get(band);
    if (existing) {
      existing.lo = Math.min(existing.lo, mark);
      existing.hi = Math.max(existing.hi, mark);
    } else {
      ranges.set(band, { band, lo: mark, hi: mark });
    }
  }
  return Array.from(ranges.values()).sort((a, b) => b.band - a.band);
};

/**
 * The bands a question can actually award, highest first.
 *
 * On a question with fewer marks than its verb's band range, the bottom of the
 * ladder is unreachable: a 4-mark Evaluate runs 4/4 → Band 5 down to 1/4 →
 * Band 2, and no mark maps to Band 1. Anything that draws the ladder — the
 * exemplar coverage strip, the rubric rows the AI is asked to write — has to
 * ask for it rather than counting 1..maxBand, or it reports bands as "missing"
 * that no answer to this question could ever demonstrate.
 *
 * Band 1 appears only when some mark of 1 or more maps to it. A zero-mark
 * response is Band 1 everywhere, but zero is not a rung the ladder shows.
 */
export const bandsForQuestion = (totalMarks: number, tier: number = 4): number[] =>
  bandMarkRanges(totalMarks, tier).map((r) => r.band);

/**
 * Inverse of getBandForMark: the smallest integer mark (1..totalMarks) that maps
 * to `targetBand` on a question of the given tier. Used when we know the band we
 * want an exemplar to demonstrate and need a concrete, consistent mark to store
 * alongside it. Falls back to the closest achievable mark if the exact band is
 * not reachable (e.g. a band above the tier ceiling).
 */
export const markForBand = (targetBand: number, totalMarks: number, tier: number = 4): number => {
  if (totalMarks <= 0) return 0;
  for (let mark = 1; mark <= totalMarks; mark++) {
    if (getBandForMark(mark, totalMarks, tier) >= targetBand) return mark;
  }
  return totalMarks;
};

/**
 * The furthest a rewrite may lift a mark and still count as "one band up". A
 * wider step than this shows the student a different answer, not the next one.
 */
export const MAX_BAND_STEP_MARKS = 2;

/**
 * The next marking level up from a student's current mark: ONE band or ONE mark,
 * whichever is the more appropriate step, and the band that mark is worth.
 *
 *   - One band, when the next band starts within `MAX_BAND_STEP_MARKS` of the
 *     student's mark: the lowest mark of that band. On a question of 12 marks or
 *     fewer that is every step, because no band there is wider than two marks.
 *   - One mark otherwise: on a long question, where a band is three or four marks
 *     wide, and in the question's ceiling band, where there is no band above.
 *
 * It was "the first mark of the next band, and full marks once in the ceiling
 * band", which on long questions was a jump the student could not see in their
 * own answer: 7/20 was rewritten to 11/20, 0/25 to 5/25, and 17/20 straight to
 * 20/20. The point of the rewrite is the student's own answer, a step better,
 * so the step is kept small.
 *
 * It was "one more mark" before that, and the band was the reason to move away:
 * 2/6 lifted to 3/6 and still labelled Band 2 had shown a bigger answer, not a
 * better grade. That is still honoured where it is cheap, which is the short
 * questions: there the next band is never more than two marks away.
 *
 * Length is not governed by the target: `getUpgradeCharCeiling` takes the
 * SMALLER of the target's scope ceiling and the student's own length plus a
 * working margin, so the rewrite is anchored to what the student wrote.
 *
 * The target is never below `currentMark`, and a student already on full marks
 * gets `targetMark === totalMarks`, which every caller reads as "nothing to
 * lift".
 *
 * Every surface that names the improvement target (the AI brief, the saved
 * exemplar's mark, the "Improved Response" header, the PDF) reads it from here
 * so they cannot disagree.
 */
export const getNextLevelTarget = (
  currentMark: number,
  totalMarks: number,
  tier: number = 4,
  /**
   * The band a mark earns on THIS question, when the caller has its marking guide
   * (`bandOnGuide`). The next band is then the one the student is shown, not one the
   * generic ladder would draw: on a guide written in ranges the two can disagree by a
   * mark, and a target worked out from the wrong ladder asks for a step that does not
   * cross the band the report names. Without it the generic ladder is used.
   */
  bandOf?: (mark: number) => number
): { targetMark: number; targetBand: number } => {
  const safeTotal = Math.max(0, totalMarks);
  const safeCurrent = Math.max(0, Math.min(currentMark, safeTotal));
  const bandAt = bandOf ?? ((mark: number) => getBandForMark(mark, safeTotal, tier));
  const currentBand = bandAt(safeCurrent);
  // What a full-mark response to THIS question is worth — the Verb Gate's
  // ceiling, not Band 6.
  const ceilingBand = bandAt(safeTotal);

  const oneMark = Math.min(safeTotal, safeCurrent + 1);
  // The lowest mark above the student's own that earns a higher band.
  let nextBandStart: number | undefined;
  if (currentBand < ceilingBand) {
    for (let mark = safeCurrent + 1; mark <= safeTotal; mark++) {
      if (bandAt(mark) > currentBand) {
        nextBandStart = mark;
        break;
      }
    }
  }
  const targetMark =
    nextBandStart !== undefined && nextBandStart - safeCurrent <= MAX_BAND_STEP_MARKS
      ? nextBandStart
      : oneMark;

  return { targetMark, targetBand: bandAt(targetMark) };
};

/**
 * The band a full-mark response to this question can reach — i.e. the ceiling a
 * student is working toward, set by the verb's cognitive tier. This is the
 * single definition of a question's "target band"; the writing area, keyword
 * panels and metrics all colour themselves from it so the destination band is
 * one predefined colour everywhere.
 */
export const getTargetBand = (totalMarks: number, tier: number = 4): number =>
  getBandForMark(totalMarks, totalMarks, tier);

/**
 * The target band for a whole cognitive tier — the ceiling colour a question at
 * that tier carries across the UI.  This equals the tier number itself (Tier 1 →
 * Band 1 red, Tier 4 → Band 4 green, Tier 6 → Band 6 purple), so the verb's
 * colour in the Command Verb Hierarchy ribbon is always the same as the highest
 * colour shown for any prompt using that verb.
 */
export const getTierTargetBand = (tier: number): number =>
  TIER_GROUPS.find((g) => g.tier === tier)?.maxBand ?? Math.max(1, Math.min(6, tier));

/**
 * The band ceiling a command verb allows — the highest band a response to a
 * question using this verb can demonstrate, set by the verb's cognitive demand.
 * Thin wrapper over {@link getTierTargetBand} keyed by verb for call sites that
 * only have the term. See the band-model note above.
 */
export const getVerbBandCeiling = (verb: PromptVerb): number =>
  getTierTargetBand(getCommandTermInfo(verb).tier);

export const TIER_WORD_COUNT_MULTIPLIERS: { [key: number]: number } = {
  1: 0.8,
  2: 1.0,
  3: 1.2,
  4: 1.5,
  5: 1.8,
  6: 2.0,
};

// Refined metrics based on NESA data:
// 1 mark = 1-10 words.
// 3 marks = 40-80 words. (~20 words/mark)
// 5 marks = 110-160 words. (~27 words/mark)
// 8 marks = 220-350 words. (~35 words/mark)
// 10 marks = 320-450+ words. (~38 words/mark)
export const BAND_METRICS = [
  { band: 6, wordCountMultiplier: { min: 32, max: 45 } }, // Target: 10 marks -> 320 words min
  { band: 5, wordCountMultiplier: { min: 27, max: 35 } }, // Target: 8 marks -> 216 words min
  { band: 4, wordCountMultiplier: { min: 20, max: 30 } }, // Target: 5 marks -> 100 words min
  { band: 3, wordCountMultiplier: { min: 13, max: 20 } }, // Target: 3 marks -> 40 words min
  { band: 2, wordCountMultiplier: { min: 8, max: 15 } }, // Target: 2 marks -> 16 words min
  { band: 1, wordCountMultiplier: { min: 2, max: 10 } }, // Target: 1 mark -> 2 words min
];

export const getBandForWordCount = (wordCount: number, totalMarks: number): number => {
  for (const metric of BAND_METRICS) {
    if (wordCount >= Math.round(totalMarks * metric.wordCountMultiplier.min)) {
      return metric.band;
    }
  }
  return 1;
};

/**
 * How long a full-mark answer to a question worth `marks` usually runs, in
 * words — the ONE length the app states anywhere.
 *
 * Three things read it: the marker (through `getStructureGuide`, which tells
 * it what a full-mark answer looks like), the sample-answer generator (the
 * same), and the live word guide under the student's draft
 * (`useWritingMetrics`). The live guide used to derive its own figure from the
 * question's BAND CEILING instead — `BAND_METRICS[band].min × marks` — and a
 * command verb caps the band, so a 4-mark DESCRIBE (Band 2 at most) was given
 * 8 words a mark: "about 32 words", while the marker was told the same
 * question's full-mark answer runs 80-120. A student following the guide wrote
 * a third of what the marker was looking for.
 */
const FULL_MARK_WORDS: Record<number, [number, number]> = {
  1: [1, 10],
  2: [15, 40],
  3: [40, 80],
  4: [80, 120],
  5: [110, 160],
  6: [140, 220],
  7: [180, 280],
  8: [220, 350],
  9: [280, 400],
  10: [320, 450],
};

/** `[min, max]` words for a full-mark answer. Past 10 marks it scales at the
 *  10-mark rate (32-45 words a mark). */
export const getFullMarkWordRange = (marks: number): [number, number] => {
  const m = Math.max(1, Math.round(marks || 1));
  if (m <= 10) return FULL_MARK_WORDS[m];
  return [m * 32, m * 45];
};

const STRUCTURE_BY_MARK: Record<number, string> = {
  1: 'Recall a single fact, term, or feature.',
  2: 'Recall two distinct points OR one point + a brief example.',
  3: 'Three clear points OR two points + one relevant example OR a simple cause-effect link.',
  4: 'Clear explanation with at least two linked points and one specific example/quote. Logical connections shown.',
  5: 'Detailed explanation OR beginning of analysis: breaks concept into parts, shows relationships, uses specific evidence.',
  6: 'Sophisticated breakdown of components, clear patterns/relationships identified, multiple pieces of evidence integrated.',
  7: 'Analysis + explicit judgement or assessment of significance/effectiveness/limitations. Weighs evidence.',
  8: 'Sustained judgement supported by detailed, integrated evidence. Consider alternatives or implications.',
  9: 'Perceptive, nuanced judgement. Addresses counter-arguments or limitations. Original insight.',
  10: 'Seamless synthesis of ideas, highly original or perceptive conclusion, exceptional depth and fluency.',
};

/**
 * The structural expectation for a full-mark answer worth `mark` marks, without
 * the word range. For a surface that states the length as a figure of its own
 * (the question's "what the marker looks for" panel) and so must not say it twice.
 */
export const getStructureExpectation = (mark: number): string =>
  STRUCTURE_BY_MARK[Math.max(1, Math.min(10, Math.round(mark || 1)))];

/**
 * Returns the explicit structural requirements for a given mark based on NESA guidelines.
 * Used by the AI to generate accurately structured sample answers, and given to
 * the marker as what a full-mark answer looks like. The word range comes from
 * `getFullMarkWordRange`, so it cannot drift from the live guide.
 */
export const getStructureGuide = (mark: number): string => {
  const m = Math.max(1, Math.min(10, Math.round(mark || 1)));
  const [min, max] = getFullMarkWordRange(mark);
  return `${STRUCTURE_BY_MARK[m]} (Approx ${min}-${max}${m >= 10 ? '+' : ''} words)`;
};

/** The pace the HSC papers allow: 40 minutes for 20 marks, 75 for Business Studies' 40. */
export const HSC_MINUTES_PER_MARK = 1.8;

/**
 * Recommended writing time (in seconds) for a question, derived from the verb's
 * NESA-aligned time range and the question's mark value. Interpolates linearly
 * between the verb's min/max time as the marks move from the verb's min to max.
 *
 * Past the verb's top mark the line is carried on at the standard HSC pace
 * rather than flattened. A 20-mark DISCUSS (typical range 5-10) used to get the
 * verb's ceiling, 18 minutes, against the 35-40 minutes the real paper allows
 * for the same question; a question inside the verb's range is untouched.
 */
export const getRecommendedTime = (totalMarks: number, verbInfo: CommandTermInfo): number => {
  const [minTime, maxTime] = verbInfo.timeRange;
  const [minMarks, maxMarks] = verbInfo.markRange;
  const markSpan = maxMarks - minMarks;
  const timeSpan = maxTime - minTime;

  let minutes: number;
  if (markSpan <= 0) {
    minutes = (minTime + maxTime) / 2;
  } else {
    const ratio = Math.max(0, Math.min(1, (totalMarks - minMarks) / markSpan));
    minutes = minTime + ratio * timeSpan;
    if (totalMarks > maxMarks) minutes = maxTime + (totalMarks - maxMarks) * HSC_MINUTES_PER_MARK;
  }

  return Math.round(minutes * 60);
};

/**
 * Expected character count range for a full-mark answer, interpolated from the
 * verb's charRange based on where the question's marks fall within the verb's
 * markRange.
 *
 * Past the verb's top mark the range is carried on in proportion to the marks,
 * as getRecommendedTime carries on the time and getFullMarkWordRange the words.
 * It used to stop there, so a 20-mark DISCUSS (typical range 5-10) was held to
 * the 10-mark figure, 2,250-3,000 characters. NESA's own 2012 Business Studies
 * Question 26 samples put a Band 5/6 response at about 4,400 characters and a
 * Band 4/5 at 3,200-4,800 (projectDocs/calibration-pilot.md), so the old range
 * described a mid-band answer as full length: the live guide warned a Band 6
 * draft that it was too long, exemplars were written at half length, and a
 * rewrite of a strong answer was capped below the answer's own length.
 */
export const getExpectedCharRange = (
  totalMarks: number,
  verbInfo: CommandTermInfo
): [number, number] => {
  const [minChars, maxChars] = verbInfo.charRange;
  const [minMarks, maxMarks] = verbInfo.markRange;
  const markSpan = maxMarks - minMarks;

  if (markSpan <= 0) return [minChars, maxChars];

  const ratio = Math.max(0, Math.min(1, (totalMarks - minMarks) / markSpan));
  const min = Math.round(minChars + ratio * (maxChars - minChars) * 0.5);
  const max = Math.round(minChars * 0.5 + (minChars * 0.5 + ratio * (maxChars - minChars)));
  const range: [number, number] = [min, Math.max(min + 50, max)];

  if (totalMarks <= maxMarks || maxMarks <= 0) return range;
  const scale = totalMarks / maxMarks;
  return [Math.round(range[0] * scale), Math.round(range[1] * scale)];
};

/**
 * Expected number of syllabus terms for a question, interpolated from the verb's
 * syllabusTerms range based on the mark value.
 */
export const getExpectedTerms = (totalMarks: number, verbInfo: CommandTermInfo): number => {
  const [minTerms, maxTerms] = verbInfo.syllabusTerms;
  const [minMarks, maxMarks] = verbInfo.markRange;
  const markSpan = maxMarks - minMarks;

  if (markSpan <= 0) return Math.round((minTerms + maxTerms) / 2);

  const ratio = Math.max(0, Math.min(1, (totalMarks - minMarks) / markSpan));
  return Math.round(minTerms + ratio * (maxTerms - minTerms));
};
