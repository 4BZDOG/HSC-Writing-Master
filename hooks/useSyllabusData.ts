import { useImmer, type Updater } from 'use-immer';
import type { ShowToast } from './useToast';
import { useCallback, useEffect, useState, useRef } from 'react';
import { Draft, original, produce } from 'immer';
import {
  Course,
  StatePath,
  Topic,
  SubTopic,
  DotPoint,
  Prompt,
  CourseOutcome,
  SampleAnswer,
  LibraryItem,
  SyllabusYear,
  UserRole,
} from '../types';
import { findAndUpdateItem, deleteSyllabusItem } from '../utils/stateUtils';
import { DEFAULT_SYLLABUS_YEAR } from '../utils/syllabusYear';
import {
  DATA_VERSION,
  STORAGE_KEYS,
  safeGetItem,
  safeSetItem,
  runMigrations,
  isOlderThan,
  createBackup,
  loadCoursesFromDB,
  saveCoursesMerged,
  foldCourseChanges,
  forgetFullRecord,
  readCoursesRev,
  readStoredCourses,
  StorageStatus,
  saveToLibrary,
  fetchLibrary,
  deleteFromLibrary,
} from '../utils/storageUtils';
import { AICache } from '../services/aiCache';
import { fetchRemoteCourses, isCurriculumRemote } from '../services/curriculumService';
import {
  fetchCurriculumRevision,
  savedCopyKey,
  withDeferredSamples,
} from '../services/curriculumRevision';
import {
  saveTopicContribution,
  saveSubTopicContribution,
  saveDotPointContribution,
  updateCourseStatus as updateRemoteCourseStatus,
  shareQuestionAutomatically,
  shareSampleAnswerAutomatically,
} from '../services/contributionService';
import { canContributeToLibrary, sharesSampleAutomatically } from '../utils/permissions';
import { generateId } from '../utils/idUtils';
import { detectSubjectArea } from '../utils/subjectAreas';
import {
  applyPendingDraft,
  clearPendingDraft,
  decidePendingDraft,
  holdsPendingText,
  readPendingDraft,
  writePendingDraft,
} from '../utils/pendingDraft';
import {
  applyAdopted,
  collectDrafts,
  mergeForeignDrafts,
  type DraftBase,
  type DraftFields,
} from '../utils/draftMerge';
import { isSameCourseName } from '../utils/courseNames';
import {
  mergeCourseContents,
  mergeOrAddTopic,
  analyzeAndSanitizeImportData,
  migrateAnalyseVerb,
  regenerateTopicIds,
  recalculateSampleAnswerBands,
} from '../utils/dataManagerUtils';
import {
  carryPersonalFields,
  hashCourse,
  isUnedited,
  stampShipped,
  keepSubject,
} from '../utils/shippedCourseStamp';
import { hideDuplicateCourses } from '../utils/courseDedupe';
import {
  addShippedToLibrary,
  fetchShippedCatalogue,
  parseManifestEntries,
  type ShippedCourseOffer,
} from '../utils/shippedCatalogue';

type DiscoveredDocType = 'course' | 'topic';

/** User-facing labels for syllabus item types, used in rename/delete toasts. */
const ITEM_TYPE_LABELS: Record<string, string> = {
  course: 'Course',
  topic: 'Topic',
  subTopic: 'Sub-topic',
  dotPoint: 'Dot point',
  prompt: 'Question',
};

/**
 * The slice of this hook's handlers that the Workspace component tree
 * consumes. Typed (rather than `any`) so App's handler bag is structurally
 * checked at the JSX callsite — a missing member is a compile error instead of
 * a runtime crash when the button is clicked.
 */
export interface WorkspaceSyllabusHandlers {
  updateCourses: Updater<Course[]>;
  /**
   * Writes the library now rather than a second after the last change, with `recipe` applied
   * first. The write has started when this returns, so it can run on the way out of the page.
   */
  persistNow: (recipe?: (draft: Course[]) => void) => void;
  /**
   * Stashes a draft synchronously, for the moment the page is going away (see utils/pendingDraft.ts).
   */
  stashPendingDraft: (draft: { promptId: string; text: string; elapsed?: number }) => void;
  handleSampleAnswerGenerated: (path: StatePath, answer: SampleAnswer) => void;
  handleUpdateSampleAnswer: (path: StatePath, answer: SampleAnswer) => void;
  handleDeleteSampleAnswer: (path: StatePath, id: string) => void;
  /** Sends the question at a path to the library after its edits settle. A no-op unless the user made it here. */
  scheduleQuestionShare: (path: StatePath) => void;
}

export interface DiscoveredDoc {
  id: string;
  name: string;
  source: string;
  subject?: string;
  type: DiscoveredDocType;
  data: Course | Topic;
  selected: boolean;
  targetCourseId?: string;
  targetCourseName?: string;
}

const normalizeText = (value?: string) => (value || '').trim().toLowerCase();

/** The shipped course ids this browser has been offered, or undefined if it never recorded any. */
const readOfferedShipped = (): ReadonlySet<string> | undefined => {
  const ids = safeGetItem<string[] | null>(STORAGE_KEYS.OFFERED_SHIPPED, null, (v) =>
    Array.isArray(v)
  );
  return ids ? new Set(ids) : undefined;
};

/**
 * Shipped courses offered again to browsers that saw them before a given data
 * version. A course left unticked in the first-run picker is recorded as offered
 * and never added later, and a returning library has no picker to add it from,
 * so a course that was wrongly unticked by default stayed out of reach. Listing
 * it here re-offers it once: browsers older than `since` drop it from their
 * offered record, and the sync adds it.
 */
const REOFFERED_SHIPPED: ReadonlyArray<{ since: string; ids: readonly string[] }> = [
  // Health and Movement Science shipped unticked although complete (138 questions).
  { since: '2.56.0', ids: ['course-hsc-health-and-movement-science'] },
];

/** The offered record with any course re-offered since `savedVersion` taken out. */
export const withReofferedShipped = (
  offered: ReadonlySet<string> | undefined,
  savedVersion: string
): ReadonlySet<string> | undefined => {
  if (!offered) return offered;
  const next = new Set(offered);
  for (const { since, ids } of REOFFERED_SHIPPED)
    if (isOlderThan(savedVersion, since)) ids.forEach((id) => next.delete(id));
  return next;
};

/** Adds to the offered record; never removes, so a course offered once stays declined. */
const recordOfferedShipped = (ids: string[]): void => {
  const known = readOfferedShipped() ?? new Set<string>();
  safeSetItem(STORAGE_KEYS.OFFERED_SHIPPED, [...new Set([...known, ...ids])]);
};

/**
 * The shipped courses by id, read and sanitised as the first-run picker reads them.
 * Throws when the manifest or any course file cannot be read.
 */
const fetchShippedCourses = async (): Promise<Map<string, Course>> =>
  new Map((await fetchShippedCatalogue({ strict: true })).map((offer) => [offer.id, offer.course]));

/**
 * The copy a refresh keeps of the course it replaces: hidden from the navigator
 * (see isSupersededCourse) but still in the library, so nothing is lost. `taken`
 * holds the ids in use and gains the new one; a second refresh of the same course
 * gets its own id rather than overwriting the first backup.
 */
const backupOf = (course: Course, taken: Set<string>): Course => {
  let id = `${course.id}-before-refresh`;
  for (let n = 2; taken.has(id); n++) id = `${course.id}-before-refresh-${n}`;
  taken.add(id);
  return { ...course, id, name: `${course.name} (before refresh)`, supersededBy: course.id };
};

/** How many questions `next` has that `copy` does not, matched by id. */
const countNewQuestions = (copy: Course, next: Course): number => {
  const ids = (course: Course): Set<string> =>
    new Set(
      (course.topics ?? []).flatMap((t) =>
        (t.subTopics ?? []).flatMap((st) =>
          (st.dotPoints ?? []).flatMap((dp) => (dp.prompts ?? []).map((p) => p.id))
        )
      )
    );
  const had = ids(copy);
  let added = 0;
  for (const id of ids(next)) if (!had.has(id)) added++;
  return added;
};

/** An edited copy the sync kept although a newer shipped version exists. */
export interface HeldBackCourse {
  id: string;
  name: string;
  /** Questions the shipped version has that the copy lacks. */
  newQuestions: number;
}

/**
 * Brings a saved library up to the shipped courses. A shipped course the library
 * lacks is added. A saved copy the user has not edited is replaced by the newer
 * shipped version, keeping the student's own drafts (writing in a course is not
 * editing it). An edited copy is kept, and listed in `heldBack` when a newer
 * version exists, so the user can be offered it: kept silently, a copy edited
 * before a course gained its past HSC papers never showed them. A copy saved
 * before fingerprints existed cannot be checked for edits, so if its content
 * differs from the shipped version, it is kept as a backup course named
 * "(before refresh)" and the shipped version replaces it. `complete` is false when
 * any shipped file could not be read, so the caller knows to try again.
 */
export const syncShippedCourses = async (
  saved: Course[],
  /**
   * The shipped course ids this browser was offered before. A shipped course the
   * library lacks is added only when it is NOT among them: one the user unticked
   * in the first-run picker, or deleted later, was offered already, and adding it
   * back at every version bump undid their choice. Undefined for a browser that
   * predates the record, which gets every missing course once, as it always did.
   */
  offered?: ReadonlySet<string>
): Promise<{
  courses: Course[];
  complete: boolean;
  shippedIds: string[];
  heldBack: HeldBackCourse[];
  /** Every shipped course fetched, so an offer's update applies them without downloading again. */
  shipped: Map<string, Course>;
}> => {
  try {
    const shipped = await fetchShippedCourses();
    // The loop below takes courses out of `pending`; `shipped` keeps them all for the offer.
    const pending = new Map(shipped);
    const shippedIds = [...pending.keys()];
    const taken = new Set(saved.map((c) => c.id));
    const courses: Course[] = [];
    const backups: Course[] = [];
    const heldBack: HeldBackCourse[] = [];
    for (const course of saved) {
      const next = pending.get(course.id);
      if (!next) {
        courses.push(course);
        continue;
      }
      pending.delete(course.id);
      const stamped = stampShipped(next);
      // A refresh replaces the course but not the student's own words: their drafts and
      // the time they have spent are carried onto the same questions in the newer copy.
      const { course: carriedWork, orphaned } = carryPersonalFields(course, stamped);
      const carried = keepSubject(course, carriedWork);
      if (course.shippedHash === undefined) {
        // Predates fingerprints. Identical content needs no backup.
        if (hashCourse(course) !== stamped.shippedHash) backups.push(backupOf(course, taken));
        courses.push(carried);
      } else if (!isUnedited(course)) {
        courses.push(course);
        if (course.shippedHash !== stamped.shippedHash) {
          heldBack.push({
            id: course.id,
            name: course.name,
            newQuestions: countNewQuestions(course, next),
          });
        }
      } else if (course.shippedHash === stamped.shippedHash) {
        courses.push(course);
      } else {
        courses.push(carried);
        // A draft on a question the newer course no longer has has nowhere to go, so the
        // old copy is kept beside the new one, as for a copy that predates fingerprints.
        if (orphaned) backups.push(backupOf(course, taken));
      }
    }
    for (const next of pending.values()) {
      if (!offered?.has(next.id)) courses.push(stampShipped(next));
    }
    return { courses: [...courses, ...backups], complete: true, shippedIds, heldBack, shipped };
  } catch (err) {
    console.warn('[Curriculum] Could not sync shipped courses; will retry on next load.', err);
    return { courses: saved, complete: false, shippedIds: [], heldBack: [], shipped: new Map() };
  }
};

/**
 * Replaces the listed courses with their shipped versions, as the user asked when
 * offered a held-back update. Each replaced copy is kept as a "(before refresh)"
 * backup, and the student's drafts are carried onto the new copy. A listed course
 * with no shipped version is left alone.
 */
export const replaceWithShipped = (
  current: Course[],
  shipped: ReadonlyMap<string, Course>,
  ids: readonly string[]
): Course[] => {
  const taken = new Set(current.map((c) => c.id));
  const courses: Course[] = [];
  const backups: Course[] = [];
  for (const course of current) {
    const next = ids.includes(course.id) ? shipped.get(course.id) : undefined;
    if (!next) {
      courses.push(course);
      continue;
    }
    courses.push(keepSubject(course, carryPersonalFields(course, stampShipped(next)).course));
    backups.push(backupOf(course, taken));
  }
  return [...courses, ...backups];
};

const listNames = (names: string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The offer raised for held-back courses, and the label of its action. */
export const heldBackOffer = (held: HeldBackCourse[]): { message: string; label: string } => {
  const one = held.length === 1;
  const added = held.reduce((n, h) => n + h.newQuestions, 0);
  const names = listNames(held.map((h) => h.name));
  const extra =
    added > 0
      ? `, with ${added} question${added === 1 ? '' : 's'} your ${one ? 'copy does' : 'copies do'} not have`
      : '';
  return one
    ? {
        message: `A newer version of ${names} is available${extra}. Your copy has changes, so it was kept. Updating keeps your copy as a backup.`,
        label: 'Update it',
      }
    : {
        message: `Newer versions of ${names} are available${extra}. Your copies have changes, so they were kept. Updating keeps your copies as backups.`,
        label: 'Update them',
      };
};

const resolveTopicTargetCourse = (
  doc: DiscoveredDoc,
  availableCourses: Course[]
): Course | undefined => {
  if (doc.targetCourseId) {
    return availableCourses.find((course) => course.id === doc.targetCourseId);
  }

  if (doc.targetCourseName) {
    // A copy saved before the "HSC " prefix was dropped still names its course "HSC Biology".
    return availableCourses.find((course) => isSameCourseName(course.name, doc.targetCourseName));
  }

  const subjectMatches = doc.subject
    ? availableCourses.filter(
        (course) =>
          normalizeText(course.subject || detectSubjectArea(course.name)) ===
          normalizeText(doc.subject)
      )
    : [];

  if (subjectMatches.length === 1) {
    return subjectMatches[0];
  }

  return undefined;
};

/**
 * A topic is only ticked to begin with if the course it belongs to will be
 * there to receive it.
 *
 * The manifest pre-ticks the Heredity topic for "Biology", but the built-in
 * sample course a new workspace starts with is "Biology (Advanced)" — so
 * every new account's first action ended in "Imported 2 items. One topic was
 * left out because the course it belongs to is not in your workspace", about a
 * topic they never chose. Mutates and returns `docs`.
 */
export const untickUnplaceableTopics = (docs: DiscoveredDoc[]): DiscoveredDoc[] => {
  const coursesTicked = docs
    .filter((doc) => doc.type === 'course' && doc.selected)
    .map((doc) => doc.data as Course);
  docs.forEach((doc) => {
    if (doc.type === 'topic' && doc.selected) {
      doc.selected = !!resolveTopicTargetCourse(doc, coursesTicked);
    }
  });
  return docs;
};

/**
 * The `year` field a newly created topic should carry.
 *
 * Year 12 is written as ABSENCE, not as `'year12'`: every topic authored before
 * the two years existed has no year and is read as Year 12, and having two
 * spellings of the same fact is how a filter comes to disagree with itself.
 */
const yearTag = (year?: SyllabusYear): { year?: SyllabusYear } =>
  year && year !== DEFAULT_SYLLABUS_YEAR ? { year } : {};

/**
 * Drafts another tab wrote to this library, announced once they have been applied here. The
 * question open in the workspace may be one of them, and the workspace shows its text.
 */
export interface ForeignDraftEvent {
  /** Rises with every announcement, so an effect keyed on it runs once for each. */
  seq: number;
  changes: Array<{ promptId: string; previous: string | undefined; userDraft: string }>;
}

const restorePendingDraft = (courses: Course[], stored: Course[], scope?: string): Course[] => {
  const pending = readPendingDraft(scope);
  if (!pending) return courses;
  if (decidePendingDraft(pending, stored) === 'apply') return applyPendingDraft(courses, pending);
  clearPendingDraft(scope);
  return courses;
};

/** How long a question must stay unchanged before an edit to it is sent to the library. */
const QUESTION_SHARE_DELAY_MS = 3000;

/**
 * The parts of a question the library copy carries. Left out: the student's
 * working state, the local share stamp and the screen's own output, and the
 * sample answers (shared separately), so changing any of those does not send the
 * question again.
 */
const questionShareKey = (prompt: Prompt): string =>
  JSON.stringify({
    ...prompt,
    userDraft: undefined,
    draftElapsedSeconds: undefined,
    sharedAt: undefined,
    qualityScore: undefined,
    qualityNotes: undefined,
    contentFlag: undefined,
    sampleAnswers: undefined,
  });

/** The question at a path, read without changing anything. */
const readPromptAt = (courses: Course[], path: StatePath): Prompt | undefined => {
  let found: Prompt | undefined;
  findAndUpdateItem(courses, path, (item: Prompt) => {
    found = item;
  });
  return found as Prompt | undefined;
};

export const useSyllabusData = ({
  showToast,
  accountId,
  isGuest,
  deferSamples,
  libraryRole,
}: {
  showToast: ShowToast;
  accountId?: string;
  isGuest?: boolean;
  deferSamples?: boolean;
  /** The signed-in role. Decides what the user's own writing shares to the library. */
  libraryRole?: UserRole;
}) => {
  const cacheScope = isCurriculumRemote()
    ? (accountId ?? (isGuest ? 'guest' : undefined))
    : undefined;
  const [courses, updateCourses] = useImmer<Course[]>([]);
  const [libraryRevision, setLibraryRevision] = useState<number | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>('Loading');
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [discoveredDocs, setDiscoveredDocs] = useState<DiscoveredDoc[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [isDiscoveryInProgress, setIsDiscoveryInProgress] = useState(false);

  const initAttempted = useRef(false);
  const remoteLibraryLoaded = useRef(false);

  // Automatic sharing (see shareQuestion). The ref lets a timer read the courses
  // as they are when it fires, rather than as they were when it was set.
  const coursesRef = useRef(courses);
  useEffect(() => {
    coursesRef.current = courses;
  }, [courses]);
  const questionShareTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** The content each question last went up with, so an unchanged one is not sent again. */
  const sharedQuestionKeys = useRef(new Map<string, string>());
  const canShareQuestions =
    isCurriculumRemote() && libraryRole !== undefined && canContributeToLibrary(libraryRole);
  const canShareSamples =
    isCurriculumRemote() && libraryRole !== undefined && sharesSampleAutomatically(libraryRole);

  /**
   * Sends one of the user's questions to the shared library, with no button. The
   * server publishes it when its screen clears the bar; otherwise it waits in the
   * Review Queue. The local stamp (`sharedAt`) is what makes later edits go up.
   */
  const shareQuestion = useCallback(
    async (path: StatePath, prompt: Prompt) => {
      if (!canShareQuestions || !path.dotPointId || !path.promptId) return;
      const key = questionShareKey(prompt);
      if (sharedQuestionKeys.current.get(prompt.id) === key) return;
      try {
        const { scenarioImage, published } = await shareQuestionAutomatically(
          path.dotPointId,
          prompt
        );
        sharedQuestionKeys.current.set(prompt.id, key);
        updateCourses((draft) => {
          findAndUpdateItem(draft, path, (item: Prompt) => {
            item.sharedAt = Date.now();
            if (scenarioImage?.storagePath) item.scenarioImage = scenarioImage;
          });
        });
        showToast(
          published
            ? 'Question shared with the library.'
            : 'Question sent to the library. A reviewer will check it first.',
          published ? 'success' : 'info'
        );
      } catch {
        showToast(
          'Could not send this question to the shared library. Changing it again will try once more.',
          'error'
        );
      }
    },
    [canShareQuestions, showToast, updateCourses]
  );

  /**
   * An edit to a question the user made here goes up a few seconds after the last
   * change, so a burst of edits is one request. A question with no stamp (shipped
   * content, or one made before this) is never sent by an edit.
   */
  // Read through a ref so that scheduleQuestionShare keeps one identity: it is
  // called from every question edit, and the question card is memoised on it.
  const questionShareLatest = useRef({ enabled: canShareQuestions, share: shareQuestion });
  questionShareLatest.current = { enabled: canShareQuestions, share: shareQuestion };
  const scheduleQuestionShare = useCallback((path: StatePath) => {
    const promptId = path.promptId;
    const latest = questionShareLatest.current;
    if (!promptId || !latest.enabled) return;
    const timers = questionShareTimers.current;
    const held = timers.get(promptId);
    if (held !== undefined) clearTimeout(held);
    timers.set(
      promptId,
      setTimeout(() => {
        timers.delete(promptId);
        const prompt = readPromptAt(coursesRef.current, path);
        if (prompt?.sharedAt) void questionShareLatest.current.share(path, prompt);
      }, QUESTION_SHARE_DELAY_MS)
    );
  }, []);

  /** Sends one of the user's sample answers to the shared library, with no button. */
  const shareSample = useCallback(
    async (path: StatePath, answer: SampleAnswer) => {
      if (!canShareSamples || !path.promptId) return;
      try {
        const { published } = await shareSampleAnswerAutomatically(path.promptId, answer);
        showToast(
          published
            ? 'Sample answer shared with the library.'
            : 'Sample answer sent to the library. A reviewer will check it first.',
          published ? 'success' : 'info'
        );
      } catch {
        showToast('Could not send this sample answer to the shared library.', 'error');
      }
    },
    [canShareSamples, showToast]
  );
  // Tracks whether the last auto-save failed, so the "your work isn't saving"
  // toast fires once on the transition into failure — not on every 1s tick
  // while storage stays broken, and again (as a recovery note) when it clears.
  const saveFailedRef = useRef(false);
  // Backups are a bonus safety net, so a failure here (while the main save
  // still works) is warned about at most once per session — enough to tell the
  // teacher the restore net has a hole, without nagging on every rollup.
  const backupWarnedRef = useRef(false);
  // The library as IndexedDB last took it. Immer gives a changed library a new reference, so the
  // auto-save writes only when the library is not this one (see the save effect).
  const lastPersistedRef = useRef<Course[] | null>(null);
  // The revision this tab last read or wrote (null when unknown). A save made at this revision
  // can skip reading the library back; any other revision means another tab has written.
  const knownRevRef = useRef<number | null>(null);
  // The personal draft fields this tab last read or wrote, by question id (utils/draftMerge.ts).
  const draftBaseRef = useRef<DraftBase>(new Map());
  const [savedDrafts, setSavedDrafts] = useState<DraftBase>(() => new Map());
  const rememberSavedDrafts = useCallback((stored: Course[]) => {
    const drafts = collectDrafts(stored);
    draftBaseRef.current = drafts;
    setSavedDrafts(drafts);
  }, []);
  // The library as the last render saw it, for the handlers that run outside a render.
  const latestCoursesRef = useRef<Course[]>(courses);
  latestCoursesRef.current = courses;
  // The pending one-second save, so an immediate write can cancel it.
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The write in flight: the same library is never written twice at once, and a pull waits for it.
  const inFlightRef = useRef<{ courses: Course[]; done: Promise<StorageStatus> } | null>(null);
  const savesInFlightRef = useRef(0);
  const readyRef = useRef(false);
  readyRef.current = isReady;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const [foreignDrafts, setForeignDrafts] = useState<ForeignDraftEvent | null>(null);
  const foreignSeqRef = useRef(0);

  /**
   * The library with same-named duplicate courses hidden (utils/courseDedupe.ts), said
   * once when it happens. The same array comes back when there are none.
   */
  const hideDuplicates = (library: Course[]): Course[] => {
    const { courses: deduped, hidden } = hideDuplicateCourses(library);
    if (hidden.length > 0) {
      const one = hidden.length === 1;
      showToastRef.current(
        `Your library held more than one copy of ${listNames(hidden.map((h) => h.name))}. ` +
          `The most recent ${one ? 'copy is' : 'copies are'} kept in the course list, with your drafts; ` +
          `the others are in the Data vault.`,
        'info'
      );
    }
    return deduped;
  };

  useEffect(() => {
    const loadInitialData = async () => {
      setLibraryRevision(null);
      if (initAttempted.current) return;
      initAttempted.current = true;
      setIsDiscoveryInProgress(true);

      // Remote-first: when Supabase is configured, the approved library there is
      // the source of truth. Cache it to IndexedDB so offline still works, and
      // fall through to the local cache / seed discovery on any failure.
      if (isCurriculumRemote()) {
        try {
          // The server's curriculum revision is read before anything is downloaded. A saved
          // copy built at that revision (schema.sql §38, services/curriculumRevision.ts) is
          // used as it is, so repeat loads skip the download and the rewrite. Only the
          // deferred-sample load does this; a curator's copy holds the sample answers.
          const revision =
            deferSamples || libraryRole === 'admin' ? await fetchCurriculumRevision() : null;
          const copyKey =
            !deferSamples || revision === null ? null : savedCopyKey(revision, DATA_VERSION);
          const copyKeyStorage = `${STORAGE_KEYS.CURRICULUM_COPY}:${cacheScope ?? 'anon'}`;
          if (copyKey !== null && safeGetItem<string | null>(copyKeyStorage, null) === copyKey) {
            const revAtLoad = await readCoursesRev(cacheScope);
            const saved = await loadCoursesFromDB(cacheScope);
            if (saved && saved.data.length > 0) {
              const current = withDeferredSamples(saved.data);
              knownRevRef.current = revAtLoad;
              // Written as the cache holds it: the cleared samples are not a change to save.
              lastPersistedRef.current = current;
              rememberSavedDrafts(saved.data);
              updateCourses(() => restorePendingDraft(current, saved.data, cacheScope));
              remoteLibraryLoaded.current = true;
              setStorageStatus('Supabase');
              setIsDiscoveryInProgress(false);
              setIsReady(true);
              fetchLibrary().then(setLibraryItems).catch(console.error);
              return;
            }
          }
          const remoteCourses = await fetchRemoteCourses(deferSamples);
          if (remoteCourses.length > 0) {
            const recalibrated = hideDuplicates(recalculateSampleAnswerBands(remoteCourses));
            // Keep the server's curriculum and merge this account's stored drafts in the
            // same transaction that refreshes its cache, including writes from other tabs.
            const cached = await saveCoursesMerged(recalibrated, {
              knownRev: null,
              base: new Map(),
              scope: cacheScope,
            });
            // The copy is marked only once it is saved, so a failed save is downloaded again.
            if (cached.status !== 'Error' && copyKey !== null) {
              safeSetItem(copyKeyStorage, copyKey);
            }
            knownRevRef.current = cached.rev;
            lastPersistedRef.current = cached.status === 'Error' ? null : cached.merged;
            if (cached.status !== 'Error') rememberSavedDrafts(cached.merged);
            const restored = restorePendingDraft(cached.merged, cached.merged, cacheScope);
            updateCourses(() => restored);
            remoteLibraryLoaded.current = true;
            setLibraryRevision(revision);
            setStorageStatus(cached.status === 'Error' ? 'Error' : 'Supabase');
            setIsDiscoveryInProgress(false);
            setIsReady(true);
            fetchLibrary().then(setLibraryItems).catch(console.error);
            return;
          }
          // Configured but empty (not seeded yet) — fall back to local seeds.
        } catch (err) {
          console.warn('[Curriculum] Supabase load failed; using local cache.', err);
        }
      }

      // The revision is read first. Read before the library, it can only be older than what
      // was loaded, which makes the next save take the merge path and never skip a write.
      const revAtLoad = await readCoursesRev(cacheScope);
      const loadResult = await loadCoursesFromDB(cacheScope);

      if (loadResult && loadResult.data.length > 0) {
        setStorageStatus(loadResult.source);
        const savedVersion = safeGetItem<string>(STORAGE_KEYS.DATA_VERSION, '1.0.0');
        let dataToLoad = loadResult.data;

        if (savedVersion !== DATA_VERSION) {
          forgetFullRecord(cacheScope);
          dataToLoad = runMigrations(dataToLoad, savedVersion);
          // A returning browser never runs discovery again, so shipped courses it is
          // missing are added here, and unedited copies are brought up to date. The
          // version only advances once that has worked, so a failed fetch is retried.
          // Gated on DATA_VERSION itself: a second literal here had to be bumped by hand
          // alongside it, and a bump that missed it shipped courses no returning browser saw.
          let libraryReady = true;
          if (isOlderThan(savedVersion, DATA_VERSION)) {
            const offered = withReofferedShipped(readOfferedShipped(), savedVersion);
            const synced = await syncShippedCourses(dataToLoad, offered);
            dataToLoad = synced.courses;
            libraryReady = synced.complete;
            if (synced.complete) recordOfferedShipped(synced.shippedIds);
            if (synced.heldBack.length > 0) {
              const held = synced.heldBack;
              const { message, label } = heldBackOffer(held);
              // Offered, not forced: the copy holds the user's own changes. The
              // replacement is applied to the library as it is when they click.
              const ids = held.map((h) => h.id);
              // The versions this sync already fetched: the update applies them without a second
              // download, and they are the versions the offer's counts were worked out from.
              const { shipped } = synced;
              const update = () => {
                updateCourses((current) => replaceWithShipped(current, shipped, ids));
                showToast(
                  `Updated ${listNames(held.map((h) => h.name))}. Your earlier ${
                    held.length === 1 ? 'copy is' : 'copies are'
                  } kept as a backup in the Data vault.`,
                  'success'
                );
              };
              // Offered, not forced: the copy holds the user's own changes. The
              // replacement is applied to the library as it is when they click.
              showToast(message, 'info', { label, onClick: update });
            }
          }
          if (libraryReady) safeSetItem(STORAGE_KEYS.DATA_VERSION, DATA_VERSION);
        }
        // A draft stashed as the last session closed (utils/pendingDraft.ts) goes back onto its
        // question when the stored draft is still the one it was written over. Otherwise it is
        // dropped. Either way the next save writes the result and clears the entry.
        dataToLoad = restorePendingDraft(dataToLoad, loadResult.data, cacheScope);
        // A library read from IndexedDB is already there, so it is not written back on launch. A
        // copy from the fallback store is written, which moves it into IndexedDB. Anything the
        // migration changed is a new reference, so it is written too.
        if (loadResult.source === 'IndexedDB') lastPersistedRef.current = loadResult.data;
        // What this tab read: the drafts it will merge against, and the revision they were at.
        knownRevRef.current = loadResult.source === 'IndexedDB' ? revAtLoad : null;
        rememberSavedDrafts(loadResult.data);
        // Last, after the sync, which can add a shipped course beside a same-named copy.
        dataToLoad = hideDuplicates(dataToLoad);
        updateCourses(() => dataToLoad);
        setIsDiscoveryInProgress(false);
        setIsReady(true);
      } else {
        setStorageStatus('IndexedDB');
        try {
          const potentialDocs: DiscoveredDoc[] = [];
          const { preseededCourses } = await import('../data/seedData');

          preseededCourses.forEach((c) => {
            potentialDocs.push({
              id: `course:${c.id}`,
              name: c.name,
              source: 'Built-in Samples',
              subject: detectSubjectArea(c.name),
              type: 'course',
              data: stampShipped(c),
              selected: true,
            });
          });

          try {
            // BASE_URL-relative so the library still loads when the app is
            // hosted under a sub-path (e.g. GitHub Pages /<repo>/).
            const courseDataBase = `${import.meta.env.BASE_URL}courseData`;
            const manifestRes = await fetch(`${courseDataBase}/manifest.json`);
            if (manifestRes.ok) {
              const manifest = await manifestRes.json();
              const manifestEntries = parseManifestEntries(manifest);
              if (manifestEntries.length > 0) {
                await Promise.all(
                  manifestEntries.map(async (entry) => {
                    try {
                      const res = await fetch(`${courseDataBase}/${entry.file}`);
                      if (!res.ok) return;
                      const rawData = await res.json();
                      const analysis = analyzeAndSanitizeImportData(rawData);
                      if (analysis.type === 'courses' && analysis.data) {
                        (analysis.data as Course[]).forEach((c) => {
                          const docId = `course:${c.id}`;
                          if (!potentialDocs.some((existing) => existing.id === docId)) {
                            potentialDocs.push({
                              id: docId,
                              name: entry.name || c.name,
                              source: entry.file,
                              subject: entry.subject || c.subject || detectSubjectArea(c.name),
                              type: 'course',
                              data: stampShipped(c),
                              selected: entry.selected ?? false,
                            });
                          }
                        });
                      } else if (analysis.type === 'topic' && analysis.data) {
                        const topic = analysis.data as Topic;
                        const docId = `topic:${entry.file}:${topic.id}`;
                        if (!potentialDocs.some((existing) => existing.id === docId)) {
                          potentialDocs.push({
                            id: docId,
                            name: entry.name || topic.name,
                            source: entry.file,
                            subject: entry.subject || detectSubjectArea(topic.name),
                            type: 'topic',
                            data: topic,
                            selected: entry.selected ?? false,
                            targetCourseId: entry.targetCourseId,
                            targetCourseName: entry.targetCourseName,
                          });
                        }
                      }
                    } catch (e) {
                      console.warn(`[Discovery] Skipping ${entry.file}:`, e);
                    }
                  })
                );
              }
            }
          } catch (manifestErr) {
            console.warn('[Discovery] Manifest fetch failed, relying on seeds.');
          }

          untickUnplaceableTopics(potentialDocs);
          // Everything the first-run picker lists counts as offered, ticked or not:
          // a course left unticked there must not arrive uninvited at the next bump.
          recordOfferedShipped(
            potentialDocs.filter((d) => d.type === 'course').map((d) => (d.data as Course).id)
          );

          setDiscoveredDocs(potentialDocs);
        } catch (error) {
          console.error('[Discovery] Fatal:', error);
        } finally {
          setIsDiscoveryInProgress(false);
          setIsReady(true);
        }
      }

      fetchLibrary().then(setLibraryItems).catch(console.error);
    };

    loadInitialData();
  }, [updateCourses, cacheScope, rememberSavedDrafts, deferSamples, libraryRole]);

  const importDiscoveredDocs = useCallback(
    async (docsToImport: DiscoveredDoc[]): Promise<boolean> => {
      try {
        if (docsToImport.length === 0) return false;

        const courseDocs = docsToImport.filter((doc) => doc.type === 'course');
        const topicDocs = docsToImport.filter((doc) => doc.type === 'topic');

        // Counted HERE, from the courses as they stand plus the ones being
        // added, and not inside the updater below. React runs an updater on the
        // spot only when nothing else is queued on that state; with another
        // courses update pending it runs later, so counters it set read 0 when
        // checked on the next line, this returned false, and the syllabus
        // picker said the import had failed while the syllabuses were being
        // added behind it. A topic finds its course among the same list the
        // updater will see once the course documents are in.
        const withIncoming = [
          ...courses,
          ...courseDocs.map((doc) => ({ ...(doc.data as Course), subject: doc.subject })),
        ];
        const coursesAdded = courseDocs.length;
        const skippedTopics = topicDocs.filter(
          (doc) => !resolveTopicTargetCourse(doc, withIncoming)
        ).length;
        const importedCount = coursesAdded + topicDocs.length - skippedTopics;

        updateCourses((draft) => {
          courseDocs.forEach((doc) => {
            const importedCourse = { ...(doc.data as Course), subject: doc.subject };
            const existingCourseIndex = draft.findIndex(
              (course) =>
                course.id === importedCourse.id ||
                isSameCourseName(course.name, importedCourse.name)
            );

            if (existingCourseIndex !== -1) {
              draft[existingCourseIndex] = mergeCourseContents(
                draft[existingCourseIndex],
                importedCourse
              );
            } else {
              draft.push(importedCourse);
            }
          });

          topicDocs.forEach((doc) => {
            const targetCourse = resolveTopicTargetCourse(doc, draft);
            if (!targetCourse) return;
            const importedTopic = regenerateTopicIds(doc.data as Topic);
            mergeOrAddTopic(targetCourse.topics, importedTopic);
          });
        });

        // A library that starts here is the shipped files of this version. Unrecorded, the next
        // visit took it for one from before versions, ran every migration over it, and downloaded
        // all the course files a second time to bring it up to date.
        if (courses.length === 0 && coursesAdded > 0) {
          safeSetItem(STORAGE_KEYS.DATA_VERSION, DATA_VERSION);
        }

        setDiscoveredDocs((existingDocs) =>
          existingDocs.filter(
            (existingDoc) => !docsToImport.some((doc) => doc.id === existingDoc.id)
          )
        );

        if (importedCount > 0) {
          // Plural agreement on the VERB as well as the noun. The old string
          // pluralised "topic file" and left "still need", so a single skipped
          // topic read "1 topic file still need a target course in manifest
          // metadata" — which also named the file format rather than the thing
          // the teacher is missing, and did not say what to do about it.
          // Named for what was added. "Imported 2 items" after pressing "Add 2
          // syllabuses" read as a different count of a different thing.
          const topicsAdded = importedCount - coursesAdded;
          const items = [
            coursesAdded && `${coursesAdded} ${coursesAdded === 1 ? 'syllabus' : 'syllabuses'}`,
            topicsAdded && `${topicsAdded} ${topicsAdded === 1 ? 'topic' : 'topics'}`,
          ]
            .filter(Boolean)
            .join(' and ');
          const leftOut =
            skippedTopics === 1
              ? 'One topic was left out because the course it belongs to is not in your workspace'
              : `${skippedTopics} topics were left out because the courses they belong to are not in your workspace`;
          const syncMessage =
            skippedTopics > 0
              ? `Added ${items}. ${leftOut}. Add the missing course first, then bring these in again.`
              : `Added ${items}.`;
          showToast(syncMessage, skippedTopics > 0 ? 'info' : 'success');
          return true;
        }

        showToast(
          'Nothing could be imported. Every topic needs a course in your workspace to belong to — import the course first.',
          'info'
        );
        return false;
      } catch (error) {
        showToast('The import failed and nothing was changed. Try again in a moment.', 'error');
        return false;
      }
    },
    [courses, updateCourses, showToast]
  );

  /**
   * The shipped courses, for the course library. Lenient: a course file that cannot
   * be read is left out rather than emptying the list. Throws only when the manifest
   * itself cannot be read.
   */
  const loadCourseLibrary = useCallback(
    (): Promise<ShippedCourseOffer[]> => fetchShippedCatalogue({ strict: false }),
    []
  );

  /**
   * Adds shipped courses chosen in the course library, stamped as the first-run picker
   * stamps them. A course already in the library is skipped, not merged or duplicated.
   * Returns the ids added.
   *
   * Each added course joins the offered record. It may well be there already (it was
   * unticked at first run, which is why it is missing), but a course offered nowhere
   * else must be recorded too: if the user later deletes it, the next version sync
   * has to leave it deleted, as it does for every course the first-run picker listed.
   */
  const addShippedCourses = useCallback(
    (offers: ShippedCourseOffer[]): string[] => {
      // Counted from the library as it stands, as importDiscoveredDocs does: an updater
      // can run later than this line, so a count taken inside it could read nothing.
      const { added } = addShippedToLibrary(latestCoursesRef.current, offers);
      if (added.length === 0) {
        showToast('Those courses are already in your library.', 'info');
        return [];
      }
      updateCourses((current) => addShippedToLibrary(current, added).courses);
      const ids = added.map((offer) => offer.id);
      recordOfferedShipped(ids);
      // The first-run picker, if it is still waiting, no longer offers what was just added.
      setDiscoveredDocs((docs) =>
        docs.filter((doc) => doc.type !== 'course' || !ids.includes((doc.data as Course).id))
      );
      showToast(`Added ${listNames(added.map((offer) => offer.name))}.`, 'success');
      return ids;
    },
    [updateCourses, showToast]
  );

  const announceForeignDrafts = useCallback(
    (adopted: Map<string, DraftFields>, base: DraftBase) => {
      const changes: ForeignDraftEvent['changes'] = [];
      for (const [promptId, fields] of adopted) {
        if (fields.userDraft === undefined) continue;
        changes.push({
          promptId,
          previous: base.get(promptId)?.userDraft,
          userDraft: fields.userDraft,
        });
      }
      if (changes.length === 0) return;
      foreignSeqRef.current += 1;
      setForeignDrafts({ seq: foreignSeqRef.current, changes });
    },
    []
  );

  /**
   * Tells the open question that its draft changed from outside the typing in this tab (the
   * account's copy, see useDraftSync). The writing card takes the new text when it still shows
   * the text it was announced against.
   */
  const announceDraftChanges = useCallback((changes: ForeignDraftEvent['changes']) => {
    if (changes.length === 0) return;
    foreignSeqRef.current += 1;
    setForeignDrafts({ seq: foreignSeqRef.current, changes });
  }, []);

  /** Puts drafts another tab wrote into this library, where this tab has not changed them. */
  const applyAdoption = useCallback(
    (adopted: Map<string, DraftFields>, base: DraftBase) => {
      updateCourses((draft) => {
        applyAdopted(draft as Course[], adopted, base);
      });
      announceForeignDrafts(adopted, base);
    },
    [updateCourses, announceForeignDrafts]
  );

  /**
   * Writes the library through saveCoursesMerged and records what the store now holds. A write
   * already in flight for the same library is joined rather than repeated.
   */
  const writeCourses = useCallback(
    (next: Course[]): Promise<StorageStatus> => {
      const pending = inFlightRef.current;
      if (pending && pending.courses === next) return pending.done;
      const base = draftBaseRef.current;
      savesInFlightRef.current += 1;
      const done: Promise<StorageStatus> = saveCoursesMerged(next, {
        knownRev: knownRevRef.current,
        base,
        scope: cacheScope,
      }).then((result) => {
        savesInFlightRef.current -= 1;
        if (inFlightRef.current?.done === done) inFlightRef.current = null;
        const status = result.status;
        if (status === 'IndexedDB' || status === 'LocalStorage') {
          knownRevRef.current = result.rev;
          rememberSavedDrafts(result.merged);
          lastPersistedRef.current = result.merged;
          const pending = readPendingDraft(cacheScope);
          if (pending && holdsPendingText(result.merged, pending)) clearPendingDraft(cacheScope);
          if (result.adopted.size > 0) applyAdoption(result.adopted, base);
        }
        // In Supabase mode the badge reports the source of truth; the local save
        // is just the offline cache, so don't let it overwrite 'Supabase' —
        // unless the cache write actually failed, which is worth surfacing.
        setStorageStatus(remoteLibraryLoaded.current && status !== 'Error' ? 'Supabase' : status);
        // A failed save means edits are no longer persisting — the header badge
        // alone is easy to miss while typing, so raise (and later clear) an
        // active toast on the transition, guarded so it fires once per change.
        if (status === 'Error' && !saveFailedRef.current) {
          saveFailedRef.current = true;
          showToastRef.current(
            'Your changes are not saving — storage may be full or blocked. Export your data to avoid losing work.',
            'error'
          );
        } else if (status !== 'Error' && saveFailedRef.current) {
          saveFailedRef.current = false;
          showToastRef.current(
            'Saving has recovered — your changes are being stored again.',
            'success'
          );
        }
        return status;
      });
      inFlightRef.current = { courses: next, done };
      return done;
    },
    [applyAdoption, cacheScope, rememberSavedDrafts]
  );

  /**
   * Takes the drafts another tab has written since this tab last read or wrote the library. It
   * runs when the tab comes back into view, so a tab left open does not show old text.
   *
   * A draft this tab has typed in since its last save is left to that save, which merges it.
   * The revision is only moved on when nothing here is unsaved.
   */
  const pullForeignDrafts = useCallback(async (): Promise<void> => {
    if (!readyRef.current || savesInFlightRef.current > 0) return;
    // The revision first, and the library only if it has moved. This runs on
    // every return to the tab, and the library is many megabytes: reading it
    // to learn that nothing changed made each focus cost a full deserialise.
    const rev = await readCoursesRev(cacheScope);
    if (rev === knownRevRef.current) return;
    if (savesInFlightRef.current > 0) return;
    const stored = await readStoredCourses(cacheScope);
    if (!stored || !stored.courses) return;
    if (savesInFlightRef.current > 0) return;
    if (stored.rev === knownRevRef.current) return;
    const base = draftBaseRef.current;
    const local = latestCoursesRef.current;
    const { merged, adopted } = mergeForeignDrafts(local, stored.courses, base);
    const unsaved = local !== lastPersistedRef.current;
    if (adopted.size > 0) applyAdoption(adopted, base);
    if (!unsaved) {
      knownRevRef.current = stored.rev;
      rememberSavedDrafts(merged);
    }
  }, [applyAdoption, cacheScope, rememberSavedDrafts]);

  /**
   * Stashes the draft about to be written on the way out. Synchronous: it is one localStorage
   * write, which survives the page going away where an IndexedDB write may not. `prev` is the
   * draft this tab last knew to be stored, so the stash is only applied over that same draft.
   */
  const stashPendingDraft = useCallback(
    (draft: { promptId: string; text: string; elapsed?: number }): void => {
      if (!readyRef.current) return;
      const prev = draftBaseRef.current.get(draft.promptId)?.userDraft ?? '';
      if (prev === draft.text) return;
      writePendingDraft(
        {
          ...draft,
          prev,
          at: Date.now(),
        },
        cacheScope
      );
    },
    [cacheScope]
  );

  /**
   * Writes the library now, not a second after the last change, with `recipe` applied first.
   * The write has started when this returns, so a caller on the way out of the page (pagehide,
   * unmount) is not left waiting on a timer the page may never reach.
   */
  const persistNow = useCallback(
    async (recipe?: (draft: Course[]) => void): Promise<boolean> => {
      if (!readyRef.current) return false;
      let next = latestCoursesRef.current;
      if (recipe) {
        const base = next;
        const applied = produce(base, recipe);
        if (applied !== base) {
          next = applied;
          latestCoursesRef.current = applied;
          // Hand state the very object being written when nothing else is queued,
          // so the save effect sees it as already persisted. If an update is
          // queued that this render has not seen, state is no longer `base`:
          // run the recipe on top of it, and never replace it with a copy that
          // lacks that update.
          updateCourses((draft) => {
            if (original(draft) === base) return applied as Draft<Course[]>;
            recipe(draft as Course[]);
            return undefined;
          });
        }
      }
      clearTimeout(saveTimerRef.current);
      if (next === lastPersistedRef.current) return !recipe;
      const status = await writeCourses(next);
      return status === 'IndexedDB' || status === 'LocalStorage';
    },
    [updateCourses, writeCourses]
  );

  useEffect(() => {
    if (!isReady) return;
    const handler = setTimeout(async () => {
      // A library IndexedDB already holds is not written again. The backup check below still runs,
      // so the first launch of a day snapshots the library as it was loaded.
      let status: StorageStatus = 'IndexedDB';
      if (courses !== lastPersistedRef.current) {
        status = await writeCourses(courses);
      }
      if (courses.length > 0 && status !== 'Error') {
        createBackup(courses, cacheScope)
          .then((ok) => {
            if (!ok && !backupWarnedRef.current) {
              backupWarnedRef.current = true;
              showToast(
                'Your changes are saving, but the daily backup could not be written — export your data periodically as a safeguard.',
                'info'
              );
            }
          })
          .catch((err) => console.error('Backup failed:', err));
      }
    }, 1000);
    saveTimerRef.current = handler;
    return () => clearTimeout(handler);
  }, [courses, isReady, cacheScope, writeCourses]);

  // Leaving the tab folds the courses saved since the last full write back into it
  // (foldCourseChanges). On a timer, so that it follows the draft the workspace writes on the same
  // event: that small write is the one that has to land if the page is going.
  useEffect(() => {
    if (!isReady) return;
    const fold = () => setTimeout(() => void foldCourseChanges(cacheScope), 0);
    const onHidden = () => {
      if (document.visibilityState === 'hidden') fold();
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('blur', fold);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('blur', fold);
    };
  }, [isReady, cacheScope]);

  // Coming back into view takes what another tab has written (see pullForeignDrafts).
  useEffect(() => {
    if (!isReady) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void pullForeignDrafts();
    };
    const onFocus = () => {
      void pullForeignDrafts();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, [isReady, pullForeignDrafts]);

  const handleCreateCourse = useCallback(
    (name: string, outcomes: CourseOutcome[], subject?: string) => {
      const newCourse: Course = {
        id: generateId('course'),
        name,
        ...(subject ? { subject } : {}),
        outcomes,
        topics: [],
      };
      updateCourses((draft) => {
        draft.push(newCourse);
      });
      showToast(`Course "${name}" created.`, 'success');
      return newCourse;
    },
    [updateCourses, showToast]
  );

  const handleCreateTopic = useCallback(
    (courseId: string, name: string, year?: SyllabusYear) => {
      // Tagged with the year the curator is looking at, or it lands in the
      // other one and appears to have vanished. `undefined` stays undefined
      // rather than becoming 'year12' — absence is what every existing topic
      // has, and the two must keep meaning the same thing.
      const newItem: Topic = { id: generateId('topic'), name, subTopics: [], ...yearTag(year) };
      updateCourses((draft) => {
        findAndUpdateItem(draft, { courseId }, (course: Draft<Course>) => {
          course.topics.push(newItem);
        });
      });
      showToast(`Topic "${name}" created.`, 'success');
      // In Supabase mode, also push it to the shared library for review
      // (best-effort; silently skipped if the parent course isn't in the
      // library yet or the user has no session).
      if (isCurriculumRemote()) {
        saveTopicContribution(courseId, newItem)
          .then(() => showToast('Topic submitted to the shared library for review.', 'info'))
          .catch(() => {});
      }
      return newItem;
    },
    [updateCourses, showToast]
  );

  const handleCreateTopicWithContent = useCallback(
    (
      courseId: string,
      topicName: string,
      subTopics: { name: string; dotPoints: string[] }[],
      year?: SyllabusYear
    ) => {
      const newTopic: Topic = {
        id: generateId('topic'),
        name: topicName,
        ...yearTag(year),
        subTopics: subTopics.map((st) => ({
          id: generateId('subTopic'),
          name: st.name,
          dotPoints: (st.dotPoints || []).map((dpText) => ({
            id: generateId('dp'),
            description: dpText,
            prompts: [],
          })),
        })),
      };
      updateCourses((draft) => {
        findAndUpdateItem(draft, { courseId }, (course: Draft<Course>) => {
          course.topics.push(newTopic);
        });
      });
      const stCount = newTopic.subTopics.length;
      const dpCount = newTopic.subTopics.reduce((a, st) => a + st.dotPoints.length, 0);
      const details =
        stCount > 0
          ? ` with ${stCount} sub-topic${stCount !== 1 ? 's' : ''} and ${dpCount} dot point${dpCount !== 1 ? 's' : ''}`
          : '';
      showToast(`Topic "${topicName}" created${details}.`, 'success');
      return newTopic;
    },
    [updateCourses, showToast]
  );

  const handleCreateSubTopic = useCallback(
    (path: StatePath, name: string) => {
      const newItem: SubTopic = { id: generateId('subTopic'), name, dotPoints: [] };
      updateCourses((draft) => {
        findAndUpdateItem(
          draft,
          { courseId: path.courseId, topicId: path.topicId },
          (topic: Draft<Topic>) => {
            topic.subTopics.push(newItem);
          }
        );
      });
      showToast(`Sub-Topic "${name}" created.`, 'success');
      if (isCurriculumRemote() && path.topicId) {
        saveSubTopicContribution(path.topicId, newItem)
          .then(() => showToast('Sub-topic submitted to the shared library for review.', 'info'))
          .catch(() => {});
      }
      return newItem;
    },
    [updateCourses, showToast]
  );

  const handleAddDotPoints = useCallback(
    (path: StatePath, descriptions: string[]) => {
      const newDotPoints: DotPoint[] = descriptions.map((desc) => ({
        id: generateId('dp'),
        description: desc,
        prompts: [],
      }));
      updateCourses((draft) => {
        findAndUpdateItem(
          draft,
          { ...path, dotPointId: undefined },
          (subTopic: Draft<SubTopic>) => {
            subTopic.dotPoints.push(...newDotPoints);
          }
        );
      });
      showToast(`${newDotPoints.length} dot points added.`, 'success');
      if (isCurriculumRemote() && path.subTopicId) {
        Promise.allSettled(
          newDotPoints.map((dp) => saveDotPointContribution(path.subTopicId as string, dp))
        ).then((results) => {
          if (results.some((r) => r.status === 'fulfilled')) {
            showToast('Dot point(s) submitted to the shared library for review.', 'info');
          }
        });
      }
    },
    [updateCourses, showToast]
  );

  /**
   * Hand-set (or clear) a dot point's focus areas.
   *
   * `undefined` is meaningfully different from `[]` here: it drops the override
   * so the description is parsed again, while an empty array is a teacher
   * saying this dot point HAS no focus areas — see DotPoint.focusAreas.
   */
  const handleUpdateFocusAreas = useCallback(
    (dotPointId: string, focusAreas: string[] | undefined) => {
      updateCourses((draft) => {
        draft.forEach((c) =>
          c.topics.forEach((t) =>
            t.subTopics.forEach((st) =>
              st.dotPoints.forEach((dp) => {
                if (dp.id === dotPointId) {
                  if (focusAreas === undefined) delete dp.focusAreas;
                  else dp.focusAreas = focusAreas;
                }
              })
            )
          )
        );
      });
      showToast(
        focusAreas === undefined
          ? 'Focus areas reset — reading the syllabus wording again.'
          : `Focus areas updated (${focusAreas.length}).`,
        'success'
      );
    },
    [updateCourses, showToast]
  );

  const handleGeneratePrompt = useCallback(
    async (path: StatePath, newPrompt: Prompt) => {
      // Stamped before it is saved: a question whose first send fails is then sent
      // again on its next edit, instead of being left behind.
      const saved: Prompt = canShareQuestions ? { ...newPrompt, sharedAt: Date.now() } : newPrompt;
      updateCourses((draft) => {
        findAndUpdateItem(draft, { ...path, promptId: undefined }, (dotPoint: Draft<DotPoint>) => {
          dotPoint.prompts.push(saved);
        });
      });
      if (canShareQuestions) void shareQuestion({ ...path, promptId: saved.id }, saved);
      return saved;
    },
    [updateCourses, canShareQuestions, shareQuestion]
  );

  const confirmRename = useCallback(
    (target: { type: string; id: string }, newName: string) => {
      updateCourses((draft) => {
        const updateLogic = (items: any[], type: string) => {
          const item = items.find((i) => i.id === target.id);
          if (item) {
            if (type === 'dotPoint') item.description = newName;
            else if (type === 'prompt') item.question = newName;
            else item.name = newName;
          }
        };
        switch (target.type) {
          case 'course':
            updateLogic(draft, 'course');
            break;
          case 'topic':
            draft.forEach((c) => updateLogic(c.topics, 'topic'));
            break;
          case 'subTopic':
            draft.forEach((c) => c.topics.forEach((t) => updateLogic(t.subTopics, 'subTopic')));
            break;
          case 'dotPoint':
            draft.forEach((c) =>
              c.topics.forEach((t) =>
                t.subTopics.forEach((st) => updateLogic(st.dotPoints, 'dotPoint'))
              )
            );
            break;
          case 'prompt':
            draft.forEach((c) =>
              c.topics.forEach((t) =>
                t.subTopics.forEach((st) =>
                  st.dotPoints.forEach((dp) => updateLogic(dp.prompts, 'prompt'))
                )
              )
            );
            break;
        }
      });
      showToast(`${ITEM_TYPE_LABELS[target.type] ?? 'Item'} renamed.`, 'success');
    },
    [updateCourses, showToast]
  );

  const confirmDelete = useCallback(
    (path: StatePath, target: { type: any; id: string; name: string }) => {
      const { updatedCourses, newPath } = deleteSyllabusItem(courses, path, target.type, target.id);
      updateCourses(() => updatedCourses);
      showToast(`${ITEM_TYPE_LABELS[target.type] ?? 'Item'} deleted.`, 'success');
      return newPath;
    },
    [courses, updateCourses, showToast]
  );

  /**
   * Save a course's outcomes — both years at once.
   *
   * The editor holds a tab per year and hands back the complete list, tagged.
   * Writing the whole array is only safe because of that: an editor holding one
   * year would silently delete the other.
   */
  const handleUpdateOutcomes = useCallback(
    (courseId: string, newOutcomes: CourseOutcome[]) => {
      updateCourses((draft) => {
        findAndUpdateItem(draft, { courseId }, (course: Draft<Course>) => {
          course.outcomes = newOutcomes;
        });
      });
      showToast('Outcomes updated.', 'success');
    },
    [updateCourses, showToast]
  );

  /**
   * Admin-only publication toggle. Deleting the field (rather than storing
   * 'published') keeps the same absence-means-default idiom as
   * DotPoint.focusAreas elsewhere in this file. In Supabase mode, best-effort
   * syncs the same flip to the shared library (see updateCourseStatus).
   */
  const handleSetCourseStatus = useCallback(
    (courseId: string, status: 'draft' | 'published') => {
      updateCourses((draft) => {
        findAndUpdateItem(draft, { courseId }, (course: Draft<Course>) => {
          if (status === 'published') delete course.status;
          else course.status = status;
        });
      });
      showToast(
        status === 'published'
          ? 'Course published — visible to everyone.'
          : 'Course hidden — only admins can see it while you work on it.',
        'success'
      );
      if (isCurriculumRemote()) {
        updateRemoteCourseStatus(courseId, status).catch(() =>
          showToast('Could not sync visibility to the shared library.', 'error')
        );
      }
    },
    [updateCourses, showToast]
  );

  const handleSampleAnswerGenerated = useCallback(
    (path: StatePath, newAnswer: SampleAnswer) => {
      updateCourses((draft) => {
        findAndUpdateItem(draft, path, (prompt: Draft<Prompt>) => {
          if (!prompt.sampleAnswers) prompt.sampleAnswers = [];
          prompt.sampleAnswers.push(newAnswer);
        });
      });
      showToast(`Response saved to library.`, 'success');
      void shareSample(path, newAnswer);
    },
    [updateCourses, showToast, shareSample]
  );

  const handleUpdateSampleAnswer = useCallback(
    (path: StatePath, updatedAnswer: SampleAnswer) => {
      updateCourses((draft) => {
        findAndUpdateItem(draft, path, (prompt: Draft<Prompt>) => {
          const index = prompt.sampleAnswers?.findIndex((sa) => sa.id === updatedAnswer.id);
          if (index !== undefined && index > -1) {
            prompt.sampleAnswers![index] = updatedAnswer;
          }
        });
      });
      showToast(`Response updated.`, 'success');
      // Only a change to the words or the marks goes up again: a note or a tag on
      // an unchanged answer is not worth another screen.
      const before = readPromptAt(coursesRef.current, path)?.sampleAnswers?.find(
        (sa) => sa.id === updatedAnswer.id
      );
      const changed =
        before !== undefined &&
        (before.answer !== updatedAnswer.answer ||
          before.band !== updatedAnswer.band ||
          before.mark !== updatedAnswer.mark);
      if (changed) void shareSample(path, updatedAnswer);
    },
    [updateCourses, showToast, shareSample]
  );

  const handleDeleteSampleAnswer = useCallback(
    (path: StatePath, sampleAnswerId: string) => {
      updateCourses((draft) => {
        findAndUpdateItem(draft, path, (prompt: Draft<Prompt>) => {
          prompt.sampleAnswers =
            prompt.sampleAnswers?.filter((sa) => sa.id !== sampleAnswerId) || [];
        });
      });
      showToast(`Response deleted.`, 'success');
    },
    [updateCourses, showToast]
  );

  const handleMoveTopic = useCallback(
    (courseId: string, topicId: string, direction: 'up' | 'down') => {
      updateCourses((draft) => {
        const course = draft.find((c) => c.id === courseId);
        if (!course) return;
        const idx = course.topics.findIndex((t) => t.id === topicId);
        if (idx === -1) return;
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx >= 0 && swapIdx < course.topics.length) {
          const temp = course.topics[idx];
          course.topics[idx] = course.topics[swapIdx];
          course.topics[swapIdx] = temp;
        }
      });
    },
    [updateCourses]
  );

  const handleImportCourses = useCallback(
    (imported: Course[], resolutions: Map<string, 'merge' | 'skip'>): string[] => {
      const newCourseIds: string[] = [];
      updateCourses((draft) => {
        imported.forEach((importedCourse) => {
          const existingIdx = draft.findIndex((c) => c.id === importedCourse.id);
          if (existingIdx !== -1) {
            if (resolutions.get(importedCourse.id) === 'merge') {
              draft[existingIdx] = mergeCourseContents(draft[existingIdx], importedCourse);
            }
          } else {
            newCourseIds.push(importedCourse.id);
            draft.push(importedCourse);
          }
        });
      });
      return newCourseIds;
    },
    [updateCourses]
  );

  const handleImportTopic = useCallback(
    (courseId: string, topic: Topic) => {
      // Return the topic that actually landed in the tree: when merging into
      // an existing topic the existing ID survives, and callers navigate to
      // the returned ID — returning the imported topic would point them at a
      // topic that doesn't exist.
      let resultTopic: Topic = topic;
      updateCourses((draft) => {
        findAndUpdateItem(draft, { courseId }, (course: Draft<Course>) => {
          resultTopic = mergeOrAddTopic(course.topics, topic);
        });
      });
      showToast(`Topic "${resultTopic.name}" imported.`, 'success');
      return resultTopic;
    },
    [updateCourses, showToast]
  );

  const handleClearAllData = useCallback(() => {
    updateCourses(() => []);
    showToast('System wiped.', 'success');
  }, [updateCourses, showToast]);

  const handleResetToDefault = useCallback(async () => {
    await AICache.clear();
    const { preseededCourses } = await import('../data/seedData');
    updateCourses(() => preseededCourses);
    showToast('Factory reset successful.', 'success');
  }, [updateCourses, showToast]);

  const handlePublishToLibrary = useCallback(
    async (item: LibraryItem) => {
      try {
        await saveToLibrary(item);
        const updatedLibrary = await fetchLibrary();
        setLibraryItems(updatedLibrary);
        showToast(`"${item.title}" added to Global library.`, 'success');
      } catch (e) {
        showToast('Library publication failed.', 'error');
      }
    },
    [showToast]
  );

  const handleImportFromLibrary = useCallback(
    async (item: LibraryItem, targetCourseId?: string) => {
      if (item.type === 'course') {
        handleImportCourses([item.data as Course], new Map());
      } else if (item.type === 'topic' && targetCourseId) {
        handleImportTopic(targetCourseId, regenerateTopicIds(item.data as Topic));
      }
    },
    [handleImportCourses, handleImportTopic]
  );

  const handleDeleteFromLibrary = useCallback(
    async (id: string) => {
      try {
        await deleteFromLibrary(id);
        const updatedLibrary = await fetchLibrary();
        setLibraryItems(updatedLibrary);
      } catch (e) {
        showToast('Failed to remove from library.', 'error');
      }
    },
    [showToast]
  );

  return {
    courses,
    cacheScope,
    updateCourses,
    persistNow,
    stashPendingDraft,
    foreignDrafts,
    announceDraftChanges,
    savedDrafts,
    storageStatus,
    libraryRevision,
    libraryItems,
    discoveredDocs,
    isReady,
    isDiscoveryInProgress,
    importDiscoveredDocs,
    loadCourseLibrary,
    addShippedCourses,
    handleCreateCourse,
    handleCreateTopic,
    handleCreateTopicWithContent,
    handleCreateSubTopic,
    handleAddDotPoints,
    handleUpdateFocusAreas,
    handleGeneratePrompt,
    confirmRename,
    confirmDelete,
    handleUpdateOutcomes,
    handleSetCourseStatus,
    handleSampleAnswerGenerated,
    handleUpdateSampleAnswer,
    handleDeleteSampleAnswer,
    scheduleQuestionShare,
    handleImportCourses,
    handleImportTopic,
    handleClearAllData,
    handleResetToDefault,
    handlePublishToLibrary,
    handleImportFromLibrary,
    handleDeleteFromLibrary,
    handleMoveTopic,
  };
};
