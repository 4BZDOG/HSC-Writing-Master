import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { Course, LibraryItem, User } from '../types';
import { generateId } from './idUtils';
import { normaliseGuideRows } from './markingGuideLadder';
import { isUnedited } from './shippedCourseStamp';
import { mergeForeignDrafts, type DraftBase, type DraftFields } from './draftMerge';
import { changedCourses, withCourseChanges, type CourseChanges } from './courseChanges';
import {
  migrateAnalyseVerb,
  formatMarkingCriteria,
  CoursesArraySchema,
  recalculateSampleAnswerBands,
  validateAndFixCourses,
  deduplicateSampleAnswers,
  repairPromptIntegrity,
  normaliseCourseOutcomeLinks,
} from './dataManagerUtils';

// Current data version - increment when structure changes
// 2.4.0: NESA-aligned band formula — removed the marks-based cap so the verb's
// tier is the sole ceiling.  Existing sample-answer bands must be recalculated.
// 2.5.0: Two additive optional fields — DotPoint.focusAreas (a teacher's
// hand-set "including …" list, absent meaning "parse the description") and
// SampleAnswer.derivedFromStudent (an AI sample that is a lift of a student's
// own response). Both are absent on older data and mean exactly what their
// absence meant before, so there is no migration step: the version moves only
// so a returning install is recorded against the schema it is actually on.
// 2.6.0: `year` on Topic and CourseOutcome — Year 11 and Year 12 as two
// syllabuses under one course name. Additive and optional in the same way:
// absence means Year 12, which is what every topic written before this is, so
// again there is nothing to migrate.
// 2.7.0: `Prompt.scenarioImage` — a lightweight reference (id/alt/updatedAt/
// storagePath) to an image stored in its own `scenario_images_store` IDB
// object store (see DB_VERSION 4 below), not inline on the Prompt itself.
// Additive and optional in the same way: absence means "no image", which is
// what every prompt written before this meant, so there is nothing to
// migrate here either.
// 2.8.0: `Course.status` — an admin publication gate ('draft' | 'published').
// Additive and optional in the same way: absence means "published", which is
// what every course written before this meant, so there is nothing to
// migrate here either.
// 2.10.0: `Prompt.draftElapsedSeconds` — time already spent on a question's
// draft, saved beside `userDraft` so a reload does not hand back the full
// budget. Additive and optional in the same way: absence means "no time
// recorded", which is what every draft written before this meant, so there is
// nothing to migrate. Note the number: `isOlderThan` below parses versions
// numerically precisely so that this bump — the first two-digit minor — does
// not re-run every migration from 2.2.0 on a returning install.
// 2.13.0: copies of shipped courses carry `shippedHash`, so the shipped-course
// sync can tell an unedited copy from an edited one. Unedited copies are brought
// up to date and edited copies are kept. A copy saved before this has no
// fingerprint, so it is kept as a backup course and replaced by the shipped
// version. `useSyllabusData` runs the sync for any library saved before 2.13.0.
// 2.14.0: marking guides are written in HSC marking-guideline style, highest
// mark first with a capitalised performance verb opening each row, and the
// shipped courses changed under every browser that had already synced at
// 2.13.0. The version bump is what makes those browsers sync again, and the
// migration puts the guides of courses the user owns (their own, edited copies
// and backups) in the same shape. An unedited copy of a shipped course is left
// for the sync to replace, because rewriting it first would change its content
// and make it look edited.
// 2.15.0: NESA fact-check fixes to the shipped courses (command-term definitions,
// Software Engineering wording and placement, Year 11 topic tags, a Business
// Studies typo). The bump makes browsers already at 2.14.0 sync again.
// 2.16.0: Software Engineering and Enterprise Computing rebuilt from NESA's syllabus
// (Year 11 and Year 12 as separate topics). Browsers already at 2.15.0 sync again.
// 2.17.0: a student's draft no longer makes a shipped course count as edited, so the sync
// can refresh it, and it carries the draft across. Browsers at 2.16.0 whose courses were
// kept because of a draft sync again.
// 2.18.0: six structure-only courses added from NESA's current syllabuses (Health and Movement
// Science, Biology, English Studies, English EAL/D, English Extension 1, History Extension).
// 2.19.0: the rest of the Modern History, Ancient History, Legal Studies, Economics and English
// Advanced syllabuses added as structure, and five Geography dot points put on one line.
// 2.20.0: an extended response (15+ marks) reaches Band 6 whatever its verb, so the bands
// stored on its sample answers are recalculated (projectDocs/calibration-pilot.md).
// 2.21.0: that is withdrawn. A question's ceiling is its verb's tier again, and a guide written
// in mark ranges gives one band per row (utils/guideBands.ts), so stored bands are recalculated
// once more and every exemplar sits in the band of the guide row that holds it.
// 2.22.0: 74 English Standard past HSC questions from the 2019–2023 papers (Paper 1 Section II and
// Paper 2), with exemplars. Browsers at 2.21.0 sync again to receive them.
// 2.23.0: the Syllabus Terms of 349 shipped questions that had five or fewer are broadened,
// each new term one the question's full-mark exemplar already uses.
// 2.27.0: 20 past HSC questions from the 2025 Software Engineering and Enterprise Computing
// papers, with NESA's published full-mark responses as verified exemplars.
// 2.28.0: `ScenarioImageRef.src`, an image shipped under public/ (a past paper's table, dashboard
// or slideshow), and 13 more 2025 Software Engineering and Enterprise Computing past questions.
// Additive and optional; browsers at 2.27.0 sync again to receive them.
// 2.29.0: the marking guides, exemplar feedback and longest exemplars of 601 Software Engineering
// and Enterprise Computing questions rewritten in NESA's 2025 marking-guideline style. Browsers at
// 2.28.0 sync again to receive them.
// 2.30.0: six 2025 past parts that are not answered in writing (dropdown, matching, table and
// spreadsheet items: SE 13, 15(a), 23(c); EC 13, 15(a), 18) removed. Browsers at 2.29.0 sync
// again to drop them.
// 2.31.0: Business Studies and English Standard past questions reviewed against NESA's papers and
// marking guidelines: NESA's sample answers as the Business Studies full-mark exemplars, the 2024
// English ladders restored verbatim, generic English essays made text-agnostic, stimulus images, and
// four questions added (BS 2022 21(c), 2024 21(b), 2025 25; English Standard 2024 Paper 1 Q6).
// 2.32.0: English Advanced past questions: the Common Module essays shared with English Standard
// (2019–2024), the Module A, B and C questions set once for all texts (2019–2025), and the existing
// essays made text-agnostic.
// 2.33.0: 29 text-specific English Advanced past questions (Module A 2021, 2022 and 2025; Module B
// 2019, 2020, 2022 and 2025) on the public-domain texts and pairs anchored on them.
// 2.34.0: 36 text-specific English Advanced past questions on texts not in the public domain (Ishiguro,
// Malouf, Ibsen, Dylan Thomas, de Waal, Nabokov, Good Night, and Good Luck, Unfolding Florence, Camus and
// Daoud, Plath and Hughes).
// 2.35.0: English compositions move from CONSTRUCT (Tier 4) to a new COMPOSE verb (Tier 6). In English
// Standard, Studies and EAL/D a composition tops out at Band 5 (`Prompt.bandCeiling`); 31 app-written stems
// read "Compose", and 17 of their marking guides gain the rows the new tier needs.
// In every course but English Standard, Studies and EAL/D an extended response (15+ marks) reaches Band 6
// whatever its verb.
// 2.36.0: Software Engineering past-question review: a duplicated, garbled marker note on 2025 Q17 removed and
// the note on NESA's Q26 sample corrected; the same duplicate removed from Enterprise Computing 2025 Q14, and five
// EC 2025 questions' run-on marker notes split into separate notes; 29 exemplar lists (SE 28, Economics 1) put
// highest mark first and 25 SE full-mark feedback tails ("No further marks are available.") removed.
// 2.37.0: HSC Biology's first questions: 61 Section II parts from the 2023, 2024 and 2025 papers, with NESA's
// ladders and sample answers and 37 stimulus figures.
// 2.38.0: App-written questions reviewed against each course's past papers. Business Studies, Enterprise
// Computing, Software Engineering and Geography fixes; Geography's past questions take NESA's own sample answers.
// 2.39.0: English Standard (113) and English Advanced (60) app-written questions print the invented texts they
// ask about, which they had described but never shown.
// 2.40.0: navigator text made consistent across every shipped course. A course is named for its subject ("Biology",
// no "HSC" prefix); a topic carries no year prefix or "11–12" suffix, since the year control says the year and a
// Year 11 and a Year 12 topic may share a name; core topics are plain ("The criminal justice system", no "(core)" or
// "Core study:"); option topics are "<group>: <title>" ("Case study (List A): Troy", "Option: Consumer law"); and the
// Business Studies and Geography sub-topic names and dot points are sentence case. Ids are unchanged, so browsers at
// 2.39.0 refresh their unedited copies in place. An edited copy keeps its name and is offered the update, and an
// import still finds a course saved as "HSC Biology" when the file says "Biology".
// 2.41.0: syllabus alignment. Geography takes NESA's full statements (the "including" sub-points its dot points
// lacked) and gains the Year 11 Geographical tools and Geographical inquiry skills focus areas; Economics gains the
// 11 Year 12 statements NESA writes with an equation; Business Studies gains its Preliminary course (2010 syllabus)
// and outcomes P1–P10; Health and Movement Science gains its first 138 questions. No question was removed.
// 2.42.0: five new structure-only courses (not ticked in the first-run picker): Chemistry, Physics and Earth and
// Environmental Science (2025 syllabuses, from NESA's page data), Community and Family Studies (amended 2022) and
// Society and Culture (2013) (from NESA's syllabus documents). A browser that already synced is offered them once.
// 2.43.0: the 2025 HSC paper as past questions in 13 courses (247 questions), so the question generator calibrates
// against NESA's latest wording and ladders: Legal Studies, Economics, Modern and Ancient History, Chemistry, Physics,
// Earth and Environmental Science, CAFS, Society and Culture, English Studies, EAL/D, Extension 1, History Extension.
// 2.44.0: Community and Family Studies filled in: the 2022–2024 HSC papers as past questions (56), and 302 new
// questions so every Year 11 and Year 12 dot point has at least one (375 questions, from 17).
// 2.45.0: Society and Culture filled in: the 2022–2024 HSC papers as past questions (30), and 290 new questions
// so every Preliminary and HSC dot point has at least one (330 questions, from 10).
// 2.46.0: Business Studies Preliminary filled in: 254 new questions so every Year 11 dot point has two (695
// questions, from 441).
// 2.47.0: Biology filled in: the 2022 HSC paper as past questions (18), and app-written questions for every
// Year 11 dot point and all but ten Year 12 dot points.
// 2.48.0: Economics filled in: 290 new questions so every Year 11 and Year 12 dot point has at least one (567
// questions, from 277).
// 2.49.0: Legal Studies filled in: 266 new questions so every Year 11 and Year 12 dot point has at least one (607
// questions, from 341).
// 2.50.0: Five structure-only courses from the roadmap's first wave: Studies of Religion I and II, Visual Arts,
// Food Technology and Investigating Science.
// 2.51.0: Three more structure-only courses: Aboriginal Studies, Agriculture and Engineering Studies.
// 2.52.0: Written-response questions for Chemistry, Physics and Earth and Environmental Science (922 new);
// calculation questions removed from the science courses.
// 2.53.0: 332 more written-response science questions (Chemistry 74%, Physics 58%, EES 80% of dot points).
// 2.54.0: 412 more written-response science questions; Chemistry 90%, Physics 84%, EES 100% of dot points
// (the rest are calculation-only dot points, skipped on purpose).
// 2.55.0: 1,407 sample answers that were too short for their mark moved down to a mark their length supports.
// 2.56.0: Health and Movement Science ticked by default, and re-offered to browsers that left it unticked.
// 2.58.0: 100 shipped questions linked only to the other year's outcomes now link their own year's (Geography, Ancient History, English Standard).
// 2.59.0: Tidy Terms applied to the shipped questions under the new syllabus-term rule (883 non-terms removed from 782 questions;
// task-instruction wording such as "close reference to the prescribed text" dropped, real phrases of up to six words kept).
// 2.60.0: Curated syllabus terms added to 714 questions whose lists were short (775 terms, mined from each question's own sample answers).
// 2.61.0: Ancient History past HSC questions from the 2019–2024 papers (414, with 25 printed figures).
// 2.62.0: Modern History past HSC questions from the 2019–2024 papers (268, with 13 printed figures).
// 2.63.0: Biology past HSC questions from the 2019–2021 papers (53, with 32 printed figures).
// 2.64.0: Chemistry past HSC questions from the 2019–2024 papers (68, with 35 printed figures).
// 2.65.0: Physics past HSC questions from the 2019–2024 papers (89, with 54 printed figures).
// 2.66.0: Business Studies past HSC questions from the 2015–2019 papers (72, with 9 printed figures).
// 2.67.0: Society and Culture (30) and Community and Family Studies (57, with 4 printed figures) past HSC questions from the 2019–2021 papers.
// 2.68.0: Nine "Evaluate" past questions tagged EVALUATE (were ASSESS); task-instruction wording such as "to what extent" and "the extract provided" dropped from 37 term lists.
// 2.69.0: 176 reviewed syllabus terms added to 156 questions (Missing Terms); 34 history and science exemplars lengthened.
// 2.70.0: 66 full-mark exemplars revised to use the question's own terms; 294 curated terms on 286 short Syllabus Terms lists.
// 2.71.0: Economics past HSC questions from the 2019–2024 papers (92, with 15 printed figures).
// 2.72.0: Earth and Environmental Science past HSC questions from the 2019 paper (17, with 3 printed figures).
// 2.73.0: History Extension past HSC questions from the 2019–2024 papers (12).
// 2.74.0: Legal Studies past HSC questions from the 2019–2024 papers (86).
// 2.75.0: Earth and Environmental Science past HSC questions from the 2020–2024 papers (96, with 29 printed figures).
// 2.76.0: 266 questions gain the term their syllabus heading names ("inflation", "unemployment", "salinity").
// 2.77.0: 2026 HSC papers: Health and Movement Science (12, the course's first paper) and Business Studies (16, with 3 printed figures), Legal Studies (14).
// 2.78.0: 2026 HSC papers: Biology (15, with 4 printed figures), Modern History (45).
// 2.79.0: 2026 HSC papers: Physics (19, with 4 printed figures), Chemistry (15, with 8 printed figures).
// 2.80.0: 13 calculation-only 2026 Physics and Chemistry questions removed (science stays written only).
// 2.81.0: Health and Movement Science gains 18 extended-response questions (7, 8 and 12 marks) in the style of its first HSC paper.
// 2.82.0: 2026 HSC papers: Economics (14, with 1 printed figure), English Standard (3) and English Advanced (3).
// 2.83.0: 2026 HSC papers: Ancient History (60).
// 2.84.0: 2026 HSC papers: Society and Culture (10), Community and Family Studies (19).
// 2.85.0: 2026 HSC papers: Earth and Environmental Science (16, with 6 printed figures).
// 2.86.0: 2026 HSC papers: Geography (10).
// 2.87.0: Content Studio pass on the new content: 51 syllabus terms added (Add Terms), four Economics "Evaluate" questions tagged EVALUATE, lower exemplars lengthened.
// 2.88.0: Missing Terms cleared library-wide: 165 syllabus terms on 159 questions, after the gap rule stopped proposing fragments.
// 2.89.0: 2026 HSC papers: Software Engineering (16) and Enterprise Computing (14) from NESA's online exams; 887 stems open with a sentence-case verb.
// 2.90.0: 32 code questions for Software Engineering programming dot points, 34 data-stimulus questions for Enterprise Computing; code identifiers in prose marked as inline code.
// 2.91.0: every code block in Software Engineering and Enterprise Computing names its language (39 fences tagged).
// 2.92.0: Software Engineering and Enterprise Computing stems mark up their lists and code (17 questions); an Ancient History credit line joined to its copyright line.
// 2.97.0: 55 app-written questions put a capital command verb into sentence case (Earth and Environmental Science 48, Physics 3, Economics 2, Chemistry 1, Enterprise Computing 1).
// 2.98.0: AI-written practice questions, labelled in each scenario: 12 Ancient History (short, source and extended response) and 14 Software Engineering; 10 repeated Software Engineering questions retired (data/retiredPrompts.json).
// 2.99.0: 12 AI-written Enterprise Computing practice questions (5 to 8 marks), two with figures.
// 2.100.0: 8 AI-written Business Studies 20-mark practice questions (essays and business reports).
// 2.101.0: 4 more Business Studies 20-mark practice questions.
// 2.102.0: 9 AI-written Community and Family Studies 15-mark practice questions.
// 2.103.0: 8 AI-written English Standard practice questions, including three extended responses.
// 2.104.0: 8 AI-written English Advanced practice questions, including three extended responses.
// 2.105.0: 8 AI-written Modern History practice questions for the Australia national study.
// 2.106.0: 8 AI-written Legal Studies criminal justice practice questions.
// 2.107.0: 8 AI-written Economics practice questions on economic issues and policy.
// 2.108.0: 12 AI-written Society and Culture depth study long responses.
// 2.109.0: Economics practice ids renamed; they collided with Enterprise Computing.
// 2.110.0: 6 AI-written Economics long responses (global economy, economic management).
// 2.111.0: 5 AI-written Geography 20-mark long responses.
// 2.112.0: 6 AI-written Modern History essays (Russia; Conflict in Europe).
// 2.113.0: 7 AI-written Ancient History personality essays.
// 2.114.0: 6 AI-written Legal Studies option essays (family law, workplace law).
// 2.115.0: 6 AI-written Ancient History historical period essays.
// 2.116.0: 4 AI-written Ancient History essays (remaining historical periods).
// 2.117.0: 4 AI-written Geography questions with fictional stimuli.
// 2.118.0: 10 AI-written Modern History essays (national studies and peace and conflict).
// 2.119.0: Four Craft of Writing questions for English Standard and Advanced.
// 2.120.0: 9 AI-written Modern History questions (core study and Change in the Modern World).
// 2.121.0: 15 AI-written Biology questions (Heredity and skills).
// 2.122.0: 16 AI-written Biology questions (disease dot points).
// 2.123.0: 14 AI-written Biology questions (biodiversity and biotechnology dot points).
// 2.124.0: 35 AI-written CAFS questions (research, groups, parenting and caring, individuals and families).
// 2.125.0: 17 more AI-written CAFS questions (individuals and families, technology, individuals and work).
// 2.126.0: 20 AI-written Society and Culture questions for dot points left empty by hiding past HSC questions.
// 2.127.0: 19 AI-written Physics questions for dot points left empty by hiding past HSC questions.
// 2.128.0: 17 AI-written Earth and Environmental Science questions for dot points left empty by hiding past HSC questions.
// 2.129.0: 16 AI-written Chemistry questions for dot points left empty by hiding past HSC questions.
// 2.130.0: 6 AI-written Biology questions for the last dot points left empty by hiding past HSC questions.
// 2.131.0: 36 more AI-written Modern History questions for dot points left empty by hiding past HSC questions.
// 2.132.0: 38 AI-written Ancient History questions for dot points left empty by hiding past HSC questions.
// 2.133.0: 7 AI-written English Advanced 20-mark questions for hidden-gap dot points.
// 2.134.0: 11 AI-written English Standard 20-mark questions for hidden 15+ gap points.
// 2.135.0: 118 AI-written Ancient History questions (a 4-mark revision question and a 15-mark extended response) for the 59 dot points of Minoan Crete, Han China and Athens under Pericles left empty by hiding past HSC questions.
// 2.136.0: 8 AI-written EAL/D questions (a 20-mark and a 5-mark question) for four dot points left without a visible question.
// 2.137.0: HSC-style figures for app-written questions in Biology, Chemistry, Physics, Earth and Environmental Science, Geography and Economics (57 figures, scripts/figures).
// 2.138.0: Corrected app-written questions that pointed to a table, diagram or data the scenario did not give (17 prompts in Biology, Chemistry, Economics and Geography).
// 2.139.0: Gave the values or reworded the last app-written questions that pointed to a table, graph, flow chart, soil profile or aerial photograph the scenario did not give (Chemistry, Physics, Earth and Environmental Science, Geography).
// 2.140.0: 444 AI-written Modern History questions (a 25-mark extended response and a 4-mark revision question) for the Year 12 dot points left without a visible question.
// 2.141.0: 59 Ancient History 15-mark questions reworked into source-based form (labelled hypothetical stimuli), and 4-mark questions fact-checked.
// 2.142.0: English Advanced, Standard and EAL/D questions corrected after a web fact-check of their stimuli, quotations and details.
// 2.143.0: Gave Studies of Religion I and II dot points visible questions and corrected a Soto Zen origin sentence after a web fact-check.
// 2.144.0: Ancient History questions checked against web pages: dates that sources dispute reworded by reign, and unsupported claims corrected, generalised or removed in the 118 Minoan Crete, Han China and Athens questions.
// 2.145.0: English questions reworded where a detail could not be confirmed against a source, and the Commissioner's line in the Things Fall Apart question corrected to the novel's wording.
// 2.146.0: Re-checked Studies of Religion I and II samples against opened pages: sourced census, migration and Quran wording, removed unconfirmed specifics, and corrected RFDS and NSW Ecumenical Council details.
// 2.147.0: Modern History Core Study and Change in the Modern World: the 91 visible 25-mark essays are replaced by 12-mark source-based questions with hypothetical sources, to match the real paper's Section I and Section IV forms, and checked against web pages.
// 2.148.0: Checked Studies of Religion samples on Nagarjuna, the Garudhammas, murti, Israfil and two Isaiah lines against opened pages, and reworded the unconfirmed details.
// 2.149.0: Rewrote the Isaiah and Amos 4-mark Judaism sample on confirmed Amos 5:21 to 24 and Isaiah 1:11 to 17 content, to bring it into the word band.
// 2.150.0: Modern History Year 12 questions (batch 1 of 7): the 25-mark and 4-mark questions from the first 50 of the remaining dot points checked against web pages, with unconfirmed facts corrected or removed.
// 2.151.0: 16 Ancient societies (Persia in the time of Darius and Xerxes) dot points with no visible question gained a 4-mark revision question and a 15-mark source-based extended response, with the claims fact-checked against opened web pages.
// 2.152.0: Modern History Year 12 questions (batch 2 of 7): the 25-mark questions from the next 50 dot points checked against web pages, with unconfirmed facts corrected or removed.
// 2.153.0: Modern History Year 12 questions (batch 3 of 7): the 25-mark questions from the next 50 dot points checked against web pages, with unconfirmed facts corrected or removed.
// 2.154.0: Modern History Year 12 4-mark and 25-mark questions (batch 4 of 7, part): questions checked against web pages, with unconfirmed facts corrected or removed.
// 2.155.0: 15 Ancient societies (Sparta to the Battle of Leuctra 371 BCE) dot points with no visible question gained a 4-mark revision question and a 15-mark source-based extended response, with the claims fact-checked against opened web pages.
// 2.156.0: Modern History Year 12 questions (batch 4 of 7, rest): the 13 questions left over from the last batch checked against web pages, with unconfirmed facts corrected or removed.
// 2.157.0: Modern History Year 12 4-mark questions (batch 5 of 7): questions checked against web pages, with unconfirmed facts corrected or removed.
// 2.158.0: 6 Ancient societies (Israel from Solomon to the fall of Samaria) dot points with no visible question gained a 4-mark revision question and a 15-mark source-based extended response, with the claims fact-checked against opened web pages.
// 2.159.0: Modern History Year 12 4-mark questions (batch 6, part): questions checked against web pages, with unconfirmed facts corrected or removed.
// 2.160.0: Modern History Year 12 4-mark questions checked against web pages (Indonesia, Iran, Japan, Soviet Union, United States, Vietnam and Cambodia), with unconfirmed details corrected.
// 2.161.0: 11 Historical personalities (Egypt – Hatshepsut) dot points with no visible question gained a 4-mark revision question and a 15-mark source-based extended response, with the claims fact-checked against opened web pages.
// 2.162.0: 27 Historical personalities dot points (Egypt – Akhenaten; The Near East – Xerxes) with no visible question gained a 4-mark revision question and a 15-mark source-based extended response, with the claims fact-checked against opened web pages.
// 2.163.0: Modern History Year 12 4-mark questions checked against web pages (Peace and conflict: Vietnam, Cambodia and Laos; Gulf; Pacific; Soviet Union; Iran), with unconfirmed details corrected or removed.
// 2.164.0: Modern History Year 12 4-mark questions checked against web pages (Cold War détente and renewal; Israel and Lebanon; the Pacific War; Vietnam; the Gulf), with unconfirmed details corrected or removed.
// 2.165.0: Review of the questions added since 2.132.0: fixed factual, wording and marking-guide problems found in a sample, and rewrote one Studies of Religion I question that repeated another word for word.
// 2.166.0: 20 Biology written questions for ten dot points that had none (working scientifically, Punnett squares and Biotechnology). AI-written.
// 2.167.0: Ancient History recent questions checked (first 92): facts, marking guides and samples corrected, and the AI-written note added where missing.
// 2.168.0: Ancient History recent questions checked (the remaining 168): facts, marking guides and samples corrected.
// 2.169.0: Modern History recent questions checked (first batches): facts, marking guides and samples corrected, and the AI-written note added.
// 2.170.0: Modern History recent questions checked (the rest): facts, marking guides and samples corrected, and the AI-written note added.
// 2.171.0: Studies of Religion I recent questions checked: facts, marking guides and samples corrected, and the AI-written note added.
// 2.172.0: Studies of Religion II recent questions checked: facts, marking guides and samples corrected, and the AI-written note added.
// 2.173.0: Recent English, science, economics and geography question edits checked, and five over-long samples trimmed.
// 2.174.0: 108 Year 11 Geography written questions for 54 tools and skills dot points that had none. AI-written.
// 2.175.0: 418 Year 11 Modern History questions for 209 dot points that had none. AI-written.
// 2.176.0: Two Literary Worlds practice questions for English Extension 1.
// 2.177.0: Two source-based Constructing History questions for History Extension.
// 2.178.0: Two History Extension questions on causal certainty and digitisation.
// 2.179.0: Six History Extension questions covering the remaining Constructing History past-paper gaps.
// 2.180.0: Two History Extension exam-transfer questions and a causal wording fix.
// 2.181.0: Three Constructing History questions on historical roles, narrative structure and evidence.
// 2.182.0: Three History Extension questions completing Constructing History coverage.
// 2.183.0: Three questions for the History Extension Athenian democracy case study.
// 2.184.0: Nine History Extension questions for Cleopatra VII, Elizabeth I and early modern witch trials.
// 2.186.0: Twelve Ancient History practice questions for the Greek World 500–440 BCE.
export const DATA_VERSION = '2.186.0';

/**
 * Built-in courses retired from the shared library in 2.11.0: the Biology and
 * Biology Advanced samples, the Chemistry Advanced sample and the template. A
 * returning browser keeps the library it saved, so the seed never reaches it
 * again on its own. The migration removes these ids, and only these, so a
 * teacher's own courses are never touched.
 */
export const RETIRED_SEED_COURSE_IDS: readonly string[] = [
  'course-3cb7f305-5233-428e-8255-566fa5c10560', // HSC Biology (manifest file)
  'course-bio-advanced', // Biology (Advanced), built-in sample
  'course-chemistry-advanced', // Chemistry (Advanced), built-in sample
  'course-template-01', // template course
];

export const STORAGE_KEYS = {
  COURSES: 'hsc-ai-evaluator-courses', // Legacy key for migration check
  STATE_PATH: 'hsc-ai-evaluator-path',
  DATA_VERSION: 'hsc-ai-evaluator-version',
  // The curriculum revision and data version a saved library was built at, per
  // account (services/curriculumRevision.ts). Read before the curriculum is downloaded.
  CURRICULUM_COPY: 'hsc-ai-evaluator-curriculum-copy',
  // Every shipped course id this browser has been offered, so the sync adds only
  // courses that are new, never one the user unticked in the picker or deleted.
  OFFERED_SHIPPED: 'hsc-ai-evaluator-offered-shipped',
  BACKUP_PREFIX: 'hsc-ai-evaluator-backup-', // Legacy key
  API_STATS: 'hsc-ai-evaluator-api-stats',
  API_GUARD: 'hsc-ai-evaluator-api-guard', // Persisted circuit-breaker cooldown
  AUTH_USER: 'hsc-ai-auth-user-v2',
  AI_CONFIG: 'hsc-ai-evaluator-ai-config', // Active AI engine per role (basic/reasoning)
  QUOTA_WARNINGS: 'hsc-ai-evaluator-quota-warnings', // Per-UTC-day dedupe of 80%/100% quota toasts
  // Last theme shown, read by the inline script in index.html before React
  // mounts so the sign-in screen opens in it. Keep the two strings in step.
  THEME: 'hsc-ai-evaluator-theme',
  // The prescribed texts this reader has picked in the sample answers, most
  // recent first, so a question set on several texts opens on theirs.
  MY_PRESCRIBED_TEXTS: 'hsc-ai-evaluator-my-prescribed-texts',
  // The extract questions this reader answers on a text they studied rather than
  // the one the paper printed (see utils/ownTextAnswer.ts).
  OWN_TEXT_QUESTIONS: 'hsc-ai-evaluator-own-text-questions',
  // How long recent markings and improved answers took here (utils/aiTimings.ts).
  AI_TIMINGS: 'hsc-ai-evaluator-ai-timings',
} as const;

export type StorageStatus = 'IndexedDB' | 'LocalStorage' | 'Supabase' | 'Error' | 'Loading';

// --- IndexedDB Configuration ---

const DB_NAME = 'hsc-ai-evaluator-db';
const DB_VERSION = 4; // Incremented for scenario_images_store
const STORE_MAIN = 'main_store';
const STORE_BACKUPS = 'backups_store';
const STORE_LIBRARY = 'library_store';
const STORE_USERS = 'users_store';
export const STORE_SCENARIO_IMAGES = 'scenario_images_store';
const KEY_COURSES = 'courses_data';
// The library's revision, bumped by every write of KEY_COURSES in the same transaction. A tab
// that saved at revision N knows nothing else has written since while the stored revision is
// still N, so its save can skip reading the library back. Absent on libraries saved before it
// existed, which reads as "unknown", so the first save after an upgrade takes the merge path.
const KEY_COURSES_REV = 'courses_rev';
// The courses that differ from KEY_COURSES (utils/courseChanges.ts). Read the two together.
const KEY_COURSES_CHANGED = 'courses_changed';
// Where the daily backup was last written (its day key and time), kept in the main store so that
// checking it does not read the backup itself, which holds the whole library.
const KEY_BACKUP_STAMP = 'backup_stamp';
const BACKUP_INTERVAL_MS = 60 * 60 * 1000;

interface BackupStamp {
  key: string;
  at: number;
}

interface AppDB extends DBSchema {
  [STORE_MAIN]: {
    key: string;
    value: any;
  };
  [STORE_BACKUPS]: {
    key: string;
    value: {
      timestamp: number;
      dateStr: string;
      data: Course[];
    };
  };
  [STORE_LIBRARY]: {
    key: string;
    value: LibraryItem;
  };
  [STORE_USERS]: {
    key: string;
    value: User;
  };
  [STORE_SCENARIO_IMAGES]: {
    key: string; // promptId
    value: { promptId: string; dataUrl: string; alt?: string; updatedAt: number };
  };
}

let _dbPromise: Promise<IDBPDatabase<AppDB>> | undefined;

export const getDB = () => {
  if (!_dbPromise) {
    _dbPromise = openDB<AppDB>(DB_NAME, DB_VERSION, {
      upgrade(db, _oldVersion, _newVersion, _transaction) {
        if (!db.objectStoreNames.contains(STORE_MAIN)) {
          db.createObjectStore(STORE_MAIN);
        }
        if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
          db.createObjectStore(STORE_BACKUPS);
        }
        if (!db.objectStoreNames.contains(STORE_LIBRARY)) {
          db.createObjectStore(STORE_LIBRARY, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_USERS)) {
          db.createObjectStore(STORE_USERS, { keyPath: 'username' });
        }
        if (!db.objectStoreNames.contains(STORE_SCENARIO_IMAGES)) {
          db.createObjectStore(STORE_SCENARIO_IMAGES);
        }
      },
      // Without these three handlers, a version bump (like STORE_SCENARIO_IMAGES's
      // 3→4) silently hangs forever — no error, nothing in the console — for
      // any returning user who still has an older tab/window of this site open
      // elsewhere. IndexedDB's upgrade transaction just waits for that older
      // connection to close, and does so with zero signal by default.
      blocked(currentVersion, blockedVersion) {
        console.warn(
          `[IndexedDB] Upgrade from v${currentVersion} to v${blockedVersion} is blocked by another open tab of this app. Close other tabs/windows of this site and reload.`
        );
      },
      blocking() {
        // This (already-open, older) connection is itself blocking a NEWER
        // version trying to open elsewhere — e.g. this tab is running a
        // stale build in the background after a deploy, and another tab just
        // loaded the new one. Close it so the other tab's upgrade can
        // proceed instead of hanging.
        void _dbPromise?.then((db) => db.close());
      },
      terminated() {
        // The browser force-closed the connection (e.g. the user cleared
        // site data mid-session). Drop the cached promise so the next
        // getDB() call opens a fresh connection instead of reusing a dead one.
        _dbPromise = undefined;
      },
    });
  }
  return _dbPromise;
};

// --- Database Stats & Management ---

export interface DBStats {
  stores: {
    name: string;
    count: number;
  }[];
  quota: {
    usage: number;
    quota: number;
  } | null;
  isConnected: boolean;
}

export const getDatabaseStats = async (): Promise<DBStats> => {
  try {
    const db = await getDB();
    const storeNames = [STORE_MAIN, STORE_BACKUPS, STORE_LIBRARY, STORE_USERS];

    const stores = await Promise.all(
      storeNames.map(async (name) => {
        const tx = db.transaction(name as any, 'readonly');
        const store = tx.objectStore(name as any);
        const count = await store.count();
        return { name, count };
      })
    );

    let quota = null;
    if (navigator.storage && navigator.storage.estimate) {
      const estimate = await navigator.storage.estimate();
      if (estimate.usage !== undefined && estimate.quota !== undefined) {
        quota = { usage: estimate.usage, quota: estimate.quota };
      }
    }

    return { stores, quota, isConnected: true };
  } catch (error) {
    console.error('Failed to get DB stats:', error);
    return { stores: [], quota: null, isConnected: false };
  }
};

export const clearStore = async (storeName: string): Promise<void> => {
  try {
    const db = await getDB();
    await db.clear(storeName as any);
    // The stamps describe backups in the store just emptied.
    if (storeName === STORE_BACKUPS) {
      const keys = await db.getAllKeys(STORE_MAIN);
      await Promise.all(
        keys
          .filter((key) => key === KEY_BACKUP_STAMP || key.startsWith(`${KEY_BACKUP_STAMP}:`))
          .map((key) => db.delete(STORE_MAIN, key))
      );
    }
    console.log(`Store '${storeName}' cleared.`);
  } catch (error) {
    console.error(`Failed to clear store '${storeName}':`, error);
    throw error;
  }
};

export const getStoreData = async (storeName: string): Promise<any[]> => {
  try {
    const db = await getDB();
    const tx = db.transaction(storeName as any, 'readonly');
    const store = tx.objectStore(storeName as any);
    return await store.getAll();
  } catch (error) {
    console.error(`Failed to get data from store '${storeName}':`, error);
    return [];
  }
};

// --- User Profile Operations ---

/**
 * Persists the user profile to IndexedDB (with a localStorage mirror for fast
 * boot). Returns `false` when the durable IndexedDB write failed, so callers
 * can tell the profile did not actually persist rather than assuming it did.
 */
export const saveUserProfile = async (user: User): Promise<boolean> => {
  try {
    const db = await getDB();
    await db.put(STORE_USERS, user);
    // Also update local storage for fast sync retrieval on boot
    safeSetItem(STORAGE_KEYS.AUTH_USER, user);
    return true;
  } catch (error) {
    console.error('Failed to save user profile:', error);
    return false;
  }
};

export const loadUserProfile = async (username: string): Promise<User | null> => {
  try {
    const db = await getDB();
    const user = await db.get(STORE_USERS, username);
    return user || null;
  } catch (error) {
    console.error('Failed to load user profile:', error);
    return null;
  }
};

/**
 * Erase the locally cached profile for a user. Used by the account-deletion
 * flow (services/dataRightsService.ts): in mock mode this IS the account, and
 * in Supabase mode it clears the local mirror so a deleted account cannot come
 * back from the cache on the next boot.
 */
export const deleteUserProfile = async (username: string): Promise<void> => {
  try {
    const db = await getDB();
    await db.delete(STORE_USERS, username);
  } catch (error) {
    console.error('Failed to delete user profile:', error);
  }
  try {
    window.localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
  } catch {
    /* localStorage unavailable — the IndexedDB record is already gone. */
  }
};

// --- Import drafts -----------------------------------------------------------

/**
 * The unfinished contents of an import modal, so a reload is not a loss.
 *
 * The guard added earlier stops a stray CLICK from discarding a pasted
 * syllabus, but nothing survived the tab crashing, the laptop sleeping, or the
 * session timing out mid-paste — and the whole point of this workflow is that
 * an admin puts twenty minutes of real attention into it. Drafts live in the
 * same store as everything else, keyed per modal, and are written as the user
 * types rather than on close, because "on close" is exactly the moment that
 * does not happen when a tab dies.
 *
 * Deliberately NOT auto-restored: someone opening the modal to start something
 * new should not find last week's paste already in it. The modal offers it.
 */
const DRAFT_PREFIX = 'import_draft:';

/** A draft older than this is not worth offering back. */
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface ImportDraft<T> {
  savedAt: number;
  value: T;
}

export const saveImportDraft = async <T>(key: string, value: T): Promise<void> => {
  try {
    const db = await getDB();
    await db.put(STORE_MAIN, { savedAt: Date.now(), value }, `${DRAFT_PREFIX}${key}`);
  } catch (error) {
    // A draft is a convenience, never a precondition: a full disk or a private
    // window must not break the import it was meant to protect.
    console.warn('Could not save import draft:', error);
  }
};

export const loadImportDraft = async <T>(key: string): Promise<ImportDraft<T> | null> => {
  try {
    const db = await getDB();
    const stored = (await db.get(STORE_MAIN, `${DRAFT_PREFIX}${key}`)) as
      | ImportDraft<T>
      | undefined;
    if (!stored || typeof stored.savedAt !== 'number') return null;
    if (Date.now() - stored.savedAt > DRAFT_MAX_AGE_MS) {
      await clearImportDraft(key);
      return null;
    }
    return stored;
  } catch (error) {
    console.warn('Could not read import draft:', error);
    return null;
  }
};

export const clearImportDraft = async (key: string): Promise<void> => {
  try {
    const db = await getDB();
    await db.delete(STORE_MAIN, `${DRAFT_PREFIX}${key}`);
  } catch (error) {
    console.warn('Could not clear import draft:', error);
  }
};

// --- Async Data Operations (IndexedDB) ---

/**
 * The next revision after `previous`. It is at least the wall clock, so a revision is never
 * one a tab could have seen before, even if the revision key was cleared in between.
 */
const nextRev = (previous: unknown): number => {
  const prior = typeof previous === 'number' ? previous : 0;
  return Math.max(prior + 1, Date.now());
};

/** The fallback when IndexedDB refuses a write: the library goes to LocalStorage, or nowhere. */
const scopedCourseKey = (key: string, scope?: string): string => (scope ? `${key}:${scope}` : key);

/**
 * What this page knows the full record holds: the course objects it was written from or read as,
 * and the revision the library was at when that was last known to be true. A save may write only
 * its changes when the stored revision is still that one.
 */
interface FullRecord {
  rev: number;
  courses: Course[];
  /** The positions of the courses KEY_COURSES_CHANGED holds. Empty when there is nothing in it. */
  changedAt: readonly number[];
}
const fullRecords = new Map<string, FullRecord>();

/** The library as the open transaction sees it, or undefined when none is stored. */
const readLibrary = async (
  store: { get: (key: string) => Promise<any> },
  rev: unknown,
  scope?: string
): Promise<{ full: Course[]; courses: Course[]; changedAt: number[] } | undefined> => {
  const full = (await store.get(scopedCourseKey(KEY_COURSES, scope))) as Course[] | undefined;
  if (!Array.isArray(full)) return undefined;
  const changes = (await store.get(scopedCourseKey(KEY_COURSES_CHANGED, scope))) as
    | CourseChanges
    | undefined;
  const courses = withCourseChanges(full, changes, rev);
  const changedAt = courses === full ? [] : (changes?.changed ?? []).map(({ at }) => at);
  return { full, courses, changedAt };
};

const readLocalCourses = (scope?: string): Course[] | undefined => {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(scopedCourseKey(STORAGE_KEYS.COURSES, scope));
    if (!raw) return undefined;
    const result = CoursesArraySchema.safeParse(JSON.parse(raw));
    return result.success ? (result.data as Course[]) : undefined;
  } catch (error) {
    console.warn('Failed to read the local library fallback:', error);
    return undefined;
  }
};

const saveToLocalStorageFallback = (courses: Course[], scope?: string): StorageStatus => {
  try {
    // Fallback to LocalStorage if IDB fails (e.g. QuotaExceeded or Private Browsing restrictions)
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(
        scopedCourseKey(STORAGE_KEYS.COURSES, scope),
        JSON.stringify(courses)
      );
      return 'LocalStorage';
    }
  } catch (lsError) {
    console.error('Failed to save to LocalStorage:', lsError);
    return 'Error';
  }
  return 'Error';
};

export const saveCoursesToDB = async (
  courses: Course[],
  scope?: string
): Promise<StorageStatus> => {
  try {
    const db = await getDB();
    const tx = db.transaction(STORE_MAIN, 'readwrite');
    const revisionKey = scopedCourseKey(KEY_COURSES_REV, scope);
    const rev = nextRev(await tx.store.get(revisionKey));
    await tx.store.put(courses, scopedCourseKey(KEY_COURSES, scope));
    await tx.store.delete(scopedCourseKey(KEY_COURSES_CHANGED, scope));
    await tx.store.put(rev, revisionKey);
    await tx.done;
    return 'IndexedDB';
  } catch (error) {
    console.error('Failed to save to IDB, falling back to LocalStorage:', error);
    return saveToLocalStorageFallback(courses, scope);
  }
};

/** What `saveCoursesMerged` did, and what it needs its caller to know. */
export interface MergedSave {
  status: StorageStatus;
  /** The revision now stored, when the library went to IndexedDB; null otherwise. */
  rev: number | null;
  /** The library as written (or as passed, when it did not reach IndexedDB). */
  merged: Course[];
  /** Drafts taken from another tab's write, by prompt id. Empty on the fast path. */
  adopted: Map<string, DraftFields>;
}

/**
 * Saves the library without losing a draft another tab has written since this tab last read
 * or wrote it (see utils/draftMerge.ts).
 *
 * One readwrite transaction. When the stored revision is the one `knownRev` names, nothing
 * else has written, so the library is written as it is and the library is not read back. In
 * any other case (another tab wrote, or the revision is unknown) the stored library is read in
 * the same transaction, its drafts merged in, and the result written.
 *
 * "Written" is the courses that changed when that is all that is needed, and the full record
 * otherwise (utils/courseChanges.ts).
 *
 * The transaction is opened straight away, after at most the one microtask that awaiting an
 * already-open database takes, so a caller on the way out (pagehide) can start a write that
 * the page's teardown does not cut short before it starts.
 *
 * Returns the same statuses as `saveCoursesToDB`, and falls back the same way.
 */
export const saveCoursesMerged = async (
  courses: Course[],
  opts: { knownRev: number | null; base: DraftBase; scope?: string }
): Promise<MergedSave> => {
  const revisionKey = scopedCourseKey(KEY_COURSES_REV, opts.scope);
  const coursesKey = scopedCourseKey(KEY_COURSES, opts.scope);
  const changedKey = scopedCourseKey(KEY_COURSES_CHANGED, opts.scope);
  let result = { merged: courses, adopted: new Map<string, DraftFields>() };
  let readCache = false;
  try {
    const db = await getDB();
    const tx = db.transaction(STORE_MAIN, 'readwrite');
    const storedRev = await tx.store.get(revisionKey);
    const fastPath = opts.knownRev !== null && storedRev === opts.knownRev;
    if (!fastPath) {
      const stored = (await readLibrary(tx.store, storedRev, opts.scope))?.courses;
      const cached = stored ?? (opts.scope ? readLocalCourses(opts.scope) : undefined);
      if (cached) result = mergeForeignDrafts(courses, cached, opts.base);
      readCache = true;
    }
    const rev = nextRev(storedRev);
    const known = fullRecords.get(coursesKey);
    const changed =
      fastPath && known?.rev === storedRev
        ? changedCourses(known.courses, result.merged, known.changedAt)
        : null;
    if (changed) {
      const changes: CourseChanges = { rev, changed };
      await tx.store.put(changes, changedKey);
    } else {
      await tx.store.put(result.merged, coursesKey);
      await tx.store.delete(changedKey);
    }
    await tx.store.put(rev, revisionKey);
    await tx.done;
    fullRecords.set(coursesKey, {
      rev,
      courses: changed && known ? known.courses : result.merged,
      changedAt: (changed ?? []).map(({ at }) => at),
    });
    return { status: 'IndexedDB', rev, ...result };
  } catch (error) {
    console.error('Failed to save to IDB, falling back to LocalStorage:', error);
    const cached = opts.scope && !readCache ? readLocalCourses(opts.scope) : undefined;
    if (cached) result = mergeForeignDrafts(courses, cached, opts.base);
    return {
      status: saveToLocalStorageFallback(result.merged, opts.scope),
      rev: null,
      ...result,
    };
  }
};

/**
 * Folds the changed courses back into the full record, once the student has left the tab and a
 * slow write holds nobody up. Until then a tab still running a version of the app from before
 * KEY_COURSES_CHANGED, which reads only the full record, would find the older text there.
 *
 * The library does not change, so neither does its revision. A failure loses nothing: both
 * records stay as they were.
 */
export const foldCourseChanges = async (scope?: string): Promise<void> => {
  const coursesKey = scopedCourseKey(KEY_COURSES, scope);
  const changedKey = scopedCourseKey(KEY_COURSES_CHANGED, scope);
  if (!fullRecords.get(coursesKey)?.changedAt.length) return;
  try {
    const db = await getDB();
    const tx = db.transaction(STORE_MAIN, 'readwrite');
    const rev = await tx.store.get(scopedCourseKey(KEY_COURSES_REV, scope));
    const known = fullRecords.get(coursesKey);
    const changes = (await tx.store.get(changedKey)) as CourseChanges | undefined;
    // Another tab has written since: its write was a full one, and there is nothing to fold.
    if (known?.rev !== rev || changes?.rev !== rev) return;
    const courses = withCourseChanges(known.courses, changes, rev);
    await tx.store.put(courses, coursesKey);
    await tx.store.delete(changedKey);
    await tx.done;
    fullRecords.set(coursesKey, { rev: known.rev, courses, changedAt: [] });
  } catch (error) {
    console.warn('Could not fold the changed courses into the library:', error);
  }
};

/**
 * Makes the next save write the full record. For a caller about to change the courses it loaded
 * by some other route than the library's immer state, whose references say what has changed.
 */
export const forgetFullRecord = (scope?: string): void => {
  fullRecords.delete(scopedCourseKey(KEY_COURSES, scope));
};

/** The stored revision, or null when there is none (or IndexedDB cannot be read). */
export const readCoursesRev = async (scope?: string): Promise<number | null> => {
  try {
    const db = await getDB();
    const rev = await db.get(STORE_MAIN, scopedCourseKey(KEY_COURSES_REV, scope));
    return typeof rev === 'number' ? rev : null;
  } catch (error) {
    console.warn('Could not read the library revision:', error);
    return null;
  }
};

/**
 * The stored revision and library, read in one transaction so they belong together. Null when
 * IndexedDB cannot be read. Does not migrate from LocalStorage (see `loadCoursesFromDB`).
 */
export const readStoredCourses = async (
  scope?: string
): Promise<{
  rev: number | null;
  courses: Course[] | null;
} | null> => {
  try {
    const db = await getDB();
    const tx = db.transaction(STORE_MAIN, 'readonly');
    const rev = await tx.store.get(scopedCourseKey(KEY_COURSES_REV, scope));
    const library = await readLibrary(tx.store, rev, scope);
    await tx.done;
    return {
      rev: typeof rev === 'number' ? rev : null,
      courses: library?.courses ?? null,
    };
  } catch (error) {
    console.warn('Could not read the stored library:', error);
    return null;
  }
};

export const loadCoursesFromDB = async (
  scope?: string
): Promise<{
  data: Course[];
  source: StorageStatus;
} | null> => {
  try {
    const db = await getDB();
    const tx = db.transaction(STORE_MAIN, 'readonly');
    const rev = await tx.store.get(scopedCourseKey(KEY_COURSES_REV, scope));
    const library = await readLibrary(tx.store, rev, scope);
    await tx.done;

    if (library) {
      if (typeof rev === 'number') {
        fullRecords.set(scopedCourseKey(KEY_COURSES, scope), {
          rev,
          courses: library.full,
          changedAt: library.changedAt,
        });
      }
      return { data: library.courses, source: 'IndexedDB' };
    }

    const fallback = readLocalCourses(scope);
    if (fallback) {
      const status = await saveCoursesToDB(fallback, scope);
      return { data: fallback, source: status === 'IndexedDB' ? status : 'LocalStorage' };
    }
    return null;
  } catch (error) {
    console.error('Failed to load courses from IDB:', error);
    const fallback = readLocalCourses(scope);
    return fallback ? { data: fallback, source: 'LocalStorage' } : null;
  }
};

const backupPrefix = (scope?: string): string => (scope ? `scope:${scope}:` : '');

const backupKeys = async (db: IDBPDatabase<AppDB>, scope?: string): Promise<string[]> => {
  const keys = (await db.getAllKeys(STORE_BACKUPS)).map(String);
  return scope
    ? keys.filter((key) => key.startsWith(backupPrefix(scope)))
    : keys.filter((key) => !key.startsWith('scope:'));
};

/**
 * What this device last saw on the account for each question (utils/draftSync.ts), kept per
 * account like the library. Stored as a plain record; the caller validates it on the way out.
 */
const KEY_DRAFT_SYNC_BASE = 'draft_sync_base';

export const readDraftSyncBase = async (scope: string): Promise<unknown> => {
  try {
    const db = await getDB();
    return await db.get(STORE_MAIN, scopedCourseKey(KEY_DRAFT_SYNC_BASE, scope));
  } catch (error) {
    console.warn('Could not read the draft sync base:', error);
    return undefined;
  }
};

/** Returns false when the record could not be written, so a caller can retry rather than assume. */
export const writeDraftSyncBase = async (scope: string, record: unknown): Promise<boolean> => {
  try {
    const db = await getDB();
    await db.put(STORE_MAIN, record, scopedCourseKey(KEY_DRAFT_SYNC_BASE, scope));
    return true;
  } catch (error) {
    console.warn('Could not write the draft sync base:', error);
    return false;
  }
};

/** Removes the device's hosted catalogue cache and backups for an erased account. */
export const discardCourseCache = async (scope: string): Promise<void> => {
  forgetFullRecord(scope);
  try {
    const db = await getDB();
    const keys = await backupKeys(db, scope);
    await Promise.all([
      db.delete(STORE_MAIN, scopedCourseKey(KEY_COURSES, scope)),
      db.delete(STORE_MAIN, scopedCourseKey(KEY_COURSES_CHANGED, scope)),
      db.delete(STORE_MAIN, scopedCourseKey(KEY_COURSES_REV, scope)),
      db.delete(STORE_MAIN, scopedCourseKey(KEY_BACKUP_STAMP, scope)),
      db.delete(STORE_MAIN, scopedCourseKey(KEY_DRAFT_SYNC_BASE, scope)),
      ...keys.map((key) => db.delete(STORE_BACKUPS, key)),
    ]);
  } finally {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(scopedCourseKey(STORAGE_KEYS.COURSES, scope));
    }
  }
};

/** Writes today's rolling backup, or returns false when the device cannot save it. */
export const createBackup = async (courses: Course[], scope?: string): Promise<boolean> => {
  if (courses.length === 0) return true;
  try {
    const timestamp = Date.now();
    const dateStr = new Date().toISOString().split('T')[0];
    const key = `${backupPrefix(scope)}backup-${dateStr}`;
    const stampKey = scopedCourseKey(KEY_BACKUP_STAMP, scope);

    const db = await getDB();

    // Smart Backup Strategy:
    // We want to keep a snapshot for each day.
    // However, if the user works all day, we don't want to rely on a stale backup from 9 AM.
    // Strategy: Update the daily backup if the existing one is older than 1 hour.
    // The check reads the stamp the last write left, not the backup: the backup holds the whole
    // library, and reading it on every save and launch cost a full deserialise each time.
    const stamp = (await db.get(STORE_MAIN, stampKey)) as BackupStamp | undefined;
    if (stamp?.key === key) {
      if (timestamp - stamp.at < BACKUP_INTERVAL_MS) {
        // Existing backup is fresh enough (less than 1 hour old)
        return true;
      }
    } else {
      // No stamp for today's backup, so the record is the only word on when it was written.
      const existing = await db.get(STORE_BACKUPS, key);
      if (existing && timestamp - existing.timestamp < BACKUP_INTERVAL_MS) return true;
    }

    await db.put(
      STORE_BACKUPS,
      {
        timestamp,
        dateStr,
        data: courses,
      },
      key
    );
    const written: BackupStamp = { key, at: timestamp };
    await db.put(STORE_MAIN, written, stampKey);

    console.log(`Backup updated for: ${dateStr}`);
    await cleanupOldBackups(scope);
    return true;
  } catch (error) {
    console.error('Backup failed:', error);
    return false;
  }
};

/**
 * Save an explicitly user-provided snapshot (e.g. a file the admin uploaded).
 * Unlike createBackup(), this always writes under a unique key — it must never
 * be silently dropped by the once-an-hour daily-rollup throttle, and must
 * never overwrite today's automatic snapshot.
 */
export const saveImportedBackup = async (courses: Course[], scope?: string): Promise<void> => {
  if (courses.length === 0) throw new Error('Backup file contains no courses.');
  const db = await getDB();
  const timestamp = Date.now();
  const dateStr = new Date().toISOString().split('T')[0];
  const key = `${backupPrefix(scope)}import-${timestamp}`;
  await db.put(
    STORE_BACKUPS,
    {
      timestamp,
      dateStr,
      data: courses,
    },
    key
  );
  await cleanupOldBackups(scope);
};

export const getBackupsList = async (scope?: string) => {
  try {
    const db = await getDB();
    const keys = await backupKeys(db, scope);
    const backups = await Promise.all(
      keys.map(async (k) => {
        const item = await db.get(STORE_BACKUPS, k);
        if (!item) return null;
        return {
          key: k.toString(),
          date: item.dateStr,
          timestamp: item.timestamp ?? 0,
          // Imported snapshots share a dateStr with that day's automatic
          // backup — the flag lets the UI tell the two apart.
          isImported: k.startsWith(`${backupPrefix(scope)}import-`),
          size: JSON.stringify(item.data).length,
          courseCount: item.data.length,
        };
      })
    );
    // Newest first; unlike dateStr, the timestamp also orders entries that
    // share a date (e.g. the daily backup plus a same-day import).
    return backups.filter(Boolean).sort((a, b) => b!.timestamp - a!.timestamp);
  } catch (error) {
    console.error('Failed to list backups:', error);
    return [];
  }
};

export const restoreBackup = async (key: string): Promise<Course[] | null> => {
  try {
    const db = await getDB();
    const backup = await db.get(STORE_BACKUPS, key);
    return backup ? backup.data : null;
  } catch (error) {
    console.error('Failed to restore backup:', error);
    return null;
  }
};

export const deleteBackup = async (key: string, scope?: string) => {
  try {
    const db = await getDB();
    await db.delete(STORE_BACKUPS, key);
    await forgetStampFor(db, [key], scope);
  } catch (error) {
    console.error('Failed to delete backup:', error);
  }
};

/**
 * Drops the stamp when the backup it describes has been deleted, so the next backup check
 * finds no fresh stamp and writes one.
 */
const forgetStampFor = async (
  db: IDBPDatabase<AppDB>,
  deletedKeys: string[],
  scope?: string
): Promise<void> => {
  const stampKey = scopedCourseKey(KEY_BACKUP_STAMP, scope);
  const stamp = (await db.get(STORE_MAIN, stampKey)) as BackupStamp | undefined;
  if (stamp && deletedKeys.includes(stamp.key)) await db.delete(STORE_MAIN, stampKey);
};

const cleanupOldBackups = async (scope?: string) => {
  try {
    const db = await getDB();
    const keys = await backupKeys(db, scope);
    if (keys.length <= 7) return;

    // Get timestamps to sort correctly
    const items = await Promise.all(
      keys.map(async (k) => {
        const val = await db.get(STORE_BACKUPS, k);
        return { key: k, timestamp: val?.timestamp || 0 };
      })
    );

    // Sort newest first
    items.sort((a, b) => b.timestamp - a.timestamp);

    // Delete everything after the 7th item
    const toDelete = items.slice(7);
    for (const item of toDelete) {
      await db.delete(STORE_BACKUPS, item.key);
    }
    await forgetStampFor(
      db,
      toDelete.map((item) => item.key),
      scope
    );
  } catch (error) {
    console.error('Backup cleanup error:', error);
  }
};

// --- Library Operations ---

export const saveToLibrary = async (item: LibraryItem): Promise<void> => {
  try {
    const db = await getDB();
    await db.put(STORE_LIBRARY, item);
    console.log(`Saved ${item.type} "${item.title}" to library.`);
  } catch (error) {
    console.error('Failed to save to library:', error);
    throw error;
  }
};

export const fetchLibrary = async (): Promise<LibraryItem[]> => {
  try {
    const db = await getDB();
    return await db.getAll(STORE_LIBRARY);
  } catch (error) {
    console.error('Failed to fetch library:', error);
    return [];
  }
};

export const deleteFromLibrary = async (id: string): Promise<void> => {
  try {
    const db = await getDB();
    await db.delete(STORE_LIBRARY, id);
  } catch (error) {
    console.error('Failed to delete from library:', error);
    throw error;
  }
};

// --- Synchronous Helpers (LocalStorage) ---
// Used for lightweight config (Auth, State Path, Version) that doesn't need IDB scale

export const safeGetItem = <T>(
  key: string,
  defaultValue: T,
  validator?: (data: T) => boolean
): T => {
  if (typeof window === 'undefined') return defaultValue;
  try {
    const stored = window.localStorage.getItem(key);
    if (!stored) return defaultValue;

    const parsed = JSON.parse(stored);

    // Validate data structure if validator provided
    if (validator && !validator(parsed)) {
      console.warn(`Data validation failed for ${key}, using defaults`);
      return defaultValue;
    }

    return parsed;
  } catch (error) {
    console.error(`Error reading ${key} from localStorage:`, error);
    return defaultValue;
  }
};

/**
 * Returns `true` when the value was persisted, `false` when the write was
 * refused (quota exceeded, private-browsing, storage disabled) or skipped
 * (no `window`). Callers that care whether a setting actually stuck — a user
 * profile, a preference — can react instead of assuming success.
 */
export const safeSetItem = (key: string, value: unknown): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error(`Error writing to localStorage:`, error);
    return false;
  }
};

// Data validation for courses (Zod wrapper)
export const validateCourses = (data: any): data is Course[] => {
  const result = CoursesArraySchema.safeParse(data);
  if (!result.success) {
    console.warn('Course validation failed:', result.error);
  }
  return result.success;
};

// Data validation for state path
export const validateStatePath = (data: any): boolean => {
  return (
    data &&
    typeof data === 'object' &&
    (typeof data.courseId === 'string' || data.courseId === undefined)
  );
};

/**
 * Is the stored data older than the version a migration lands in?
 *
 * Every guard below used to be a plain string comparison, which is only
 * correct while no part of the version has two digits: `'2.10.0' < '2.2.0'` is
 * TRUE lexicographically, because '1' sorts before '2'. At DATA_VERSION 2.10.0
 * — one minor bump away, on a project whose house rule is to bump this with
 * every schema change — a returning user would have had every migration from
 * 2.2.0 onward re-applied to data that had already been through them. Most are
 * idempotent; the 2.2.2 sample-answer deduplication is not, and would silently
 * delete exemplars a teacher had added since.
 *
 * Missing or malformed versions count as "older than everything", which is
 * what a pre-versioning install should get.
 */
export const isOlderThan = (fromVersion: string, target: string): boolean => {
  const parse = (version: string) =>
    String(version ?? '')
      .split('.')
      .map((part) => {
        const n = Number.parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });

  const from = parse(fromVersion);
  const to = parse(target);

  for (let i = 0; i < Math.max(from.length, to.length); i++) {
    const a = from[i] ?? 0;
    const b = to[i] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
};

// Migration system to handle version changes
/**
 * Every marking guide in the courses the user owns, in canonical row shape. A
 * stamped copy of a shipped course that is still unedited is skipped: the
 * shipped-course sync replaces it with the current version, and changing its
 * content here would make it look edited and keep it forever.
 */
export const normaliseCourseGuides = (courses: Course[]): Course[] =>
  courses.map((course) =>
    isUnedited(course)
      ? course
      : {
          ...course,
          topics: course.topics.map((topic) => ({
            ...topic,
            subTopics: topic.subTopics.map((st) => ({
              ...st,
              dotPoints: st.dotPoints.map((dp) => ({
                ...dp,
                prompts: (dp.prompts || []).map((p) =>
                  p.markingCriteria
                    ? { ...p, markingCriteria: normaliseGuideRows(p.markingCriteria) }
                    : p
                ),
              })),
            })),
          })),
        }
  );

export const runMigrations = (courses: Course[], fromVersion: string): Course[] => {
  let migrated = [...courses];

  console.log(`Migrating data from version ${fromVersion} to ${DATA_VERSION}`);

  // 2.11.0 retired the seeded courses listed above. Removing them is idempotent,
  // so a browser that never saw them is unaffected.
  if (isOlderThan(fromVersion, '2.11.0')) {
    migrated = migrated.filter((course) => !RETIRED_SEED_COURSE_IDS.includes(course.id));
  }

  // 2.6.0 added `year` to Topic and CourseOutcome and needs NO case here. The
  // field is optional and its ABSENCE means Year 12, which is what every topic
  // written before it existed is — writing 'year12' into all of them would say
  // the same thing twice and give the filter two spellings to agree about.

  if (isOlderThan(fromVersion, '2.0.0')) {
    migrated = migrated.map((course) => ({
      ...course,
      topics: course.topics.map((topic) => ({
        ...topic,
        subTopics: topic.subTopics.map((st) => ({
          ...st,
          dotPoints: st.dotPoints.map((dp) => ({
            ...dp,
            prompts: dp.prompts || [],
          })),
        })),
      })),
    }));
  }

  if (isOlderThan(fromVersion, '2.0.1')) {
    migrated = migrated.map((course) => ({
      ...course,
      topics: course.topics.map((topic) => ({
        ...topic,
        subTopics: topic.subTopics.map((st) => ({
          ...st,
          dotPoints: st.dotPoints.map((dp) => ({
            ...dp,
            prompts: (dp.prompts || []).map((p) => ({
              ...p,
              sampleAnswers: (p.sampleAnswers || []).map((sa) => ({
                ...sa,
                id: sa.id || generateId('sa'),
              })),
            })),
          })),
        })),
      })),
    }));
  }

  if (isOlderThan(fromVersion, '2.0.2')) {
    migrated = migrateAnalyseVerb(migrated);
  }

  if (isOlderThan(fromVersion, '2.0.3')) {
    migrated = migrated.map((course) => ({
      ...course,
      topics: course.topics.map((topic) => ({
        ...topic,
        subTopics: topic.subTopics.map((st) => ({
          ...st,
          dotPoints: st.dotPoints.map((dp) => ({
            ...dp,
            prompts: (dp.prompts || []).map((p) => ({
              ...p,
              markingCriteria: formatMarkingCriteria(p.markingCriteria),
            })),
          })),
        })),
      })),
    }));
  }

  if (isOlderThan(fromVersion, '2.1.0')) {
    console.log('Applying v2.1.0 migration: Initialising Past HSC metadata...');
    migrated = migrated.map((course) => ({
      ...course,
      topics: course.topics.map((topic) => ({
        ...topic,
        subTopics: topic.subTopics.map((st) => ({
          ...st,
          dotPoints: st.dotPoints.map((dp) => ({
            ...dp,
            prompts: dp.prompts.map((p) => ({
              ...p,
              isPastHSC: p.isPastHSC ?? false,
              hscYear: p.hscYear || undefined,
              hscQuestionNumber: p.hscQuestionNumber || undefined,
            })),
          })),
        })),
      })),
    }));
  }

  if (isOlderThan(fromVersion, '2.2.0')) {
    console.log('Applying v2.2.0 migration: Recalculating bands for Tier consistency...');
    migrated = recalculateSampleAnswerBands(migrated);
  }

  if (isOlderThan(fromVersion, '2.2.1')) {
    console.log('Applying v2.2.1 migration: Validating and repairing prompt verbs...');
    migrated = validateAndFixCourses(migrated);
  }

  // NEW: Version 2.2.2 Migration
  // Automatically deduplicate sample answers within all prompts, preferring the lower mark version.
  if (isOlderThan(fromVersion, '2.2.2')) {
    console.log(
      'Applying v2.2.2 migration: Automatically removing duplicate sample answers (keeping lower mark)...'
    );
    migrated = migrated.map((course) => ({
      ...course,
      topics: course.topics.map((topic) => ({
        ...topic,
        subTopics: topic.subTopics.map((subTopic) => ({
          ...subTopic,
          dotPoints: subTopic.dotPoints.map((dotPoint) => ({
            ...dotPoint,
            prompts: dotPoint.prompts.map((prompt) => ({
              ...prompt,
              sampleAnswers: deduplicateSampleAnswers(prompt.sampleAnswers || []),
            })),
          })),
        })),
      })),
    }));
  }

  // Version 2.3.0 Migration
  // Canonicalise prompt verbs and mark values. Imported JSON could previously
  // store an unrecognised verb (left undefined) or totalMarks of 0; the UI
  // surfaces fall back differently for these, so the same question rendered
  // with different tier colours in the navigator vs the writing area.
  if (isOlderThan(fromVersion, '2.3.0')) {
    console.log('Applying v2.3.0 migration: Canonicalising prompt verbs and mark values...');
    migrated = repairPromptIntegrity(migrated);
  }

  if (isOlderThan(fromVersion, '2.4.0')) {
    console.log('Applying v2.4.0 migration: NESA-aligned band recalculation...');
    migrated = recalculateSampleAnswerBands(migrated);
  }

  // Version 2.9.0 Migration
  // An outcome link is a code, not the statement the code stands for. Courses
  // imported before the schema normalised this stored the whole statement, and
  // because the outcomes panel resolves links by exact equality on the code AND
  // is gated on the resolved list being non-empty, those questions showed no
  // "What's Assessed" section at all — silently. See normaliseOutcomeCode.
  if (isOlderThan(fromVersion, '2.9.0')) {
    console.log('Applying v2.9.0 migration: normalising outcome links to codes...');
    migrated = normaliseCourseOutcomeLinks(migrated);
  }

  // Version 2.14.0 Migration
  // Stored marking guides are put in HSC marking-guideline shape: descending,
  // one row per line, a capital letter opening each criterion. Wording is never
  // changed. See normaliseGuideRows.
  if (isOlderThan(fromVersion, '2.14.0')) {
    console.log('Applying v2.14.0 migration: HSC-style marking guides...');
    migrated = normaliseCourseGuides(migrated);
  }

  if (isOlderThan(fromVersion, '2.20.0')) {
    console.log('Applying v2.20.0 migration: Band 6 ceiling for extended responses...');
    migrated = recalculateSampleAnswerBands(migrated);
  }

  if (isOlderThan(fromVersion, '2.21.0')) {
    console.log('Applying v2.21.0 migration: bands from the verb tier and the guide rows...');
    migrated = recalculateSampleAnswerBands(migrated);
  }

  return migrated;
};

// Export data as JSON file
export const exportDataAsJSON = (courses: Course[]): string => {
  return JSON.stringify(courses, null, 2);
};

// Import data from JSON string
export const importDataFromJSON = (jsonString: string): Course[] => {
  try {
    const parsed = JSON.parse(jsonString);
    const result = CoursesArraySchema.safeParse(parsed);
    if (result.success) {
      return result.data as Course[];
    }
    console.error('Validation errors:', result.error);
    throw new Error('Invalid data structure');
  } catch (error) {
    console.error('Import failed:', error);
    throw new Error('Failed to import data: Invalid JSON or data structure');
  }
};

// Emergency data recovery from IDB backups
export const recoverData = async (): Promise<Course[] | null> => {
  try {
    const db = await getDB();
    const keys = await db.getAllKeys(STORE_BACKUPS);
    if (keys.length === 0) return null;

    // Get newest
    const items = await Promise.all(
      keys.map(async (k) => {
        const val = await db.get(STORE_BACKUPS, k);
        return { key: k, timestamp: val?.timestamp || 0, data: val?.data };
      })
    );

    items.sort((a, b) => b.timestamp - a.timestamp);

    if (items.length > 0 && items[0].data) {
      console.log(`Data recovered from backup: ${items[0].key}`);
      return items[0].data;
    }
  } catch (e) {
    console.error('Recovery failed:', e);
  }
  return null;
};
