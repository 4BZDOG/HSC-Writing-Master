import React, { useState, useMemo, useEffect, useRef } from 'react';
import type { ShowToast, ToastType } from '../../hooks/useToast';
import { createPortal } from 'react-dom';
import type { Updater } from 'use-immer';
import {
  Course,
  Topic,
  DotPoint,
  Prompt,
  StatePath,
  CommandTermInfo,
  CourseOutcome,
  SampleAnswer,
} from '../../types';
import { outcomesForYear, yearOfTopic } from '../../utils/syllabusYear';
import {
  getFocusAreas,
  mergeOrAddTopic,
  reconcileImportedTopicIds,
} from '../../utils/dataManagerUtils';
import type { QuestionBaseline } from '../../utils/auditImportPayload';
import {
  auditQuestionBaseline,
  buildAuditExportPayload,
  reviewQuestion,
} from '../../utils/auditExportPayload';
import { mergeAuditTopics } from './contentAudit/mergeAuditTopics';
import { clearQuestionsInScopeDraft } from '../../utils/stateUtils';
import {
  TreeNode,
  VisibilityFilter,
  AUDIT_FILTERS,
  buildAuditTree,
  countFilterMatches,
  matchesFilter,
  hasSamplesToRecalibrate,
} from './contentAudit/auditModel';
import {
  type FixKind,
  type FixTotals,
  aiCallsFor,
  applyText,
  describeFixes,
  fixesSomething,
  hasRules,
  planFix,
  sortRepair,
  totalFixes,
} from './contentAudit/repairPlan';
import {
  type Suggestion,
  type SuggestionText,
  isCurrent,
  keepWording,
  readSuggestions,
  textOf,
  writeSuggestions,
} from './contentAudit/suggestions';
import ActionBar from './contentAudit/ActionBar';
import PublicationDialog from './contentAudit/PublicationDialog';
import { prepareRollbackRefresh, type PublicationBatch } from '../../services/adminPublishService';
import QuestionPanel from './contentAudit/QuestionPanel';
import { STUDIO_SECONDARY } from './contentAudit/studioButtons';
import { FilterRow } from './contentAudit/AuditPieces';
import AuditTreeRow, { INDENT_STEP, TreeColumnHeader } from './contentAudit/AuditTreeRow';
import TopicImportModal from '../TopicImportModal';
import ConfirmationModal from '../ConfirmationModal';
import { BatchTask, BatchFatalError } from '../../utils/batchProcessor';
import { useBatchRun } from '../../hooks/useBatchRun';
import { setBatchModelOverride } from '../../services/aiConfig';
import {
  type QuestionInCourse,
  generateNewPrompt,
  generateSampleAnswer,
  repairQuestion,
  evaluateAnswer,
  screenContentQuality,
} from '../../services/geminiService';
import {
  getCommandTermsForMarks,
  extractCommandVerb,
  getPromptTermInfo,
} from '../../data/commandTerms';
import { promptBandForMark } from '../../utils/guideBands';
import { isCurriculumRemote } from '../../services/curriculumService';
import {
  savePromptContribution,
  saveSampleAnswerContribution,
} from '../../services/contributionService';
import { TOOL_CLOSE, TOOL_HEAD, TOOL_RAIL, TOOL_WELL } from '../../utils/adminChrome';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useScrollLock } from '../../hooks/useScrollLock';
import {
  ChevronRight,
  ChevronDown,
  CheckSquare,
  X,
  Filter,
  Search,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';

// --- Types ---

/**
 * A question the studio repaired locally and has not yet pushed to the shared
 * library. `label` is carried so the sync log can name it even if the question
 * has since been reworded.
 */
interface TouchedPrompt {
  promptAppId: string;
  dotPointAppId: string;
  label: string;
}

/**
 * How much longer a run has, from how long it has taken so far.
 *
 * Two hundred questions is upwards of ten minutes — long enough that the honest
 * question is "can I go and do something else", and a bar creeping along
 * answers it only by being watched. Two tasks in is enough for the average to
 * mean something; before that the figure would swing between wild numbers on
 * every update, which is worse than saying nothing.
 */
export const estimateRemaining = (
  elapsedMs: number,
  done: number,
  total: number
): string | null => {
  const left = total - done;
  if (done < 2 || left <= 0 || elapsedMs <= 0) return null;
  const seconds = Math.round((elapsedMs / done / 1000) * left);
  if (seconds < 90) return `~${Math.max(5, Math.round(seconds / 5) * 5)}s left`;
  return `~${Math.round(seconds / 60)} min left`;
};

/** Questions worked on at once. Each has its own calls, so they do not wait on each other. */
const RUN_CONCURRENCY = 3;

/** Past this many AI calls a run says what it costs and asks first. */
const ASK_FIRST_ABOVE = 100;

const OUTBOX_STORAGE_KEY = 'hsc.contentAudit.syncOutbox.v1';

/**
 * The one toast slot every per-step notice from a batch run shares, so a run
 * reports its progress in place rather than as a queue of hundreds. See the
 * effect that raises them, and `ShowToast`'s own note.
 */
const AUDIT_STEP_TOAST_SLOT = 'audit-batch-step';

/**
 * Read/write helpers for the repair outbox. Both swallow storage failures: a
 * browser with storage disabled must still be able to run the studio, it just
 * loses the across-reload half of the guarantee. Anything unreadable is
 * discarded rather than crashing the modal on open.
 */
const readOutbox = (): TouchedPrompt[] => {
  try {
    const raw = window.localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is TouchedPrompt =>
        !!e &&
        typeof e === 'object' &&
        typeof (e as TouchedPrompt).promptAppId === 'string' &&
        typeof (e as TouchedPrompt).dotPointAppId === 'string'
    );
  } catch {
    return [];
  }
};

const writeOutbox = (entries: TouchedPrompt[]): void => {
  try {
    if (entries.length === 0) window.localStorage.removeItem(OUTBOX_STORAGE_KEY);
    else window.localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* storage unavailable — the in-memory outbox still works for this session */
  }
};

interface ContentAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  courses: Course[];
  libraryRevision?: number | null;
  updateCourses: Updater<Course[]>;
  showToast: ShowToast;
  /**
   * Bring the studio back to the front. Offered on the toast that follows
   * closing it mid-run, and on the one that reports the run finished, because
   * both are the moment someone wants to look at it again — and while a run is
   * in flight the studio is also the only place to stop it.
   */
  onReopen?: () => void;
  /**
   * Told whenever a run starts or ends, so the surface that mounts this studio
   * can keep it mounted while one is in flight. Closing the studio unmounts it
   * otherwise, and `useBatchRun` aborts the run it owns on unmount — so
   * without this, "close during a run" would silently mean "cancel the run".
   */
  onRunStateChange?: (running: boolean) => void;
}

/** NESA's own questions are not scored: they are what the standard was read from. */
const isCheckable = (n: TreeNode) => n.type === 'prompt' && !(n.dataRef as Prompt).isPastHSC;

const ContentAuditStudio: React.FC<ContentAuditModalProps> = ({
  isOpen,
  onClose,
  courses,
  libraryRevision,
  updateCourses,
  showToast,
  onReopen,
  onRunStateChange,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [collapsedResultIds, setCollapsedResultIds] = useState<Set<string>>(new Set());
  // Course id an "Import JSON…" click will import a topic into — set only
  // while that nested TopicImportModal is open.
  const [importCourseId, setImportCourseId] = useState<string | null>(null);
  const [publication, setPublication] = useState<{
    courseId: string;
    courseName: string;
    topics?: Topic[];
    exportRevision?: number;
    questionBaseline?: QuestionBaseline;
  } | null>(null);
  // Set while the "Clear Questions" confirmation is open, so the destructive
  // action never fires without the shared ConfirmationModal in between.
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  /**
   * The run lifecycle lives in `useBatchRun`, shared with the
   * starter-questions step. The two surfaces had each written their own, and
   * the other one's version could never report a stopped run as ended — see
   * the hook's own note.
   */
  const { progress, isRunning: isProcessing, isStopping, run: runBatch, stop } = useBatchRun();
  // 'default' = the app's per-role engine selection; otherwise an AI_MODELS
  // id that every call in the batch is routed to.
  const [batchEngine, setBatchEngine] = useState<string>('default');

  // Prompts changed by batch runs but not yet pushed to the shared Supabase
  // library. Repairs land in local IndexedDB first (updateCourses); in remote
  // mode the admin then syncs them through contributionService as `pending`
  // contributions. A directly published import bypasses this queue.
  // Keyed by prompt app-id so repeated repairs to one prompt dedupe.
  const touchedRef = useRef<Map<string, TouchedPrompt>>(new Map());
  const [pendingSyncCount, setPendingSyncCount] = useState(0);

  /**
   * The outbox survives a reload.
   *
   * It used to live only in this ref, so an admin who repaired fifty questions
   * and then refreshed — or closed the tab, or lost the container — lost the
   * queue with no warning and no way to tell which repairs had never reached
   * the library. The repairs themselves were safe in IndexedDB; only the record
   * of what still needed pushing was gone, which is the part that cannot be
   * reconstructed by looking at the data.
   */
  const persistOutbox = () => {
    setPendingSyncCount(touchedRef.current.size);
    writeOutbox(Array.from(touchedRef.current.values()));
  };

  const recordTouches = (nodes: TreeNode[]) => {
    nodes.forEach(({ path, label }) => {
      if (path.promptId && path.dotPointId)
        touchedRef.current.set(path.promptId, {
          promptAppId: path.promptId,
          dotPointAppId: path.dotPointId,
          label,
        });
    });
    persistOutbox();
  };

  const recordTouch = (promptAppId: string, dotPointAppId: string, label: string) => {
    touchedRef.current.set(promptAppId, { promptAppId, dotPointAppId, label });
    persistOutbox();
  };

  // Changes to words already in the library, waiting to be read. See `suggestions.ts`.
  const [suggestions, setSuggestions] = useState(
    () => new Map(readSuggestions().map((s) => [s.promptId, s]))
  );
  const suggestionsRef = useRef(suggestions);
  const changeSuggestions = (change: (all: Map<string, Suggestion>) => void) => {
    const next = new Map(suggestionsRef.current);
    change(next);
    suggestionsRef.current = next;
    writeSuggestions(next.values());
    setSuggestions(next);
  };
  // Bumped when a curator keeps a question's wording, which no change to the library records.
  const [keptVersion, setKeptVersion] = useState(0);

  // The question in the side panel, and what is running for it alone.
  const [openId, setOpenId] = useState<string | null>(null);
  // Counts the times the keyboard asked for the panel, open or not, so each one moves the focus.
  const [panelFocus, setPanelFocus] = useState(0);
  const [single, setSingle] = useState<'fix' | 'check' | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [isAcceptAllOpen, setIsAcceptAllOpen] = useState(false);
  // A run big enough to ask about first.
  const [bigRun, setBigRun] = useState<{ only: FixKind | null; totals: FixTotals } | null>(null);
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<VisibilityFilter>(null);

  // One piece of work at a time, so a single repair and a run never share the engine choice.
  const busyNow = isProcessing || single !== null;

  // When the run in flight started, for the estimate in the progress row.
  // A ref rather than state: nothing should re-render because the clock moved,
  // only because a task finished.
  const runStartedAtRef = useRef<number | null>(null);

  /**
   * The live library, for tasks that run long after they were built.
   *
   * A batch task captured `courses` and its own `node.dataRef` at assembly
   * time, then ran minutes later against whatever the AI returned in between —
   * so under Fix the sample-answer task drafted from a copy of the
   * question that predated the marking guide the same run had just written for
   * it. Tasks resolve their question through this ref at action time instead,
   * which also lets them stop cleanly when the question was deleted mid-run.
   */
  const coursesRef = useRef(courses);
  coursesRef.current = courses;

  /**
   * The studio can be left while a run is in flight, and the run carries on.
   *
   * It could not before, and the reason was sound as far as it went: closing
   * walked away from a batch that kept spending AI quota and writing to the
   * library with its progress log and its Stop control gone from the screen.
   * The answer to that is not to hold someone on a screen for ten minutes —
   * it is to keep telling them what is happening and to leave a way back, so
   * closing now raises a notice per completed step and every one of those
   * notices, plus this one, carries a control that reopens the studio.
   *
   * `onRunStateChange` is the other half: the surface that mounts this studio
   * unmounts it on close, and `useBatchRun` aborts on unmount, so without
   * being told a run is in flight "close" would quietly mean "cancel".
   */
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const reopenAction = onReopen ? { label: 'Open studio', onClick: onReopen } : undefined;
  // Read from a ref where it is needed after an await: a batch summary lands
  // minutes after the handler that started it was created.
  const reopenActionRef = useRef(reopenAction);
  reopenActionRef.current = reopenAction;

  const handleCloseStudio = React.useCallback(() => {
    if (isProcessing && progress) {
      const done = progress.completed + progress.failed;
      /**
       * Plain, for the same reason the step notices are.
       *
       * This was the first thing raised after leaving, and carrying the reopen
       * control gave it fourteen seconds and a place at the front of the
       * queue — so it sat on screen while the whole run went past behind it
       * and not one step notice was ever shown. The offer belongs on the
       * notice that ENDS the run, where there is no stream to starve; getting
       * back before then is what the Admin tools menu is for, and it reopens
       * this same studio with the run still in it.
       */
      showToast(
        `Batch still running — ${done} of ${progress.total} done. It carries on in the background, and each step reports here.`,
        'info'
      );
    }
    onClose();
  }, [isProcessing, progress, showToast, onClose]);

  useEscapeKey(isOpen, handleCloseStudio);
  useScrollLock(isOpen);

  useEffect(() => {
    onRunStateChange?.(isProcessing);
  }, [isProcessing, onRunStateChange]);

  // A studio torn down for good (the admin signs out mid-run) must not leave
  // the mount condition stuck on "running".
  useEffect(() => () => onRunStateChange?.(false), [onRunStateChange]);

  /**
   * Filtering the tree walks every node and lowercases every label; at ~1,500
   * nodes that is enough to make each keystroke in the search box feel like it
   * lands late. Deferring the query lets React paint the typed character first
   * and re-filter behind it.
   */
  const deferredSearchQuery = React.useDeferredValue(searchQuery);

  const treeData = useMemo(
    () => buildAuditTree(courses),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see `keptVersion`
    [courses, keptVersion]
  );

  const flatMap = useMemo(() => {
    const map = new Map<string, TreeNode>();
    const traverse = (nodes: TreeNode[]) => {
      nodes.forEach((n) => {
        map.set(n.id, n);
        if (n.children) traverse(n.children);
      });
    };
    traverse(treeData);
    return map;
  }, [treeData]);

  // For a task that runs long after it was built: the row as it stands then.
  const flatMapRef = useRef(flatMap);
  flatMapRef.current = flatMap;

  /**
   * The chip counts, derived from the one filter registry rather than from a
   * second hand-written copy of every predicate. The old block listed eleven
   * `if`s that had to be kept in step with `filterNode` and `handleSmartSelect`
   * by hand, and were not.
   */
  const counts = useMemo(() => countFilterMatches(flatMap.values()), [flatMap]);

  const waiting = useMemo(
    () =>
      [...suggestions.values()].filter((s) => {
        const prompt = flatMap.get(s.promptId)?.dataRef as Prompt | undefined;
        return !!prompt && isCurrent(s, prompt);
      }),
    [suggestions, flatMap]
  );

  /** Everything a run over the selection would do, so the bar can say it before it is pressed. */
  const { fixes, checks, remarks } = useMemo(() => {
    const waitingIds = new Set(waiting.map((s) => s.promptId));
    const nodes = [...selectedIds].map((id) => flatMap.get(id)).filter((n): n is TreeNode => !!n);
    return {
      fixes: totalFixes(nodes.map((n) => planFix(n, null, waitingIds.has(n.id)))),
      checks: nodes.filter(isCheckable).length,
      remarks: nodes
        .filter(hasSamplesToRecalibrate)
        .reduce((sum, n) => sum + ((n.dataRef as Prompt).sampleAnswers?.length ?? 0), 0),
    };
  }, [selectedIds, flatMap, waiting]);

  /**
   * What is selected, in the words a teacher would use: 47 rows could be one
   * course, or eleven dot points, or forty-seven questions. Coarsest level
   * first, naming only the levels actually in the selection.
   */
  const selectionSummary = useMemo(() => {
    const tally: Record<string, number> = {};
    selectedIds.forEach((id) => {
      const node = flatMap.get(id);
      if (node) tally[node.type] = (tally[node.type] ?? 0) + 1;
    });
    const say = (type: string, one: string, many: string) => {
      const n = tally[type] ?? 0;
      return n > 0 ? `${n} ${n === 1 ? one : many}` : null;
    };
    // Sub-topics are deliberately absent: they are always carried along by the
    // topic that cascaded into them, so naming them adds a number nobody
    // chose. The two coarsest levels present say what the scope is, and the
    // question count says how much AI work it is — which is the pair that
    // actually decides whether a run is a minute or an hour. Anything more and
    // this is a list of five figures joined by dots, which §5 of DesignSpec
    // says to write as words rather than as a longer meta line.
    const scope = [
      say('faculty', 'faculty', 'faculties'),
      say('course', 'course', 'courses'),
      say('topic', 'topic', 'topics'),
      say('dotPoint', 'dot point', 'dot points'),
    ].filter(Boolean) as string[];
    const questions = say('prompt', 'question', 'questions');
    return [...scope.slice(0, 2), ...(questions ? [questions] : [])].join(' · ');
  }, [selectedIds, flatMap]);

  // A filtered selection can contain a parent without all of its children.
  // Whole-branch actions must never silently include those unchecked rows.
  const { selectedCourse, wholeRoots, hasExportRows, selectedQuestionCount } = useMemo(() => {
    const nodes = [...selectedIds].map((id) => flatMap.get(id)).filter((n): n is TreeNode => !!n);
    const ids = new Set(nodes.map((n) => n.path.courseId));
    const courseId = nodes[0]?.path.courseId;
    const selectedCourse = ids.size === 1 && courseId ? flatMap.get(courseId) : undefined;
    const roots = nodes.filter((n) => !n.parentId || !selectedIds.has(n.parentId));
    const complete = (n: TreeNode): boolean =>
      selectedIds.has(n.id) && (n.children ?? []).every(complete);
    return {
      selectedCourse,
      wholeRoots: roots.every(complete) ? roots : [],
      selectedQuestionCount: nodes.filter((node) => node.type === 'prompt').length,
      hasExportRows: nodes.some((n) => n.type !== 'course' && !n.children?.length),
    };
  }, [selectedIds, flatMap]);

  const root = wholeRoots.length === 1 ? wholeRoots[0] : null;
  const exportTarget = root?.type === 'course' || root?.type === 'topic' ? root : null;
  const gapCount = selectedCourse
    ? selectedCourse.stats.totalDotPoints - selectedCourse.stats.coveredDotPoints
    : 0;

  // Admins can see past papers that students cannot. Offer a second gap
  // count only when the course actually contains past-paper-only points.
  const practiceGapCount = useMemo(() => {
    if (!selectedCourse) return 0;
    let count = 0;
    const visit = (node: TreeNode) => {
      if (node.type === 'dotPoint') {
        if (!node.children?.some((child) => !(child.dataRef as Prompt).isPastHSC)) count++;
      } else node.children?.forEach(visit);
    };
    visit(selectedCourse);
    return count;
  }, [selectedCourse]);

  const handleExportJson = (mode: 'whole' | 'selected' | 'noQuestions' | 'noPracticeQuestions') => {
    if (!selectedCourse || (mode === 'whole' && !exportTarget)) return;
    const dataToExport = buildAuditExportPayload(
      selectedCourse.dataRef as Course,
      mode === 'whole' || mode === 'selected' ? selectedIds : mode
    );

    if (dataToExport.length === 0) {
      showToast('Nothing to export. Widen the filters, or select some items first.', 'info');
      return;
    }

    // Filename convention matches the Data Manager's Export flow
    // (components/dataManager/ExportFlow.tsx) so exports look consistent
    // wherever a teacher makes them.
    const now = new Date();
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = now.getFullYear();
    const dateStr = `${day}${month}${year}`;
    const sanitize = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '');

    const exportedCourse = dataToExport[0];
    const courseName = sanitize(exportedCourse.name);
    const suffix =
      mode === 'whole'
        ? ''
        : mode === 'selected'
          ? 'Selected'
          : mode === 'noQuestions'
            ? 'NoQuestions'
            : 'NoPracticeQuestions';
    const filename =
      exportedCourse.topics.length === 1
        ? `${courseName}${sanitize(exportedCourse.topics[0].name)}${suffix}${dateStr}`
        : `${courseName}${suffix}${dateStr}`;

    const points = exportedCourse.topics.flatMap((topic) =>
      topic.subTopics.flatMap((subTopic) => subTopic.dotPoints)
    );
    const questionCount = points.reduce((count, point) => count + point.prompts.length, 0);
    const scope =
      mode === 'noQuestions'
        ? 'Course-wide gap list of empty dot points'
        : mode === 'noPracticeQuestions'
          ? 'Course-wide gap list of empty and past-paper-only dot points'
          : mode === 'selected'
            ? 'Checked rows and questions'
            : 'Complete course or topic selection';

    // Keep metadata on the course so existing Course[] consumers still work.
    const dataStr = JSON.stringify(
      [
        {
          ...exportedCourse,
          ...(libraryRevision == null ? {} : { studioRevision: libraryRevision }),
          ...(isCurriculumRemote()
            ? {
                studioQuestionBaseline: auditQuestionBaseline(
                  selectedCourse.dataRef as Course,
                  exportedCourse
                ),
              }
            : {}),
          studioExport: {
            scope,
            dotPointsInFile: points.length,
            questionsInFile: questionCount,
            scopeNote:
              'Counts describe the original download. Other questions may exist in the course.',
          },
        },
      ],
      null,
      mode === 'whole' ? 2 : undefined
    );
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(
      `Exported ${questionCount} ${questionCount === 1 ? 'question' : 'questions'} across ${points.length} ${points.length === 1 ? 'dot point' : 'dot points'} to ${filename}.json`,
      'success'
    );
  };

  const importTargetCourse = useMemo(
    () => courses.find((c) => c.id === importCourseId) ?? null,
    [courses, importCourseId]
  );

  // Faculties resolve to their courses. Individual prompts have no clear scope.
  const clearTargets = useMemo(
    () =>
      wholeRoots
        .flatMap((n) => (n.type === 'faculty' ? (n.children ?? []) : [n]))
        .filter((n) => n.type !== 'prompt'),
    [wholeRoots]
  );

  // Live count of questions the current selection would delete — computed
  // from the same per-node `stats.questions` totals the tree rows already
  // show, so it always matches what's on screen before anything is cleared.
  const clearQuestionsCount = useMemo(
    () => clearTargets.reduce((sum, n) => sum + n.stats.questions, 0),
    [clearTargets]
  );

  const clearQuestionsMessage = useMemo(() => {
    if (clearTargets.length === 0) return '';
    const qWord = clearQuestionsCount === 1 ? 'question' : 'questions';
    if (clearTargets.length === 1) {
      return `Delete all ${clearQuestionsCount} ${qWord} under "${clearTargets[0].label}"? Sub-topics, dot points and the topic itself are kept — you can reimport questions into this exact structure afterward.`;
    }
    const names = clearTargets.map((n) => `"${n.label}"`).join(', ');
    return `Delete all ${clearQuestionsCount} ${qWord} across the ${clearTargets.length} selected scopes (${names})? Sub-topics, dot points and the scopes themselves are kept — you can reimport questions into this exact structure afterward.`;
  }, [clearTargets, clearQuestionsCount]);

  const handleConfirmClearQuestions = () => {
    if (clearTargets.length === 0) return;
    const total = clearQuestionsCount;

    updateCourses((draft: Course[]) => {
      clearTargets.forEach((node) => {
        clearQuestionsInScopeDraft(draft, {
          courseId: node.path.courseId!,
          type: node.type as 'course' | 'topic' | 'subTopic' | 'dotPoint',
          id: node.id,
        });
      });
    });

    showToast(
      `${total} question${total === 1 ? '' : 's'} deleted. Structure kept — you can reimport into ${clearTargets.length === 1 ? 'this topic' : 'these scopes'}.`,
      'success'
    );
    setIsClearConfirmOpen(false);
  };

  // A verified publication already has permanent IDs in the shared library.
  // Reassigning IDs or sending the rows through moderation creates duplicates.
  const handlePublished = (topics: Topic[], rowVersions?: QuestionBaseline) => {
    if (!publication) return;
    updateCourses((draft) => {
      const course = draft.find((c) => c.id === publication.courseId);
      if (!course) return;
      mergeAuditTopics(course.topics, topics);
      if (rowVersions) {
        for (const topic of course.topics) {
          for (const sub of topic.subTopics) {
            for (const point of sub.dotPoints) {
              for (const prompt of point.prompts) {
                for (const row of [prompt, ...(prompt.sampleAnswers ?? [])]) {
                  if (Object.hasOwn(rowVersions, row.id)) row.sharedUpdatedAt = rowVersions[row.id];
                }
              }
            }
          }
        }
      }
    });
    for (const topic of topics) {
      for (const sub of topic.subTopics) {
        for (const point of sub.dotPoints) {
          for (const prompt of point.prompts) touchedRef.current.delete(prompt.id);
        }
      }
    }
    persistOutbox();
    setPublication(null);
    setImportCourseId(null);
    showToast(
      `Published and verified changes to ${publication.courseName}. See Publishing history to roll back.`,
      'success'
    );
  };

  const handleRolledBack = async (batch: PublicationBatch) => {
    if (!publication) return;
    for (const change of batch.changes) {
      if (change.kind === 'prompt') touchedRef.current.delete(change.id);
    }
    persistOutbox();
    try {
      const refresh = await prepareRollbackRefresh(publication.courseId, batch.changes);
      updateCourses(refresh);
      showToast(`Rolled back changes to ${publication.courseName} for everyone.`, 'success');
    } catch {
      // The write committed. Do not offer to roll back the same batch again.
      showToast('The shared rollback succeeded. Reload to refresh the local course.', 'warning');
    }
    setPublication(null);
  };

  const handleImportTopicsConfirm = (topics: Topic[]) => {
    if (!importTargetCourse || !topics.length) return;
    const reconciled = topics.map((topic) =>
      reconcileImportedTopicIds(topic, importTargetCourse.topics)
    );
    updateCourses((draft: Course[]) => {
      const course = draft.find((c) => c.id === importTargetCourse.id);
      if (course) mergeAuditTopics(course.topics, reconciled);
    });
    // The shared library can only attach contributions to existing points.
    // Queue practice items for explicit review and sync, never auto-publish.
    if (isCurriculumRemote()) {
      for (const topic of reconciled) {
        for (const sub of topic.subTopics) {
          for (const point of sub.dotPoints) {
            if (!flatMap.has(point.id)) continue;
            for (const prompt of point.prompts) {
              const previous = flatMap.get(prompt.id)?.dataRef as Prompt | undefined;
              if (prompt.isPastHSC || previous?.isPastHSC) continue;
              touchedRef.current.set(prompt.id, {
                promptAppId: prompt.id,
                dotPointAppId: point.id,
                label: prompt.question,
              });
            }
          }
        }
      }
      persistOutbox();
    }
    showToast(
      `Imported ${topics.length} ${topics.length === 1 ? 'topic' : 'topics'} into ${importTargetCourse.name}.`,
      'success'
    );
    setImportCourseId(null);
  };

  // Bare topic files still use the shared navigator's additive import.
  const handleImportTopicConfirm = (topic: Topic) => {
    if (!importCourseId || !importTargetCourse) return;
    const topicWithNewIds = reconcileImportedTopicIds(topic, importTargetCourse.topics);
    let resultTopicName = topicWithNewIds.name;

    updateCourses((draft: Course[]) => {
      const course = draft.find((c: Course) => c.id === importCourseId);
      if (!course) return;
      resultTopicName = mergeOrAddTopic(course.topics, topicWithNewIds).name;
    });

    showToast(`Topic "${resultTopicName}" imported.`, 'success');
    setImportCourseId(null);
  };

  const filteredTreeData = useMemo(() => {
    if (!deferredSearchQuery && !activeFilter) return treeData;

    // Lowercased once rather than once per node — the old form called
    // `searchQuery.toLowerCase()` inside the comparison for all ~1,500 of them.
    const needle = deferredSearchQuery.toLowerCase();

    const filterNode = (node: TreeNode): TreeNode | null => {
      const matchesSearch = !needle || node.label.toLowerCase().includes(needle);
      const matchesGap = matchesFilter(node, activeFilter);

      // Recursive check for children
      const filteredChildren = (node.children || [])
        .map((child) => filterNode(child))
        .filter(Boolean) as TreeNode[];

      const hasVisibleChildren = filteredChildren.length > 0;

      // A node is visible if it matches both conditions OR has visible children
      if (hasVisibleChildren) {
        return { ...node, children: filteredChildren };
      }

      // Base case matches
      if (matchesSearch && matchesGap) {
        // Special case: higher level nodes only show if they match the query AND we are not filtering for a gap they can't have
        // (except for dotPoints being empty)
        if (
          node.type === 'prompt' ||
          (node.type === 'dotPoint' && activeFilter === 'emptyDotPoints')
        ) {
          return node;
        }
        // If we are searching and there's no gap filter, we show the path
        if (deferredSearchQuery && !activeFilter) return node;
      }

      return null;
    };

    return treeData.map((node) => filterNode(node)).filter(Boolean) as TreeNode[];
  }, [treeData, deferredSearchQuery, activeFilter]);

  // Show the paths to matches on a new search or filter. Folding those results
  // is independent of the expansion the admin chose for the full library.
  const isNarrowed = !!deferredSearchQuery || !!activeFilter;
  const isExpanded = React.useCallback(
    (id: string) => (isNarrowed ? !collapsedResultIds.has(id) : expandedIds.has(id)),
    [isNarrowed, collapsedResultIds, expandedIds]
  );

  const activeFilterLabel = activeFilter
    ? (AUDIT_FILTERS.find((f) => f.id === activeFilter)?.label ?? null)
    : null;

  // Keep the result tree's own children so the keyboard sees the same
  // branches as the renderer, even when a filter removes siblings.
  const filteredNodes = useMemo(
    () =>
      filteredTreeData === treeData
        ? flatMap
        : new Map(flattenAuditTree(filteredTreeData).map((node) => [node.id, node])),
    [filteredTreeData, treeData, flatMap]
  );

  // Auto-expand top-level courses once when the modal opens. Using a ref
  // (rather than "expandedIds.size === 0") means a user who deliberately
  // collapses everything stays collapsed instead of being snapped back open.
  const hasAutoExpandedRef = useRef(false);
  useEffect(() => {
    if (isOpen && !hasAutoExpandedRef.current) {
      // Faculties and the courses inside them, so the studio opens on the same
      // "every course, topics folded" view it did before faculties existed —
      // an opening screen of eight collapsed faculty bands would show a head
      // teacher nothing about their library.
      setExpandedIds(
        new Set(treeData.flatMap((f) => [f.id, ...(f.children ?? []).map((c) => c.id)]))
      );
      hasAutoExpandedRef.current = true;
    }
    // Closing mid-run is now allowed, and reopening should put the admin back
    // where they were rather than re-folding the tree under a batch they are
    // watching.
    if (!isOpen && !isProcessing) {
      hasAutoExpandedRef.current = false;
    }
  }, [isOpen, treeData]);

  useEffect(() => {
    runStartedAtRef.current = isProcessing ? Date.now() : null;
  }, [isProcessing]);

  /**
   * One notice per completed step, for a run being watched from somewhere else.
   *
   * The batch runner already writes a line for every task; while the studio is
   * on screen that line lands in the processing log, which is the right place
   * for it — a toast per step there would sit on the studio's own Stop button
   * for the length of the run (DesignSpec §5: a transient notice never sits on
   * a control). Off screen there is no log, so the same line becomes the
   * notice, with the count so far and a way back into the studio.
   *
   * Keyed on the number of tasks ACCOUNTED FOR rather than on the log, because
   * the runner republishes progress several times per task — when one starts,
   * when the guard trips, when the queue drains — and only one of those is a
   * step finishing.
   */
  const announcedStepsRef = useRef(0);
  useEffect(() => {
    if (!progress) {
      announcedStepsRef.current = 0;
      return;
    }
    const done = progress.completed + progress.failed;
    if (done <= announcedStepsRef.current) return;
    announcedStepsRef.current = done;
    if (isOpen) return;

    // The freshest log line, without the timestamp the terminal wants and
    // without the glyph the toast's own colour already carries.
    const raw = (progress.logs[0] ?? '').replace(/^\[[^\]]*\]\s*/, '');
    const type: ToastType = /⛔|✗/.test(raw) ? 'error' : /⚠/.test(raw) ? 'warning' : 'success';
    const line = raw.replace(/^[✓⛔⚠✗]\s*/, '').trim();

    /**
     * Plain, and holding one slot rather than queueing.
     *
     * Two properties of `useToast` decide this. An actionable toast gets
     * fourteen seconds instead of five and is protected from being dropped
     * when the queue is full — right for an offer, wrong for a notice arriving
     * every second or two, and the first version put the reopen control here
     * and watched one step notice hold the screen while the rest of the run
     * went past behind it. And the queue holds four: a stream this fast fills
     * it, starves everything else the app has to say for the length of the
     * run, and still shows the reader only every third step or so.
     *
     * `AUDIT_STEP_TOAST_SLOT` makes each step update the same notice instead,
     * under a countdown that keeps running — so the reader sees the latest
     * step, the notice goes away when the run does, and nothing else is
     * crowded out. The way back rides on the notice that ENDS the run.
     */
    showToast(
      `${line || 'Step complete'} (${done} of ${progress.total})`,
      type,
      undefined,
      AUDIT_STEP_TOAST_SLOT
    );
  }, [progress, isOpen, showToast]);

  /**
   * Restore the repair outbox when the studio opens, dropping anything whose
   * question is no longer in the library — a stale entry could otherwise sit in
   * the queue forever, failing every sync with "Prompt no longer exists
   * locally" and never clearing, because only a SUCCESSFUL push removes one.
   */
  useEffect(() => {
    if (!isOpen || touchedRef.current.size > 0) return;
    const restored = readOutbox().filter((entry) => flatMap.has(entry.promptAppId));
    if (restored.length === 0) {
      if (readOutbox().length > 0) writeOutbox([]);
      return;
    }
    touchedRef.current = new Map(restored.map((entry) => [entry.promptAppId, entry]));
    setPendingSyncCount(touchedRef.current.size);
    writeOutbox(restored);
  }, [isOpen, flatMap]);

  /**
   * Forget selected ids whose nodes are gone.
   *
   * Every consumer of the selection already skips a missing node, so nothing
   * misfired — but `selectedIds.size` is on screen as the big figure in the
   * footer, and after "Clear Questions" removed 40 questions it still counted
   * them. The set only ever shrinks here, so a live node's selection is never
   * disturbed.
   */
  useEffect(() => {
    setSelectedIds((current) => {
      if (current.size === 0) return current;
      const live = new Set([...current].filter((id) => flatMap.has(id)));
      return live.size === current.size ? current : live;
    });
  }, [flatMap]);

  /**
   * The rows on screen, top to bottom, so a shift-click knows what lies
   * between two ticks. Read through a ref by `toggleSelect`, which must keep
   * one identity for the life of the studio — it is passed to 1,500 memoised
   * rows, and a callback rebuilt whenever a branch opens would re-render every
   * one of them.
   */
  const visibleOrder = useMemo(() => {
    const order: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      nodes.forEach((n) => {
        order.push(n.id);
        if (n.children && isExpanded(n.id)) walk(n.children);
      });
    };
    walk(filteredTreeData);
    return order;
  }, [filteredTreeData, isExpanded]);

  const visibleOrderRef = useRef(visibleOrder);
  visibleOrderRef.current = visibleOrder;

  // Where the last plain tick landed. A shift-click reaches back to it.
  const selectionAnchorRef = useRef<string | null>(null);

  const toggleSelect = React.useCallback(
    (id: string, checked: boolean, extend = false) => {
      if (isProcessing) return;
      const node = filteredNodes.get(id);
      if (!node) return;

      const cascade = (into: Set<string>, n: TreeNode, isChecked: boolean) => {
        if (isChecked) into.add(n.id);
        else into.delete(n.id);
        if (n.children) n.children.forEach((c) => cascade(into, c, isChecked));
      };

      /**
       * Shift-clicking a second row takes everything on screen between it and
       * the last row ticked. Selecting a topic's worth of questions used to be
       * one click per row, and the studio's whole job is running one action
       * over a lot of content at once.
       *
       * It only ever ADDS. File managers move the anchor's meaning around on a
       * shift-click, and getting that subtly wrong here deselects work an admin
       * has spent minutes assembling; extending a selection is the useful half
       * and it cannot lose anything. The anchor stays put, so a second
       * shift-click reaches from the same place.
       */
      const anchor = selectionAnchorRef.current;
      if (extend && anchor && anchor !== id) {
        const order = visibleOrderRef.current;
        const from = order.indexOf(anchor);
        const to = order.indexOf(id);
        if (from !== -1 && to !== -1) {
          const [lo, hi] = from < to ? [from, to] : [to, from];
          setSelectedIds((current) => {
            const newSelected = new Set(current);
            order.slice(lo, hi + 1).forEach((rowId) => {
              const rowNode = filteredNodes.get(rowId);
              if (rowNode) cascade(newSelected, rowNode, true);
            });
            return newSelected;
          });
          return;
        }
      }

      selectionAnchorRef.current = id;
      setSelectedIds((current) => {
        const newSelected = new Set(current);
        cascade(newSelected, node, checked);
        return newSelected;
      });
    },
    [filteredNodes, isProcessing]
  );

  const toggleExpand = React.useCallback(
    (id: string) => {
      const setBranchIds = isNarrowed ? setCollapsedResultIds : setExpandedIds;
      setBranchIds((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [isNarrowed]
  );

  const expandAll = () => {
    if (isNarrowed) setCollapsedResultIds(new Set());
    else setExpandedIds(new Set(flatMap.keys()));
  };

  const collapseAll = () => {
    if (isNarrowed) setCollapsedResultIds(new Set(filteredNodes.keys()));
    else setExpandedIds(new Set());
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleFilterToggle = (criteria: VisibilityFilter) => {
    setCollapsedResultIds(new Set());
    setActiveFilter((current) => (current === criteria ? null : criteria));
  };

  /** Back to the whole library: no search, no filter. */
  const resetNarrowing = () => {
    setCollapsedResultIds(new Set());
    setSearchQuery('');
    setActiveFilter(null);
  };

  // Select the matches themselves, including those in collapsed branches.
  // The ancestor rows that lead to a match are only there for navigation.
  const filteredMatches = useMemo(() => {
    const ids = new Set<string>();
    if (!isNarrowed) return ids;
    const needle = deferredSearchQuery.toLowerCase();
    for (const node of filteredNodes.values()) {
      if (matchesFilter(node, activeFilter) && node.label.toLowerCase().includes(needle))
        ids.add(node.id);
    }
    return ids;
  }, [filteredNodes, isNarrowed, activeFilter, deferredSearchQuery]);

  // The hook holds the controller and clears `isProcessing` only when the
  // runner returns, so a task still in flight cannot land after the UI has
  // claimed the run stopped.
  const handleStop = () => {
    stop();
    showToast('Stopping… waiting for the current task to finish.', 'info');
  };

  /** Shows a question in the side panel. The rows hold this, so it keeps one identity. */
  const openQuestion = React.useCallback((id: string, focus = false) => {
    if (focus) setPanelFocus((n) => n + 1);
    setPanelError(null);
    setOpenId(id);
  }, []);

  // --- The work ----------------------------------------------------------

  const findPromptIn = (courses: Course[], path: StatePath) =>
    courses
      .find((c) => c.id === path.courseId)
      ?.topics.find((t) => t.id === path.topicId)
      ?.subTopics.find((st) => st.id === path.subTopicId)
      ?.dotPoints.find((dp) => dp.id === path.dotPointId)
      ?.prompts.find((p) => p.id === path.promptId);

  /**
   * The outcomes an AI may link a question to, for a question anywhere in the
   * tree. An audit run walks a whole course, so it crosses both years in one
   * pass — `course.outcomes` would offer HSC outcomes to a Year 11 question and
   * write the link without anyone reviewing it.
   */
  const outcomesForNode = (course: Course, path: StatePath): CourseOutcome[] =>
    outcomesForYear(course, yearOfTopic(course.topics.find((t) => t.id === path.topicId)));

  const courseOf = (path: StatePath): Course => {
    const course = coursesRef.current.find((c) => c.id === path.courseId);
    if (!course) throw new Error('The course was deleted before this task ran.');
    return course;
  };

  /** The row as it stands now. A run takes minutes, and rewrites the library as it goes. */
  const liveNode = (id: string): TreeNode => {
    const node = flatMapRef.current.get(id);
    if (!node) throw new Error('The question was deleted before this task ran.');
    return node;
  };

  /** Changes one question, and queues it to be shared. */
  const savePrompt = (path: StatePath, label: string, change: (prompt: Prompt) => void) => {
    updateCourses((draft) => {
      const prompt = findPromptIn(draft, path);
      if (prompt) change(prompt);
    });
    if (path.promptId && path.dotPointId) recordTouch(path.promptId, path.dotPointId, label);
  };

  /** A question with the course and the syllabus around it, as the AI is told it. */
  const inCourse = (node: TreeNode, prompt: Prompt): QuestionInCourse => {
    const course = courseOf(node.path);
    const topic = course.topics.find((t) => t.id === node.path.topicId);
    const subTopic = topic?.subTopics.find((st) => st.id === node.path.subTopicId);
    const dotPoint = subTopic?.dotPoints.find((dp) => dp.id === node.path.dotPointId);
    return {
      prompt,
      courseName: course.name,
      syllabus: {
        topicName: topic?.name,
        subTopicName: subTopic?.name,
        dotPoint: dotPoint?.description,
        focusAreas: getFocusAreas(dotPoint),
        outcomeTexts: (prompt.linkedOutcomes ?? [])
          .map((code) => course.outcomes.find((o) => o.code === code))
          .filter((o): o is CourseOutcome => !!o)
          .map((o) => `${o.code}: ${o.description}`),
      },
    };
  };

  /** What a run proposed, and what it read and would not change, for its closing notice. */
  const tallyRef = useRef({ proposed: 0, unchanged: 0 });

  const propose = (suggestion: Suggestion) => {
    changeSuggestions((all) => all.set(suggestion.promptId, suggestion));
    tallyRef.current.proposed++;
  };

  const isWaiting = (prompt: Prompt): boolean => {
    const suggestion = suggestionsRef.current.get(prompt.id);
    return !!suggestion && isCurrent(suggestion, prompt);
  };

  /**
   * Everything one question needs, in order: what a rule can mend, then one AI call for the
   * rest, then a sample answer for the question as it now stands. What it needs is worked out
   * again here, so a retry does only what is still to do.
   */
  const fixQuestion = async (id: string, only: FixKind | null, watched = false): Promise<void> => {
    const node = liveNode(id);
    let prompt = node.dataRef as Prompt;
    const plan = planFix(node, only, isWaiting(prompt));
    const save = (change: Partial<Prompt>) => {
      if (Object.keys(change).length === 0) return;
      prompt = { ...prompt, ...change };
      savePrompt(node.path, prompt.question, (p) => Object.assign(p, change));
    };

    save(plan.rules);
    if (plan.parts.length > 0) {
      const course = courseOf(node.path);
      const repair = await repairQuestion(
        inCourse(node, plan.retag ? { ...prompt, verb: plan.retag } : prompt),
        plan.parts,
        plan.faults,
        outcomesForNode(course, node.path),
        { watched }
      );
      const { save: gaps, suggestion } = sortRepair(prompt, plan, repair, node.dotPointText);
      save(gaps);
      if (suggestion) propose(suggestion);
      else if (plan.parts.includes('wording')) tallyRef.current.unchanged++;
      if (repair.linkedOutcomes?.length === 0)
        throw new Error('The AI did not choose an outcome the course has.');
    } else if (plan.retag) {
      proposeTag(prompt, plan.retag);
    }
    if (plan.sample) {
      // The dot point goes with it, so the answer is built on the syllabus's own terms.
      const answer = await generateSampleAnswer(prompt, prompt.totalMarks, [], {
        dotPoint: node.dotPointText,
      });
      savePrompt(node.path, prompt.question, (p) => {
        p.sampleAnswers = [...(p.sampleAnswers ?? []), answer];
      });
    }
  };

  /** A tag that names a different verb from the question's own needs no AI, only a decision. */
  const proposeTag = (prompt: Prompt, verb: SuggestionText['verb']) =>
    propose({
      promptId: prompt.id,
      before: textOf(prompt),
      after: { verb },
      reasons: [],
      remaining: [],
    });

  /** Scores one question against the question standard, and keeps what the check said. */
  const checkQuestion = async (id: string, watched = false): Promise<void> => {
    const node = liveNode(id);
    const prompt = node.dataRef as Prompt;
    const quality = await screenContentQuality(inCourse(node, prompt), { watched });
    // It answers nothing when the call failed, which must not pass for a question that was read.
    if (!quality) throw new Error('The check returned no score.');
    savePrompt(node.path, prompt.question, (p) => {
      p.qualityScore = quality.score;
      p.qualityNotes = quality.notes;
    });
  };

  const makeQuestionTask = (node: TreeNode): BatchTask<void> => ({
    id: `q-${node.id}`,
    description: `Writing a question: ${node.label.slice(0, 60)}`,
    action: async () => {
      const path = node.path;
      const course = coursesRef.current.find((c) => c.id === path.courseId);
      const topic = course?.topics.find((t) => t.id === path.topicId);
      if (!course || !topic) throw new Error('The topic was deleted before this task ran.');

      const dp = node.dataRef as DotPoint;
      const syllabusVerbInfo = extractCommandVerb(dp.description);
      let targetMarks = 5;
      let verbsToUse: CommandTermInfo[] = [];

      if (syllabusVerbInfo) {
        const maxTier = syllabusVerbInfo.tier;
        const tierRanges: Record<number, [number, number]> = {
          1: [1, 2],
          2: [3, 4],
          3: [4, 6],
          4: [5, 8],
          5: [6, 10],
          6: [8, 12],
        };
        const range = tierRanges[maxTier] || [4, 8];
        targetMarks = Math.floor(Math.random() * (range[1] - range[0] + 1)) + range[0];
        const { terms } = getCommandTermsForMarks(targetMarks);
        verbsToUse = terms;
        if (!verbsToUse.find((v) => v.term === syllabusVerbInfo.term))
          verbsToUse.unshift(syllabusVerbInfo);
      } else {
        const { terms } = getCommandTermsForMarks(5);
        verbsToUse = terms;
      }

      const prompt = await generateNewPrompt(
        course.name,
        topic.name,
        dp.description,
        targetMarks,
        verbsToUse,
        outcomesForNode(course, path)
      );
      updateCourses((draft) => {
        const draftDp = draft
          .find((c) => c.id === path.courseId)
          ?.topics.find((t) => t.id === path.topicId)
          ?.subTopics.find((st) => st.id === path.subTopicId)
          ?.dotPoints.find((d) => d.id === path.dotPointId);
        if (draftDp) {
          if (!draftDp.prompts) draftDp.prompts = [];
          draftDp.prompts.push(prompt);
        }
      });
      if (path.dotPointId) recordTouch(prompt.id, path.dotPointId, prompt.question);
    },
  });

  const makeRecalibrationTasks = (node: TreeNode): BatchTask<void>[] => {
    const prompt = node.dataRef as Prompt;
    const verbInfo = getPromptTermInfo(prompt);
    if (!prompt.sampleAnswers || prompt.sampleAnswers.length === 0) return [];

    return prompt.sampleAnswers.map((sample) => ({
      id: `recal-${sample.id}`,
      description: `Re-marking a sample answer: ${node.label.slice(0, 60)}`,
      action: async () => {
        const current = liveNode(node.id).dataRef as Prompt;
        const liveSample = (current.sampleAnswers ?? []).find((s) => s.id === sample.id);
        if (!liveSample) throw new Error('The sample answer was deleted before this task ran.');

        // 1. Create a clean calibration prompt without existing samples to prevent bias
        const calibrationPrompt = { ...current, sampleAnswers: [] };

        // 2. Ask AI to evaluate the Mark (quality), passing the Tier context
        const result = await evaluateAnswer(
          liveSample.answer,
          calibrationPrompt,
          verbInfo,
          undefined,
          {
            courseId: node.path.courseId,
          }
        );

        // 3. Enforce STRICT band calculation based on the AI's Mark and the Question's guide.
        // This overrides any band hallucinated by the AI, ensuring structural consistency across the dataset.
        const strictBand = promptBandForMark(current, result.overallMark);

        updateCourses((draft) => {
          const p = findPromptIn(draft, node.path);
          if (p && p.sampleAnswers) {
            const targetSample = p.sampleAnswers.find((s: SampleAnswer) => s.id === sample.id);
            if (targetSample) {
              targetSample.mark = result.overallMark;
              targetSample.band = strictBand; // Apply strict band
              targetSample.feedback = result.overallFeedback;
              targetSample.quickTip = result.quickTip;
            }
          }
        });
        if (node.path.promptId && node.path.dotPointId)
          recordTouch(node.path.promptId, node.path.dotPointId, node.label);
      },
    }));
  };

  const selectedNodes = (): TreeNode[] =>
    [...selectedIds].map((id) => flatMap.get(id)).filter((n): n is TreeNode => !!n);

  /**
   * Run a set of tasks and summarise the outcome as a notice, which is all that is
   * left on screen when it ends.
   */
  const executeBatch = async (
    tasks: BatchTask<void>[],
    summarise: (done: number, failed: number, aborted: boolean, fatal?: BatchFatalError) => void,
    concurrency = 1
  ) => {
    const outcome = await runBatch(tasks, concurrency);

    if (outcome.runnerError) {
      // The runner counts and carries on from task failures, so reaching here
      // means the runner itself broke. Reporting "0 completed" and nothing else
      // would read as a batch that quietly did nothing.
      showToast(
        `The batch could not run: ${outcome.runnerError instanceof Error ? outcome.runnerError.message : 'unknown error'}`,
        'error'
      );
      return null;
    }

    summarise(outcome.completed, outcome.failed, outcome.aborted, outcome.fatalError);
    return outcome;
  };

  /**
   * What a run left unfinished, kept so it can be run again.
   *
   * A batch of two hundred that ends "184 succeeded, 16 failed" used to leave
   * the admin reading a scrolling log, matching descriptions back to questions
   * by eye, and re-selecting them by hand — and the failures are usually the
   * transient half of a long run, a rate limit or a truncated response, which
   * a second attempt clears. The tasks themselves are safe to keep: each one
   * resolves its question through `coursesRef` at action time rather than from
   * anything captured when the batch was assembled, so a retry runs against the
   * library as it stands now.
   */
  const [failedTasks, setFailedTasks] = useState<{ label: string; tasks: BatchTask<void>[] }>({
    label: '',
    tasks: [],
  });

  const keepFailures = (label: string, tasks: BatchTask<void>[], failedIds: string[]) => {
    const byId = new Set(failedIds);
    setFailedTasks({ label, tasks: tasks.filter((t) => byId.has(t.id)) });
  };

  /** The first suggestion still to be read, for a notice that lands after a run. */
  const reviewRef = useRef<() => void>(() => {});
  reviewRef.current = () => waiting[0] && openQuestion(waiting[0].promptId);

  /**
   * One run, from any button. Its failures are kept to be tried again, through the same engine
   * choice, so a run that was rate-limited can be finished on another model.
   */
  const startRun = async (label: string, tasks: BatchTask<void>[]) => {
    if (busyNow) return;
    if (tasks.length === 0) {
      showToast('Nothing in this selection needs that.', 'info');
      return;
    }
    setFailedTasks({ label: '', tasks: [] });
    setIsLogOpen(false);
    tallyRef.current = { proposed: 0, unchanged: 0 };

    setBatchModelOverride(batchEngine === 'default' ? null : batchEngine);
    try {
      const outcome = await executeBatch(
        tasks,
        (done, failed, aborted, fatal) => {
          const { proposed, unchanged } = tallyRef.current;
          const also = [
            proposed > 0 &&
              `${proposed} suggested change${proposed === 1 ? '' : 's'} to read before ${proposed === 1 ? 'it is' : 'they are'} saved.`,
            unchanged > 0 &&
              `The AI would not change the wording of ${unchanged} question${unchanged === 1 ? '' : 's'}.`,
          ]
            .filter(Boolean)
            .join(' ');
          const say = (text: string) => [text, also].filter(Boolean).join(' ');
          // Read when it lands: the studio may have been closed since the run started.
          const next = !isOpenRef.current
            ? reopenActionRef.current
            : proposed > 0
              ? { label: 'Review', onClick: () => reviewRef.current() }
              : undefined;
          if (aborted)
            showToast(say(`Batch stopped: ${done} of ${tasks.length} completed.`), 'info', next);
          else if (fatal)
            showToast(`Batch halted: ${fatal.userMessage} ${fatal.suggestion}`, 'error', next);
          else if (failed > 0)
            showToast(say(`Batch finished: ${done} succeeded, ${failed} failed.`), 'error', next);
          else
            showToast(
              say(`Batch complete: ${done} item${done === 1 ? '' : 's'} done.`),
              'success',
              next
            );
        },
        RUN_CONCURRENCY
      );
      if (outcome && outcome.failedTaskIds.length > 0)
        keepFailures(label, tasks, outcome.failedTaskIds);
    } finally {
      setBatchModelOverride(null);
    }
  };

  /**
   * Fix the selection, or run one kind of repair over it.
   *
   * What a rule can mend is saved in one edit, before the run: it needs no AI, and a library's
   * worth of it is instant.
   */
  const handleFix = (only: FixKind | null, confirmed = false) => {
    if (busyNow) return;
    const work = selectedNodes()
      .map((node) => ({ node, plan: planFix(node, only, isWaiting(node.dataRef as Prompt)) }))
      .filter(({ plan }) => fixesSomething(plan));
    const totals = totalFixes(work.map((w) => w.plan));
    if (totals.aiCalls > ASK_FIRST_ABOVE && !confirmed) {
      setBigRun({ only, totals });
      return;
    }

    const byRule = work.filter(({ plan }) => hasRules(plan));
    if (byRule.length > 0) {
      updateCourses((draft) => {
        byRule.forEach(({ node, plan }) => {
          const prompt = findPromptIn(draft, node.path);
          if (prompt) Object.assign(prompt, plan.rules);
        });
      });
      recordTouches(byRule.map(({ node }) => node));
    }
    const tasks = work
      .filter(({ plan }) => aiCallsFor(plan) > 0)
      .map(({ node }) =>
        node.type === 'dotPoint'
          ? makeQuestionTask(node)
          : {
              id: `fix-${node.id}`,
              description: `Fixing: ${node.label.slice(0, 60)}`,
              action: () => fixQuestion(node.id, only),
            }
      );
    if (tasks.length > 0) void startRun('Fix', tasks);
    // After the run has started its count of suggestions, so these are in its closing notice.
    const retags = work.filter(({ plan }) => plan.retag && plan.parts.length === 0);
    retags.forEach(({ node, plan }) => proposeTag(node.dataRef as Prompt, plan.retag!));
    if (tasks.length === 0 && work.length > 0) {
      const done = [
        byRule.length > 0 &&
          `Fixed ${byRule.length} question${byRule.length === 1 ? '' : 's'}. No AI was needed.`,
        retags.length > 0 &&
          `${retags.length} verb tag${retags.length === 1 ? '' : 's'} to read before ${retags.length === 1 ? 'it is' : 'they are'} changed.`,
      ];
      showToast(done.filter(Boolean).join(' '), 'success');
    }
  };

  const handleCheck = () =>
    void startRun(
      'Check Quality',
      selectedNodes()
        .filter(isCheckable)
        .map((node) => ({
          id: `check-${node.id}`,
          description: `Checking: ${node.label.slice(0, 60)}`,
          action: () => checkQuestion(node.id),
        }))
    );

  const handleRemark = () =>
    void startRun(
      'Re-mark Samples',
      selectedNodes().filter(hasSamplesToRecalibrate).flatMap(makeRecalibrationTasks)
    );

  const handleRetryFailed = () => void startRun(failedTasks.label, failedTasks.tasks);

  // --- One question, in the side panel -------------------------------------

  /** Fix or check the open question alone, with its progress in the panel. */
  const runSingle = async (kind: 'fix' | 'check') => {
    if (busyNow || !openId) return;
    setSingle(kind);
    setPanelError(null);
    tallyRef.current = { proposed: 0, unchanged: 0 };
    setBatchModelOverride(batchEngine === 'default' ? null : batchEngine);
    try {
      if (kind === 'fix') await fixQuestion(openId, null, true);
      else await checkQuestion(openId, true);
      if (tallyRef.current.unchanged > 0)
        showToast('The AI read it and would not change its wording.', 'info');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBatchModelOverride(null);
      setSingle(null);
    }
  };

  /** Moves on to the next suggestion, or stays on the question when there are no more. */
  const settle = (done: Suggestion[]) => {
    const settled = new Set(done.map((s) => s.promptId));
    const place = waiting.findIndex((s) => s.promptId === openId);
    const left = waiting.filter((s) => !settled.has(s.promptId));
    changeSuggestions((all) => settled.forEach((id) => all.delete(id)));
    if (left.length > 0) openQuestion(left[Math.min(Math.max(place, 0), left.length - 1)].promptId);
  };

  const acceptSuggestions = (accepted: Suggestion[]) => {
    const nodes = accepted.map((s) => flatMap.get(s.promptId)).filter((n): n is TreeNode => !!n);
    updateCourses((draft) => {
      accepted.forEach((s) => {
        const node = flatMap.get(s.promptId);
        const prompt = node && findPromptIn(draft, node.path);
        const course = node && draft.find((c) => c.id === node.path.courseId);
        if (prompt && course) applyText(prompt, course.name, s.after);
      });
    });
    recordTouches(nodes);
    settle(accepted);
    if (accepted.length > 1) showToast(`${accepted.length} changes saved.`, 'success');
  };

  const keepOriginal = (suggestion: Suggestion) => {
    const prompt = flatMap.get(suggestion.promptId)?.dataRef as Prompt | undefined;
    if (prompt) keepWording(prompt);
    setKeptVersion((v) => v + 1);
    settle([suggestion]);
  };

  const saveByHand = (node: TreeNode, text: { question: string; scenario: string }) => {
    const { name } = courseOf(node.path);
    savePrompt(node.path, text.question, (p) => applyText(p, name, text));
    changeSuggestions((all) => all.delete(node.id));
  };

  const resolveReport = (node: TreeNode) =>
    savePrompt(node.path, node.label, (p) => {
      [p, ...(p.sampleAnswers ?? [])].forEach((item) => {
        if (item.contentFlag?.status === 'open') item.contentFlag.status = 'resolved';
      });
    });

  /**
   * Push everything the studio has repaired to the shared Supabase library
   * through the sanctioned contribution write path. Content lands as
   * `pending`, flowing through the same review queue as user submissions —
   * the moderation loop stays the single road to `approved`. Items are only
   * removed from the outbox on success, so a failed push is retryable.
   */
  const handleSyncToLibrary = async () => {
    if (busyNow) return;
    const entries = Array.from(touchedRef.current.values());
    if (entries.length === 0) return;

    const tasks: BatchTask<void>[] = entries.map((t) => ({
      id: `sync-${t.promptAppId}`,
      description: `Syncing to library: ${t.label.slice(0, 30)}…`,
      action: async () => {
        // Read the CURRENT prompt from the tree — it carries every repair
        // applied since the touch was recorded.
        const node = flatMap.get(t.promptAppId);
        const prompt = node?.dataRef as Prompt | undefined;
        if (!prompt) throw new Error('Prompt no longer exists locally.');

        // The studio's own Quality Check score stays local. It used to ride
        // along into the row, but the score column is server-owned now — a
        // number this client chose is exactly what the review queue must not
        // sort on — so a synced repair arrives unscored and leads the queue.
        const review = reviewQuestion(prompt);
        await savePromptContribution(t.dotPointAppId, review, 'pending');
        for (const sa of review.sampleAnswers ?? []) {
          await saveSampleAnswerContribution(prompt.id, sa, 'pending');
        }

        touchedRef.current.delete(t.promptAppId);
        persistOutbox();
      },
    }));

    await executeBatch(tasks, (done, failed, aborted) => {
      if (aborted) {
        showToast(`Sync stopped — ${done} of ${tasks.length} pushed.`, 'info');
      } else if (failed > 0) {
        showToast(`Sync finished: ${done} pushed, ${failed} failed (kept in the outbox).`, 'error');
      } else {
        showToast(
          `Synced ${done} item${done === 1 ? '' : 's'} to the shared library — now pending review.`,
          'success'
        );
      }
    });
  };

  /**
   * One branch of the tree, with the semantics a tree is supposed to carry.
   *
   * The rows were nested `div`s with buttons in them: a screen reader was told
   * nothing about depth, about which branches were open, or about what was
   * selected — all three of which are the whole point of this surface. The
   * shape is unchanged; `role="tree"`/`treeitem`/`group` plus `aria-level`,
   * `aria-expanded` and `aria-selected` now describe it. The row itself is a
   * memoised component, so redrawing this recursion no longer redraws its
   * contents.
   */
  const renderNode = (node: TreeNode, level: number = 0) => {
    const isSelected = selectedIds.has(node.id);
    const hasChildren = !!node.children && node.children.length > 0;
    const expanded = hasChildren && isExpanded(node.id);

    return (
      <div
        key={node.id}
        role="treeitem"
        data-node-id={node.id}
        tabIndex={node.id === tabbableId ? 0 : -1}
        // Only when the focus landed HERE. React's onFocus is focusin, which
        // bubbles, so a row taking focus otherwise announces itself to every
        // ancestor treeitem it sits inside — and each of them claims to be the
        // active row, leaving a ring on the whole path back to the faculty.
        onFocus={(e) => {
          if (e.target === e.currentTarget) setActiveId(node.id);
        }}
        aria-label={node.label}
        aria-level={level + 1}
        aria-selected={isSelected}
        aria-expanded={hasChildren ? expanded : undefined}
        className="relative outline-none"
      >
        {level > 1 && (
          <div
            aria-hidden="true"
            className="absolute left-0 top-0 bottom-0 w-px bg-white/5 light:bg-slate-200"
            style={{ left: `${(level - 1) * INDENT_STEP + 23}px` }}
          />
        )}
        <AuditTreeRow
          node={node}
          level={level}
          isSelected={isSelected}
          isExpanded={expanded}
          hasChildren={hasChildren}
          isActive={treeHasFocus && node.id === activeId}
          isOpen={node.id === openId}
          onToggleSelect={toggleSelect}
          onToggleExpand={toggleExpand}
          onOpen={openQuestion}
        />
        {expanded && node.children && (
          <div role="group">{node.children.map((child) => renderNode(child, level + 1))}</div>
        )}
      </div>
    );
  };

  /**
   * The tree as a keyboard widget.
   *
   * It has said `role="tree"` since it was built, which is a promise about
   * arrow keys that nothing kept — and the DOM underneath was worse than
   * silent: every row carries two buttons, so Tab walked a keyboard user
   * through three thousand stops to cross the shipped library, and there was
   * no other way in. The buttons are out of the tab order now and the tree is
   * one stop with roving focus inside it, which is both the ARIA pattern and
   * the faster way to work: down the rows, space to tick, left to fold a
   * branch away.
   *
   * `activeId` is the row focus is on. `treeHasFocus` gates the ring, so a row
   * that was merely clicked does not sit there looking focused afterwards.
   */
  const [activeId, setActiveId] = useState<string | null>(null);
  const [treeHasFocus, setTreeHasFocus] = useState(false);
  const treeRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Exactly one row is tabbable, so Tab enters the tree once and Shift+Tab
  // leaves it once. It is wherever the arrow keys last were, or the first row.
  const tabbableId =
    activeId && visibleOrder.includes(activeId) ? activeId : (visibleOrder[0] ?? null);

  const focusRow = React.useCallback((id: string) => {
    setActiveId(id);
    treeRef.current?.querySelector<HTMLElement>(`[data-node-id="${id}"]`)?.focus();
  }, []);

  const handleTreeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const order = visibleOrder;
    const targetId = (e.target as HTMLElement).closest<HTMLElement>('[data-node-id]')?.dataset
      .nodeId;
    const currentId = targetId ?? tabbableId;
    if (!currentId) return;
    const index = order.indexOf(currentId);
    const node = filteredNodes.get(currentId);
    const branches = !!node?.children?.length;
    const expanded = branches && isExpanded(currentId);

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (index < order.length - 1) focusRow(order[index + 1]);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (index > 0) focusRow(order[index - 1]);
        break;
      case 'Home':
        e.preventDefault();
        focusRow(order[0]);
        break;
      case 'End':
        e.preventDefault();
        focusRow(order[order.length - 1]);
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (branches && !expanded) toggleExpand(currentId);
        else if (expanded && order[index + 1]) focusRow(order[index + 1]);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (expanded) toggleExpand(currentId);
        else if (node?.parentId && order.includes(node.parentId)) focusRow(node.parentId);
        break;
      case ' ':
      case 'Enter':
        /**
         * Enter opens: a question in the side panel, a branch in the tree. Space
         * is the tick. Held with shift it extends from the last one, the same
         * reach a shift-click makes.
         *
         * Unless a control inside the row has focus. The row's buttons are out
         * of the tab order but a click still focuses them, and this handler
         * sits on the tree, so without the guard Enter on a clicked button would
         * be swallowed here. Arrow
         * keys are left to bubble either way — moving off a button and on to
         * the next row is what they should do.
         */
        if ((e.target as HTMLElement).closest('button')) break;
        e.preventDefault();
        if (!node) break;
        if (e.key === ' ') toggleSelect(currentId, !selectedIds.has(currentId), e.shiftKey);
        else if (node.type === 'prompt') openQuestion(currentId, true);
        else if (branches) toggleExpand(currentId);
        break;
      default:
        break;
    }
  };

  // Opened from the keyboard, the panel takes the focus, and closing gives it back to the row.
  useEffect(() => {
    if (panelFocus > 0)
      dialogRef.current?.querySelector<HTMLElement>('[data-question-panel]')?.focus();
  }, [panelFocus]);

  const closeQuestion = () => {
    const hadFocus = !!document.activeElement?.closest('[data-question-panel]');
    setOpenId(null);
    if (!hadFocus) return;
    let row = openId;
    while (row && !visibleOrder.includes(row)) row = flatMap.get(row)?.parentId ?? null;
    const target = row ?? tabbableId;
    if (target) focusRow(target);
    else searchRef.current?.focus();
  };

  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);

  if (!isOpen) return null;

  const timeLeft =
    progress && runStartedAtRef.current
      ? estimateRemaining(
          Date.now() - runStartedAtRef.current,
          progress.completed + progress.failed,
          progress.total
        )
      : null;
  const openNode = openId ? flatMap.get(openId) : undefined;
  const openSuggestion = waiting.find((s) => s.promptId === openId) ?? null;
  const place = openSuggestion ? waiting.indexOf(openSuggestion) : -1;
  const clearChecks = AUDIT_FILTERS.filter((f) => counts[f.id] === 0 && f.id !== activeFilter);

  const totalQuestions = treeData.reduce((sum, n) => sum + n.stats.questions, 0);
  const totalDotPoints = treeData.reduce((sum, n) => sum + n.stats.totalDotPoints, 0);
  const coveredDotPoints = treeData.reduce((sum, n) => sum + n.stats.coveredDotPoints, 0);
  const healthPercentage =
    totalDotPoints > 0 ? Math.round((coveredDotPoints / totalDotPoints) * 100) : 0;
  const healthColor =
    healthPercentage < 50
      ? 'text-red-400 light:text-red-700'
      : healthPercentage < 80
        ? 'text-amber-400 light:text-amber-800'
        : 'text-emerald-400 light:text-emerald-800';

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Content audit studio"
      className="fixed inset-0 z-modal-elevated bg-[rgb(var(--color-bg-base))] flex flex-col overflow-hidden animate-fade-in"
    >
      <header
        className={`flex-shrink-0 border-b border-white/5 light:border-slate-200 ${TOOL_HEAD} z-20 relative flex flex-wrap items-center gap-x-6 gap-y-1 px-5 md:px-8 py-2 pr-16 md:pr-20`}
      >
        <h2 className="text-lg md:text-xl font-black text-white light:text-slate-900 tracking-tighter italic">
          Content Audit Studio
        </h2>
        <p className="text-xs tabular-nums text-slate-300 light:text-slate-700">
          {totalQuestions.toLocaleString('en-GB')} questions.{' '}
          <span className={healthColor}>
            {coveredDotPoints.toLocaleString('en-GB')} of {totalDotPoints.toLocaleString('en-GB')}
          </span>{' '}
          syllabus dot points have at least one ({healthPercentage}%).
        </p>
        <button
          onClick={handleCloseStudio}
          aria-label="Close"
          title={
            isProcessing
              ? 'Close the studio — the batch carries on, and each step reports as it finishes'
              : 'Close'
          }
          className={`absolute top-1/2 -translate-y-1/2 right-3 md:right-6 z-20 ${TOOL_CLOSE}`}
        >
          <X className="w-4 h-4" />
        </button>
      </header>

      {/* The work area: a control rail beside the tree.
          Before this the studio was three full-width bands stacked on top of
          each other, each one holding its content out at the left and right
          edges — so on the wide window this screen is actually used on, the
          middle of every band, and the middle of every tree row, was empty.
          The rail spends that space on the thing an admin reaches for most
          (which gap am I working on?) and lets the tree keep the rest. */}
      <div className="relative flex-1 min-h-0 flex flex-col md:flex-row">
        <aside
          aria-label="Find and filter the curriculum"
          className={`shrink-0 w-full md:w-[17rem] flex flex-col gap-3 md:gap-5 md:overflow-y-auto custom-scrollbar border-b md:border-b-0 md:border-r border-white/5 light:border-slate-200 ${TOOL_RAIL} px-4 py-3 md:py-5`}
        >
          <div>
            <div className="relative group/search">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 light:text-slate-600 group-focus-within/search:text-indigo-400 transition-colors" />
              <input
                ref={searchRef}
                type="search"
                aria-label="Search the curriculum by course, topic, dot point or question"
                placeholder="Search curriculum…"
                value={searchQuery}
                onChange={(e) => {
                  if (collapsedResultIds.size > 0) setCollapsedResultIds(new Set());
                  setSearchQuery(e.target.value);
                }}
                className="w-full bg-black/20 light:bg-surface border border-white/5 light:border-slate-300 rounded-xl pl-9 pr-3 h-11 sm:h-10 text-base sm:text-sm text-white light:text-slate-900 placeholder-slate-600 light:placeholder-slate-500 focus:outline-none focus:border-indigo-500/50 transition-colors"
              />
            </div>
            {isNarrowed && (
              <div className="flex items-center justify-between mt-2 px-1">
                {/* What a narrowed tree is showing, said in numbers. Without it
                    a filter that matches nothing and a filter that matches
                    everything look the same until you scroll. */}
                <span
                  className="t-label text-slate-400 light:text-slate-600 tabular-nums"
                  title="Rows in the narrowed tree, out of every row in the library"
                >
                  {filteredNodes.size} of {flatMap.size} rows
                </span>
                <button
                  onClick={resetNarrowing}
                  title="Clear the search and the active filter"
                  className="t-label text-slate-400 light:text-slate-600 hover:text-white light:hover:text-slate-900 flex items-center gap-1.5 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset
                </button>
              </div>
            )}
          </div>

          {isNarrowed && (
            <button
              onClick={() => setSelectedIds(filteredMatches)}
              disabled={busyNow || filteredMatches.size === 0}
              title="Select all matches, including those in collapsed branches"
              className="t-label w-full h-11 sm:h-10 rounded-xl bg-white/10 light:bg-indigo-50 border border-white/20 light:border-indigo-300 text-white light:text-indigo-700 hover:bg-white/20 light:hover:bg-indigo-100 transition-all flex items-center justify-center gap-2 disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <CheckSquare className="w-4 h-4" /> Select All Filtered
            </button>
          )}

          <div className="flex items-center gap-1">
            <button
              onClick={expandAll}
              title="Expand every branch of the tree"
              className="t-label flex-1 h-11 sm:h-9 rounded-lg text-slate-400 light:text-slate-600 hover:bg-white/5 light:hover:bg-slate-100 hover:text-white light:hover:text-slate-900 flex items-center justify-center gap-1.5 transition-colors"
            >
              <ChevronDown className="w-3.5 h-3.5" /> Expand All
            </button>
            <button
              onClick={collapseAll}
              title="Collapse the whole tree"
              className="t-label flex-1 h-11 sm:h-9 rounded-lg text-slate-400 light:text-slate-600 hover:bg-white/5 light:hover:bg-slate-100 hover:text-white light:hover:text-slate-900 flex items-center justify-center gap-1.5 transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" /> Collapse All
            </button>
          </div>

          {/* The problems that exist, each with its count: content that is missing, then content
              that is there and reads wrong. A check that finds nothing is only named. */}
          <div className="flex md:flex-col gap-4 md:gap-5 overflow-x-auto md:overflow-x-visible custom-scrollbar pb-1 md:pb-0">
            {(['missing', 'review'] as const).map((group) => {
              const shown = AUDIT_FILTERS.filter(
                (f) => f.group === group && !clearChecks.includes(f)
              );
              if (shown.length === 0) return null;
              return (
                <div key={group} className="shrink-0 md:shrink">
                  <h3 className="t-section !normal-case !tracking-normal text-slate-400 light:text-slate-600 dark:text-slate-400 px-2.5 mb-2">
                    {group === 'missing' ? 'Missing' : 'Needs a look'}
                  </h3>
                  <div className="flex md:flex-col gap-1 md:gap-0.5">
                    {shown.map((filter) => (
                      <FilterRow
                        key={filter.id}
                        active={activeFilter === filter.id}
                        tone={filter.tone}
                        label={filter.label}
                        count={counts[filter.id]}
                        title={filter.title}
                        onClick={() => handleFilterToggle(filter.id)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {clearChecks.length > 0 && treeData.length > 0 && (
            <p className="hidden md:block px-2.5 text-xs leading-relaxed text-slate-400 light:text-slate-600">
              Nothing found for {clearChecks.map((f) => f.label).join(', ')}.
            </p>
          )}
        </aside>

        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Tree */}
          <div className="flex-1 min-h-0 overflow-auto bg-[rgb(var(--color-bg-base))] custom-scrollbar">
            {/* The tree takes the pane's width up to the same 1800px the header
                uses. It was capped at 1528px, which left a strip of bare
                background down the right of every widescreen window. */}
            <div
              data-compact={openNode ? '' : undefined}
              className={`group/tree max-w-[1800px] pb-16 ${openNode ? '' : 'min-w-[700px]'}`}
            >
              {filteredTreeData.length > 0 && <TreeColumnHeader />}
              {filteredTreeData.length > 0 ? (
                <div
                  ref={treeRef}
                  role="tree"
                  aria-multiselectable="true"
                  aria-label="Curriculum — arrow keys to move, space to select, left and right to fold"
                  onKeyDown={handleTreeKeyDown}
                  onFocus={() => setTreeHasFocus(true)}
                  onBlur={() => setTreeHasFocus(false)}
                >
                  {filteredTreeData.map((node) => renderNode(node))}
                </div>
              ) : (
                /* An empty screen is a place to act from. It used to say "No items
                   found / Refine your search or filters" whether the library was
                   empty, the search matched nothing, or a chip had nothing left to
                   show — three different situations and one shrug. */
                <div className="py-32 text-center animate-fade-in">
                  <div className="w-20 h-20 rounded-tile bg-white/5 light:bg-surface flex items-center justify-center border border-white/5 light:border-slate-200 mb-6 mx-auto shadow-inner">
                    <Filter className="w-10 h-10 text-slate-400 light:text-slate-600" />
                  </div>
                  {treeData.length === 0 ? (
                    <>
                      <h3 className="text-2xl font-black text-white light:text-slate-900 tracking-tight italic">
                        No courses to audit
                      </h3>
                      <p className="text-sm text-slate-400 light:text-slate-600 mt-2 max-w-sm mx-auto">
                        Import or create a course first — the studio audits what is already in the
                        library.
                      </p>
                    </>
                  ) : (
                    <>
                      <h3 className="text-2xl font-black text-white light:text-slate-900 tracking-tight italic">
                        {activeFilterLabel
                          ? `Nothing is flagged as “${activeFilterLabel}”`
                          : 'Nothing matches that search'}
                      </h3>
                      <p className="text-sm text-slate-400 light:text-slate-600 mt-2 max-w-sm mx-auto">
                        {activeFilterLabel && deferredSearchQuery
                          ? 'The filter and the search have no overlap.'
                          : activeFilterLabel
                            ? 'That is the good outcome — nothing in the library has this gap.'
                            : 'Try a shorter term, or a word from the question itself.'}
                      </p>
                      <button
                        onClick={resetNarrowing}
                        className="t-label mt-6 px-5 h-11 sm:h-10 rounded-xl bg-white/5 light:bg-slate-100 border border-white/10 light:border-slate-200 text-slate-300 light:text-slate-700 hover:bg-white/10 light:hover:bg-slate-200 transition-all inline-flex items-center gap-2"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Show the whole library
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {openNode?.type === 'prompt' && (
          <QuestionPanel
            node={openNode}
            courseName={courses.find((c) => c.id === openNode.path.courseId)?.name ?? ''}
            suggestion={openSuggestion}
            position={place + 1}
            waiting={waiting.length}
            canFix={fixesSomething(planFix(openNode))}
            busy={single}
            locked={isProcessing}
            error={panelError}
            onClose={closeQuestion}
            onStep={(by) =>
              openQuestion(waiting[(place + by + waiting.length) % waiting.length].promptId)
            }
            onAccept={() => openSuggestion && acceptSuggestions([openSuggestion])}
            onAcceptAll={() => setIsAcceptAllOpen(true)}
            onKeep={() => openSuggestion && keepOriginal(openSuggestion)}
            onFix={() => void runSingle('fix')}
            onCheck={() => void runSingle('check')}
            onSave={(text) => saveByHand(openNode, text)}
            onResolveFlag={() => resolveReport(openNode)}
          />
        )}
      </div>

      <footer
        /* Above the tree's pinned rows, which More opens over. Below lg an open question covers
           the tree, and its own buttons are the ones that count. */
        className={`border-t border-white/10 light:border-slate-300 ${TOOL_RAIL} flex-shrink-0 relative z-40 px-4 md:px-8 ${openNode && !isProcessing ? 'max-lg:hidden' : ''}`}
      >
        {progress && isLogOpen && (
          <div
            role="log"
            aria-live="polite"
            aria-label="Run log"
            className={`mt-3 h-44 ${TOOL_WELL} rounded-xl border border-white/10 light:border-slate-300 px-4 py-3 overflow-y-auto font-mono text-xs space-y-1.5 custom-scrollbar`}
          >
            {progress.logs.map((log, i) => {
              // Inks that clear 4.5:1 on the inset well, in each theme.
              const colour = log.includes('✓')
                ? 'text-emerald-400 light:text-emerald-800'
                : log.includes('⚠')
                  ? 'text-amber-400 light:text-amber-800'
                  : /⛔|✗/.test(log)
                    ? 'text-red-400 light:text-red-700'
                    : 'text-slate-300 light:text-slate-700';
              return (
                <p key={i} className={colour}>
                  {log}
                </p>
              );
            })}
          </div>
        )}
        {progress?.fatalError && (
          <p className="flex items-start gap-2 pt-3 text-sm text-red-300 light:text-red-700">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            {progress.fatalError.userMessage} {progress.fatalError.suggestion}
          </p>
        )}

        {isProcessing ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 py-3">
            <div className="min-w-0 flex-1 basis-72">
              <div className="flex items-baseline justify-between gap-4 mb-1.5 text-xs text-slate-300 light:text-slate-700">
                <span className="truncate">{progress?.currentTask ?? 'Starting…'}</span>
                {progress && (
                  <span className="tabular-nums whitespace-nowrap">
                    {progress.completed + progress.failed} of {progress.total}
                    {progress.failed > 0 && `, ${progress.failed} failed`}
                    {timeLeft && ` · ${timeLeft}`}
                  </span>
                )}
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={progress?.total ?? 1}
                aria-valuenow={progress ? progress.completed + progress.failed : 0}
                aria-label="Batch progress"
                className="h-2 bg-black/40 light:bg-slate-200 rounded-full overflow-hidden"
              >
                <div
                  className="h-full bg-indigo-500 light:bg-indigo-600 transition-all duration-500 rounded-full"
                  style={{
                    width: `${progress && progress.total > 0 ? ((progress.completed + progress.failed) / progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
            <button
              type="button"
              aria-expanded={isLogOpen}
              onClick={() => setIsLogOpen((open) => !open)}
              className={STUDIO_SECONDARY}
            >
              {isLogOpen ? 'Hide Log' : 'Show Log'}
            </button>
            <button
              type="button"
              onClick={handleStop}
              disabled={isStopping}
              title="Finish the questions in hand, then stop the run"
              className={`${STUDIO_SECONDARY} !text-red-400 light:!text-red-700`}
            >
              {isStopping ? 'Stopping…' : 'Stop Process'}
            </button>
          </div>
        ) : (
          <ActionBar
            selected={selectedIds.size}
            selectionSummary={selectionSummary}
            onClearSelection={clearSelection}
            busy={busyNow}
            fixes={fixes}
            checks={checks}
            remarks={remarks}
            onFix={handleFix}
            onCheck={handleCheck}
            onRemark={handleRemark}
            waiting={waiting.length}
            onReview={() => openQuestion(waiting[0].promptId)}
            failed={failedTasks.tasks.length}
            failedLabel={failedTasks.label}
            onRetry={handleRetryFailed}
            isLogOpen={isLogOpen}
            onToggleLog={() => setIsLogOpen((open) => !open)}
            unshared={isCurriculumRemote() ? pendingSyncCount : 0}
            onShare={() => void handleSyncToLibrary()}
            fileTarget={exportTarget?.label ?? null}
            courseName={selectedCourse?.label ?? null}
            gapCount={gapCount}
            practiceGapCount={practiceGapCount}
            hasExportRows={hasExportRows}
            selectedQuestionCount={selectedQuestionCount}
            onExport={handleExportJson}
            onCopyInstructions={async () => {
              try {
                await navigator.clipboard.writeText(
                  [
                    'Edit the attached Content Audit Studio JSON within the scope I specify.',
                    'Return valid JSON in the same Course array format.',
                    'Retain course, topic, sub-topic, dot-point, question and sample IDs. Keep existing paths and export metadata, including any baseline.',
                    'Preserve existing questions, guides and samples except where I ask for edits. Give each new item a unique, stable ID.',
                    'For a gap-filling task, add original practice questions only to the requested dot points with empty question lists. Treat the file scope as a selection, since other questions may exist in the course.',
                    'Align each question with its syllabus point, command verb and mark value. Include a marking guide and original sample answers where requested. Use only outcome codes from the file.',
                    'Do not copy past HSC questions or introduce student work.',
                  ].join('\n')
                );
                showToast('Copied instructions for editing a Studio export.', 'success');
              } catch {
                showToast(
                  'Clipboard unavailable. Check your browser permissions and try again.',
                  'error'
                );
              }
            }}
            onImport={() => setImportCourseId(selectedCourse?.id ?? null)}
            onHistory={
              isCurriculumRemote()
                ? () => {
                    if (selectedCourse)
                      setPublication({
                        courseId: selectedCourse.id,
                        courseName: selectedCourse.label,
                      });
                  }
                : undefined
            }
            clearable={clearTargets.length > 0 ? clearQuestionsCount : null}
            onClearQuestions={() => setIsClearConfirmOpen(true)}
            engine={batchEngine}
            onEngine={setBatchEngine}
          />
        )}
      </footer>

      {/* Nested import modal — a second, independent instance of the same
          component the main navigator opens (see AppModals.tsx), scoped to
          whatever course the current selection resolves to. This modal isn't
          part of that navigator's useModalManager stack (the Studio itself
          sits outside it, as a full-screen surface of its own), so it's
          rendered directly here rather than through openModal — no stack to
          nest inside. */}
      {importCourseId && importTargetCourse && (
        <TopicImportModal
          isOpen={!!importCourseId}
          onClose={() => setImportCourseId(null)}
          courseName={importTargetCourse.name}
          existingTopics={importTargetCourse.topics}
          courseId={importTargetCourse.id}
          onPreviewPublication={
            isCurriculumRemote()
              ? (topics, exportRevision, questionBaseline) =>
                  setPublication({
                    courseId: importTargetCourse.id,
                    courseName: importTargetCourse.name,
                    topics,
                    exportRevision,
                    questionBaseline,
                  })
              : undefined
          }
          onImportTopics={handleImportTopicsConfirm}
          onImport={handleImportTopicConfirm}
        />
      )}

      {publication && (
        <PublicationDialog
          {...publication}
          localCourse={courses.find((course) => course.id === publication.courseId)}
          onClose={() => setPublication(null)}
          onPublished={handlePublished}
          onRolledBack={handleRolledBack}
        />
      )}

      <ConfirmationModal
        isOpen={isClearConfirmOpen}
        onClose={() => setIsClearConfirmOpen(false)}
        onConfirm={handleConfirmClearQuestions}
        title="Clear questions?"
        message={clearQuestionsMessage}
        confirmButtonText="Clear Questions"
        isDestructive
      />

      <ConfirmationModal
        isOpen={bigRun !== null}
        onClose={() => setBigRun(null)}
        onConfirm={() => {
          if (bigRun) handleFix(bigRun.only, true);
          setBigRun(null);
        }}
        title="Start a long run?"
        message={
          bigRun
            ? `This run writes ${describeFixes(bigRun.totals)}. You can stop it at any time, and what is finished is kept.`
            : ''
        }
        confirmButtonText="Start"
      />

      <ConfirmationModal
        isOpen={isAcceptAllOpen}
        onClose={() => setIsAcceptAllOpen(false)}
        onConfirm={() => {
          acceptSuggestions(waiting);
          setIsAcceptAllOpen(false);
        }}
        title="Accept every suggestion?"
        message={`This saves all ${waiting.length} suggested changes, including the ones you have not read.`}
        confirmButtonText="Accept All"
      />
    </div>,
    document.body
  );
};

/**
 * Tree nodes at which the first open is slow enough to show a loading view. The
 * shipped library is about 13,000; the test fixtures are a few dozen, and those
 * open at once, as they always did.
 */
const WARM_GATE_NODE_COUNT = 2000;
// Some filters are much more expensive than others. Recheck elapsed time
// every few nodes so slower machines also get regular chances to paint.
const WARM_BATCH = 12;
const WARM_BUDGET_MS = 32;

// A small initial library must not suppress progress after importing a large one.
// Keep no strong reference to a replaced library.
const warmedLibraries = new WeakSet<Course[]>();

const flattenAuditTree = (nodes: TreeNode[], out: TreeNode[] = []): TreeNode[] => {
  for (const node of nodes) {
    out.push(node);
    if (node.children) flattenAuditTree(node.children, out);
  }
  return out;
};

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface WarmProgress {
  done: number;
  total: number;
}

const AuditWarmView: React.FC<{
  progress: WarmProgress | null;
  failed: boolean;
  onCancel: () => void;
}> = ({ failed, progress, onCancel }) => {
  const dialogRef = useFocusTrap<HTMLDivElement>(true);
  const pct =
    progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const count = (n: number) => n.toLocaleString('en-GB');
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      ref={dialogRef}
      tabIndex={-1}
      aria-labelledby="audit-warm-title"
      className="fixed inset-0 z-modal-elevated bg-[rgb(var(--color-bg-base))] flex items-center justify-center p-6 animate-fade-in"
    >
      <div className="w-full max-w-lg rounded-panel border border-white/10 light:border-slate-200 bg-white/5 light:bg-surface p-8 shadow-lg">
        <p className="t-label text-slate-400 light:text-slate-600">Content Audit Studio</p>
        <h2 id="audit-warm-title" className="t-section mt-2 text-white light:text-slate-900">
          {failed ? 'Could not open the studio' : 'Opening the studio'}
        </h2>
        {failed ? (
          <p role="alert" className="mt-3 text-sm text-red-300 light:text-red-800">
            The library check failed. Close the studio and try opening it again.
          </p>
        ) : (
          <>
            {' '}
            <p className="mt-3 text-sm text-slate-300 light:text-slate-700">
              The first open checks every item in the library once, so a full library takes several
              seconds. Later opens in this session are quick.
            </p>
            <div
              role="progressbar"
              aria-label="Opening the studio"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="mt-6 h-2 rounded-full bg-white/10 light:bg-slate-200 overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-indigo-500 light:bg-indigo-600 transition-[width] duration-150"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="mt-3 flex items-center justify-between gap-4 font-mono text-xs tabular-nums text-slate-400 light:text-slate-600">
              <span>{progress ? 'Checking the library' : 'Reading the library'}</span>
              <span>
                {progress && progress.total > 0
                  ? `${count(progress.done)} of ${count(progress.total)} · ${pct}%`
                  : '…'}
              </span>
            </div>
          </>
        )}
        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="t-label px-4 h-10 rounded-xl bg-white/5 light:bg-slate-100 border border-white/10 light:border-slate-500 text-slate-300 light:text-slate-700 hover:bg-white/10 light:hover:bg-slate-200 transition-colors"
          >
            {failed ? 'Close' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

/**
 * The studio, with a loading view on the first open of a full library.
 *
 * The first open runs every filter over every tree node. The per-question
 * checks behind it take several seconds in one unbroken block, and the page
 * showed nothing while they ran. This does the same work in batches, yielding
 * between them, so the loading view paints with real progress and stays
 * responsive. The studio mounts only once the checks are cached.
 */
const ContentAuditModal: React.FC<ContentAuditModalProps> = (props) => {
  const { isOpen, onClose, courses } = props;
  const [ready, setReady] = useState(() => warmedLibraries.has(courses));
  const [failed, setFailed] = useState(false);
  const [progress, setProgress] = useState<WarmProgress | null>(null);

  useEscapeKey(isOpen && !ready, onClose);
  useScrollLock(isOpen && !ready);

  useEffect(() => {
    if (!isOpen || ready) return;
    let cancelled = false;
    setFailed(false);
    const warm = async () => {
      const nodes = flattenAuditTree(buildAuditTree(courses));
      if (nodes.length >= WARM_GATE_NODE_COUNT) {
        setProgress({ done: 0, total: nodes.length });
        let done = 0;
        while (done < nodes.length) {
          await yieldToBrowser();
          if (cancelled) return;
          const deadline = performance.now() + WARM_BUDGET_MS;
          do {
            const end = Math.min(done + WARM_BATCH, nodes.length);
            countFilterMatches(nodes.slice(done, end));
            done = end;
          } while (done < nodes.length && performance.now() < deadline);
          setProgress({ done, total: nodes.length });
        }
      }
      warmedLibraries.add(courses);
      setReady(true);
    };
    void warm().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, courses, ready]);

  // Cancelling must not mount the expensive studio behind a closed dialog.
  // Once ready, keep it mounted for a running batch even while hidden.
  if (!ready && !isOpen) return null;
  if (!ready) return <AuditWarmView failed={failed} progress={progress} onCancel={onClose} />;
  return <ContentAuditStudio {...props} />;
};

export default ContentAuditModal;
