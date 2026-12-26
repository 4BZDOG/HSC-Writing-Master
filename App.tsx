import React, { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import PromptSelector, { type PromptSelectorProps } from './components/PromptSelector';
import { ViewerContext } from './utils/viewerContext';
import Workspace from './components/Workspace';
import AppHeader from './components/AppHeader';
import MeshOverlay from './components/MeshOverlay';
import Toast from './components/Toast';
import MilestoneCelebration from './components/MilestoneCelebration';
import BootSplash from './components/BootSplash';
import ApiHealthIndicator from './components/ApiHealthIndicator';
import AmbientAurora from './components/AmbientAurora';
import ApiStatusIndicator from './components/ApiStatusIndicator';
import BackgroundTaskIndicator from './components/BackgroundTaskIndicator';
import GlobalLoadingOverlay from './components/GlobalLoadingOverlay';
import AppModals from './components/AppModals';
import QuickStartModal from './components/QuickStartModal';
import UpgradeModal from './components/UpgradeModal';
import CourseRequestModal from './components/CourseRequestModal';
import LoginPage from './components/LoginPage';
import {
  readStaffRegistration,
  setStaffRegistrationPath,
  type StaffRegistrationKind,
} from './utils/registrationPath';
import ResetPasswordPage from './components/ResetPasswordPage';
import UserAgreementModal from './components/UserAgreementModal';
import { useNavigation } from './hooks/useNavigation';
import { useNavigatorFocusHandoff } from './hooks/useNavigatorFocusHandoff';
import { resolveSyllabusYear, yearOfTopic, yearShortLabel } from './utils/syllabusYear';
import { useSyllabusData } from './hooks/useSyllabusData';
import { useDraftSync } from './hooks/useDraftSync';
import DraftSyncPanel from './components/DraftSyncPanel';
import GuestDraftNotice from './components/GuestDraftNotice';
import { claimGuestDraft, clearGuestDraft, keepGuestDraft } from './utils/guestDraft';
import { hidePastHsc } from './utils/pastHscAccess';
import { registerCalibrationLibrary } from './utils/pastPaperCalibration';
import { clearAttemptCache } from './services/responseService';
import { useGemini } from './hooks/useGemini';
import { useModalManager } from './hooks/useModalManager';
import { useCourseUnlockGate, useCourseUnlockSession } from './hooks/useCourseUnlocks';
import { useCourseUnlockPrice } from './hooks/useLivePrices';
import { useStudentSubjects } from './hooks/useStudentSubjects';
import {
  hasPendingStudentSubjects,
  saveStudentSubjects,
  type StudentSubjects,
} from './services/studentSubjects';
import type { ShippedCourseOffer } from './utils/shippedCatalogue';
import { getPromptTermInfo } from './data/commandTerms';
import CourseLockNotice from './components/CourseLockNotice';
import {
  courseUnlocksTestSite,
  getOwnedCourseUnlocks,
  isCourseLocked,
  parseCourseUnlockReturn,
} from './services/courseAccess';
import { useToast } from './hooks/useToast';
import { usePlanFreshness } from './hooks/usePlanFreshness';
import { applyPlanFields } from './utils/planFreshness';
import { focusTrapCompanion } from './hooks/useFocusTrap';
import { useDebounce } from './hooks/useDebounce';
import { authService } from './services/authService';
import { isProxyConfigured } from './services/aiCore';
import { isSupabaseConfigured } from './services/supabaseConfig';
import { subscribeQuotaWarnings, subscribeAiNotices } from './services/quotaNotifier';
import {
  acceptAgreement,
  isAgreementBlocking,
  markQuickStartSeen,
  needsAgreement,
  needsQuickStart,
} from './services/agreementService';
import { AGREEMENT_VERSION } from './data/legalContent';
import { fetchRemoteSampleAnswers, isCurriculumRemote } from './services/curriculumService';
import { savePromptContribution, requestQualityScreen } from './services/contributionService';
import { visibleCourses } from './utils/courseVisibility';
import { User, WritingMode } from './types';
import type { StatePath, SyllabusCrumb } from './types';
import {
  canContributeToLibrary,
  canCreateCurriculum,
  canCurateContent,
  canModerate,
  isSystemAdmin,
} from './utils/permissions';
import { isCourseDemandAvailable } from './services/courseDemandService';
import {
  checkoutSessionIdFrom,
  isEvalLimitReached,
  evalLimitMessage,
  refreshFreeEvalCount,
  requestUpgrade,
  syncCheckoutSession,
  PLAN_LABELS,
  isFeatureLocked,
  isQuestionTierLocked,
} from './services/entitlements';
import { guardianCheckoutSuccessMessage } from './services/guardianService';
import { readStoredWritingMode, writeStoredWritingMode } from './utils/writingModeStore';
import { showsVerbReference } from './utils/verbReferenceVisibility';
import FocusArrangementSwitch from './components/FocusArrangementSwitch';
import { Compass, Sparkles, Layers, UploadCloud, Minimize, ChevronUp, Pencil } from 'lucide-react';
import { apiMonitor } from './services/geminiService';
import CommandVerbHierarchy from './components/CommandVerbHierarchy';
import BillingAlertBanner from './components/BillingAlertBanner';
import SeatOverageNotice from './components/SeatOverageNotice';
import UpdateAvailableBanner from './components/UpdateAvailableBanner';
import SyllabusNavBar from './components/SyllabusNavBar';
import AssignmentLinkModal from './components/AssignmentLinkModal';
import ParentWorkspaceBar from './components/guardian/ParentWorkspaceBar';
import { loadUserProfile, STORAGE_KEYS } from './utils/storageUtils';
import {
  ASSIGNMENT_MODE_PARAM,
  ASSIGNMENT_PARAM,
  buildAssignmentLink,
  parseAssignmentMode,
  parseAssignmentParam,
  resolveAssignmentPath,
} from './utils/assignmentLink';
import {
  getDotPointLabel,
  parseSubItemsFromDescription,
  wholeSampleMark,
} from './utils/dataManagerUtils';
import { promptBandForMark } from './utils/guideBands';
import { findAndUpdateItem } from './utils/stateUtils';

const StudentSubjectsModal = lazy(() => import('./components/StudentSubjectsModal'));

const AnimatedBackground: React.FC = () => {
  return (
    <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden="true">
      <div className="absolute inset-0 bg-[rgb(var(--color-bg-base))]" />
      <AmbientAurora />
      <div
        className="absolute inset-0 opacity-[0.03] light:opacity-[0.02] mix-blend-overlay"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)' opacity='1'/%3E%3C/svg%3E")`,
        }}
      />
      {/* Focus Mode ambience: fades in via the `body.focus-mode` class (see
          index.css). Sits above the opaque base here, below all app content. */}
      <div className="focus-ambient absolute inset-0" />
    </div>
  );
};

interface AuthenticatedAppProps {
  user: User;
  onUpdateUser: (user: User) => void;
  handleLogout: () => void;
  /** Takes a guest to sign in, keeping the response they have open to offer afterwards. */
  onGuestSignIn: (open?: { promptId: string; text: string }) => void;
  /** Set only for a parent browsing questions: returns them to their dashboard. */
  onLeaveBrowse?: () => void;
  showToast: (
    message: string,
    type: 'success' | 'error' | 'warning' | 'info',
    action?: { label: string; onClick: () => void }
  ) => void;
}

const AuthenticatedApp: React.FC<AuthenticatedAppProps> = ({
  user,
  onUpdateUser,
  handleLogout,
  onGuestSignIn,
  onLeaveBrowse,
  showToast,
}) => {
  const {
    courses,
    cacheScope,
    updateCourses,
    storageStatus,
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
    handleContributeSampleAnswer,
    handleImportCourses,
    handleImportTopic,
    handleClearAllData,
    handleResetToDefault,
    handlePublishToLibrary,
    handleImportFromLibrary,
    handleDeleteFromLibrary,
    handleMoveTopic,
    persistNow,
    stashPendingDraft,
    foreignDrafts,
    savedDrafts,
    announceDraftChanges,
  } = useSyllabusData({
    showToast,
    accountId: user.accountId,
    isGuest: user.role === 'guest',
    deferSamples: !canCurateContent(user.role),
  });

  // Every user-facing surface — the navigator (PromptSelector, Workspace) AND
  // the current-selection resolution below — only ever sees published
  // courses; draft courses stay visible to admins alone (for whom this list
  // is identical to `courses`, since canCreateCurriculum already grants them
  // everything). ContentAuditModal/DataManagerModal (admin-gated curation
  // tools, reached only via isSystemAdmin/canCreateCurriculum-gated entry
  // points) intentionally keep the raw, unfiltered `courses` passed to
  // AppModals below so an admin can manage draft content directly. This must
  // be computed BEFORE useNavigation: feeding it the raw list here would let
  // a stale saved `statePath`, or the "no saved path yet" default, resolve
  // straight into a draft course's content for a non-admin — the picker
  // would show nothing selected while Workspace quietly rendered the hidden
  // course anyway.
  const navigatorCourses = useMemo(
    () => hidePastHsc(visibleCourses(courses, user.role)),
    [courses, user.role]
  );

  // The AI generators calibrate against the library's real past HSC questions
  // (utils/pastPaperCalibration.ts); they read it from here rather than through
  // every modal that calls one.
  useEffect(() => registerCalibrationLibrary(courses), [courses]);

  const {
    statePath,
    setStatePath,
    handlePathChange,
    currentCourse,
    currentTopic,
    currentSubTopic,
    currentDotPoint,
    currentPrompt,
  } = useNavigation(navigatorCourses, isReady);
  const pendingSampleAnswersId = currentPrompt?.pendingSampleAnswersId;
  const [failedSamplePromptId, setFailedSamplePromptId] = useState<string>();
  const [sampleRetry, setSampleRetry] = useState(0);
  const retrySampleAnswers = useCallback(() => setSampleRetry((attempt) => attempt + 1), []);
  const sampleAnswersFailed = Boolean(
    pendingSampleAnswersId && failedSamplePromptId === pendingSampleAnswersId
  );

  useEffect(() => {
    if (!pendingSampleAnswersId) return;
    let active = true;
    setFailedSamplePromptId(undefined);
    void fetchRemoteSampleAnswers(pendingSampleAnswersId).then(
      (answers) => {
        if (!active) return;
        updateCourses((draft) => {
          findAndUpdateItem(draft, statePath, (prompt) => {
            if (prompt.pendingSampleAnswersId !== pendingSampleAnswersId) return;
            const fetchedIds = new Set(answers.map((answer) => answer.id));
            const localAnswers =
              prompt.sampleAnswers?.filter((answer) => !fetchedIds.has(answer.id)) ?? [];
            prompt.sampleAnswers = [...answers, ...localAnswers].map((answer) => {
              const mark = wholeSampleMark(answer.mark, prompt.totalMarks);
              return { ...answer, mark, band: promptBandForMark(prompt, mark) };
            });
            delete prompt.pendingSampleAnswersId;
          });
        });
      },
      () => {
        if (active) setFailedSamplePromptId(pendingSampleAnswersId);
      }
    );
    return () => {
      active = false;
    };
  }, [pendingSampleAnswersId, sampleRetry, statePath, updateCourses]);

  const currentSelection = useMemo(
    () => ({
      currentCourse,
      currentTopic,
      currentSubTopic,
      currentDotPoint,
      currentPrompt,
    }),
    [currentCourse, currentTopic, currentSubTopic, currentDotPoint, currentPrompt]
  );

  /**
   * The syllabus path, built once and shared by both surfaces that draw it —
   * the collapsed navigator bar and the workspace breadcrumb. They used to
   * construct it separately, which is how one of them came to print the
   * syllabus year and the other did not.
   *
   * Memoised because it is also the identity `Workspace` and
   * `WorkspaceRightPanel` memoise on: as a fresh literal it re-ran the
   * breadcrumb's scroll effect and defeated the hierarchy-context `useMemo` on
   * every keystroke.
   */
  /**
   * Bumped by every crumb press, so the focus handoff below has an edge to
   * react to even when nothing else about the app's shape changes.
   *
   * A crumb pressed while the navigator is already open clears `promptId` and
   * unmounts `Workspace` — taking the pressed button with it — but leaves
   * `isNavCollapsed` exactly where it was, so an effect watching only that
   * seam never runs and focus lands on `<body>`. Counting the presses gives
   * both breadcrumb instances one trigger; the effect then does the work
   * once, whether one edge moved or both.
   */
  const [crumbJumps, setCrumbJumps] = useState(0);
  const handleCrumbJump = useCallback(
    (patch: Partial<StatePath>) => {
      handlePathChange(patch);
      setCrumbJumps((n) => n + 1);
    },
    [handlePathChange]
  );

  const syllabusCrumbs: SyllabusCrumb[] = useMemo(() => {
    const year = resolveSyllabusYear(currentCourse, statePath.syllabusYear);
    return [
      {
        label: currentCourse?.name || 'Course',
        // The year rides on the course crumb rather than taking a step of its
        // own: it is which syllabus this course name means, not a level
        // between the course and its topics. Named only when it is not the
        // Year 12 default, so the common case stays quiet — and carried as a
        // badge rather than a suffix, so `label` stays the course's actual
        // name for the PDF export and the AI hierarchy context.
        badge: year === 'year12' ? undefined : yearShortLabel(year),
        onClick: () =>
          handleCrumbJump({
            topicId: undefined,
            subTopicId: undefined,
            dotPointId: undefined,
            promptId: undefined,
            selectedSubItems: undefined,
          }),
      },
      {
        label: currentTopic?.name || 'Topic',
        onClick: () =>
          handleCrumbJump({
            subTopicId: undefined,
            dotPointId: undefined,
            promptId: undefined,
            selectedSubItems: undefined,
          }),
      },
      {
        label: currentSubTopic?.name || 'Sub-Topic',
        onClick: () =>
          handleCrumbJump({
            dotPointId: undefined,
            promptId: undefined,
            selectedSubItems: undefined,
          }),
      },
      {
        // The statement, not the statement plus its focus-area list — a
        // breadcrumb is a place name.
        label: getDotPointLabel(currentDotPoint) || 'Dot Point',
        onClick: () => handleCrumbJump({ promptId: undefined }),
      },
    ];
  }, [
    currentCourse,
    currentTopic,
    currentSubTopic,
    currentDotPoint,
    statePath.syllabusYear,
    handleCrumbJump,
  ]);

  const [isFocusMode, setIsFocusMode] = useState(false);
  // Writing experience: 'coach' surfaces live feedback (highlighting, insights,
  // exemplars); 'exam' simulates HSC exam conditions (no assistance, timed).
  // A reload mid-sitting comes back to Exam, if this tab was in Exam and the
  // plan still allows it. Remembered per tab (see utils/writingModeStore).
  const [writingMode, setWritingMode] = useState<WritingMode>(() =>
    readStoredWritingMode() === 'exam' && !isFeatureLocked('examMode') ? 'exam' : 'coach'
  );
  useEffect(() => writeStoredWritingMode(writingMode), [writingMode]);
  // A plan that no longer includes Exam drops the sitting to Coach. Checked on
  // every render, so a plan change that arrives later is caught too.
  useEffect(() => {
    if (writingMode === 'exam' && isFeatureLocked('examMode')) setWritingMode('coach');
  });
  // The syllabus navigator folds into a breadcrumb once a question is chosen so
  // the screen belongs to the writing; "Change" re-opens it.
  const [isNavExpanded, setIsNavExpanded] = useState(true);
  // A phone shows the navigator's curation rows only while a curator has asked
  // for them (the toggle beside "Hide navigator"): they are most of the height
  // of the navigator there, and a teacher rarely edits on a phone. Lives here,
  // not in PromptSelector, because the toggle is rendered beside a button this
  // file owns.
  const [isEditingSyllabus, setIsEditingSyllabus] = useState(false);
  const [isAuditModalOpen, setIsAuditModalOpen] = useState(false);
  /**
   * The audit studio can be closed while one of its batches is still running,
   * and the batch carries on. That only works if the component stays mounted:
   * it owns the run through `useBatchRun`, which aborts on unmount, so
   * unmounting it on close would quietly cancel the very run the admin chose
   * to walk away from. It reports its own run state here, and stays mounted
   * (rendering nothing) until the run ends.
   */
  const [isAuditRunning, setIsAuditRunning] = useState(false);
  const [isReviewQueueOpen, setIsReviewQueueOpen] = useState(false);
  const [isUsageDashboardOpen, setIsUsageDashboardOpen] = useState(false);
  const [isRuntimeKeyOpen, setIsRuntimeKeyOpen] = useState(false);
  const [isClassInsightsOpen, setIsClassInsightsOpen] = useState(false);
  const [isStudentProgressOpen, setIsStudentProgressOpen] = useState(false);
  const [isTeacherHubOpen, setIsTeacherHubOpen] = useState(false);
  const [staffRegistration, setStaffRegistration] = useState<StaffRegistrationKind | null>(() =>
    user.accountId ? readStaffRegistration() : null
  );
  const openStaffRegistration = (kind: StaffRegistrationKind) => {
    setStaffRegistrationPath(kind);
    setStaffRegistration(kind);
  };
  const closeStaffRegistration = () => {
    setStaffRegistration(null);
    setStaffRegistrationPath(null);
  };
  const [isSubmittingPrompt, setIsSubmittingPrompt] = useState(false);

  // Shared-library contribution is only meaningful when Supabase is configured
  // and the role contributes at all (see canContributeToLibrary).
  const canContribute = isCurriculumRemote() && canContributeToLibrary(user.role);

  const handleSubmitPromptToLibrary = async () => {
    if (!currentPrompt || !statePath.dotPointId) return;
    setIsSubmittingPrompt(true);
    try {
      // Save FIRST, then ask the server to screen what was saved. The order is
      // the point: the score triages the review queue, so it is the server's to
      // decide — it reads the stored question back and reaches its own verdict,
      // rather than taking a number from here. A screen that cannot run leaves
      // the row unscored, which puts it at the front of the queue.
      const { id, scenarioImage } = await savePromptContribution(
        statePath.dotPointId,
        currentPrompt,
        'pending'
      );

      // Persist a newly-resolved storagePath back onto local state so a
      // second submission of the same prompt doesn't re-upload unchanged
      // image bytes. Before the screen below, not after: that is a model call,
      // and nothing local should wait on it.
      if (
        scenarioImage?.storagePath &&
        scenarioImage.storagePath !== currentPrompt.scenarioImage?.storagePath
      ) {
        updateCourses((draft) => {
          findAndUpdateItem(draft, statePath, (prompt) => {
            prompt.scenarioImage = scenarioImage;
          });
        });
      }

      const quality = await requestQualityScreen('prompt', id);

      if (quality && quality.score < 50) {
        showToast(
          `Submitted for review — AI quality score ${quality.score}/100, so a reviewer will take a close look.`,
          'info'
        );
      } else if (quality) {
        showToast(`Submitted for review (AI quality score ${quality.score}/100).`, 'success');
      } else {
        showToast('Submitted to the shared library for review.', 'success');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Submission failed.', 'error');
    } finally {
      setIsSubmittingPrompt(false);
    }
  };

  const {
    activeModals,
    modalProps,
    openModal,
    closeModal,
    isModalOpen,
    requestRename,
    confirmRename: onConfirmRename,
    cancelRename,
    requestDelete,
    confirmDelete: onConfirmDelete,
    cancelDelete,
    showConfirmation,
    handleConfirmAction,
    cancelConfirmation,
    showQualityCheck,
    closeQualityCheck,
    requestCourseUnlock,
  } = useModalManager({
    /**
     * Rename, then drop any Active Focus the new wording no longer offers.
     *
     * A dot point's focus areas are read from its description, so editing the
     * wording can delete the very phrase the current selection narrows
     * generated questions to. Left alone the app kept briefing the AI on a
     * focus area that no longer exists anywhere in the syllabus, with nothing
     * on screen saying so — the same guard FocusAreaEditorModal already applies
     * when the list is edited directly.
     */
    onRename: useCallback(
      (target: { type: string; id: string }, newName: string) => {
        confirmRename(target, newName);
        if (target.type !== 'dotPoint' || target.id !== statePath.dotPointId) return;
        const selected = statePath.selectedSubItems;
        if (!selected?.length) return;
        // The teacher may have pinned the old list (RenameModal's "keep"), in
        // which case the override wins and nothing here needs to change.
        const dotPoint = courses
          .flatMap((c) => c.topics)
          .flatMap((t) => t.subTopics)
          .flatMap((st) => st.dotPoints)
          .find((dp) => dp.id === target.id);
        if (dotPoint?.focusAreas) return;
        const next = parseSubItemsFromDescription(newName);
        const stillValid = selected.filter((item) => next.includes(item));
        if (stillValid.length !== selected.length) {
          handlePathChange({ selectedSubItems: stillValid.length ? stillValid : undefined });
        }
      },
      [confirmRename, statePath, courses, handlePathChange]
    ),
    // Stable reference: an inline arrow here would be recreated on every App
    // render, cascading through useModalManager's confirmDelete into the
    // memoised handler bags and defeating Workspace's React.memo.
    onDelete: useCallback(
      (target: { type: string; id: string; name: string }) => {
        const newPath = confirmDelete(statePath, target);
        setStatePath(newPath);
      },
      [confirmDelete, statePath, setStatePath]
    ),
  });

  useEffect(() => {
    if (
      !staffRegistration &&
      !isTeacherHubOpen &&
      isReady &&
      !isDiscoveryInProgress &&
      courses.length === 0 &&
      discoveredDocs.length > 0
    ) {
      openModal('manifestImport');
    }
  }, [
    staffRegistration,
    isTeacherHubOpen,
    isReady,
    isDiscoveryInProgress,
    courses.length,
    discoveredDocs.length,
    openModal,
  ]);

  const aiRequiresSignIn = user.role === 'guest' && isSupabaseConfigured && isProxyConfigured();

  const {
    resultSave,
    evaluationResult,
    evaluatedAnswer,
    setEvaluationResult,
    isEvaluating,
    evaluationError,
    evaluate,
    isEnriching,
    enrichError,
    setEnrichError,
    isImproving,
    improveAnswerError,
    improveAnswer,
    improvement,
    setImprovement,
    showImprovementReview,
    setShowImprovementReview,
    improvementReviewLeadsToFeedback,
    activeBackgroundTask,
    handleGenerateScenario,
    isGeneratingScenario,
    generateScenarioError,
    handleRegenerateKeywords,
    isRegeneratingKeywords,
    regenerateKeywordsError,
    recalibrateSamples,
    handleSuggestKeywords,
    isSuggestingKeywords,
    suggestKeywordsError,
    suggestOutcomesForPrompt,
    generateDotPointsForSubTopic,
    handleStartFullSyllabusImport,
    resetEvaluation,
    handleFeedbackSubmit,
    attemptHistory,
    resultAttempts,
    tryAgain,
    startTryAgain,
    endTryAgain,
  } = useGemini({
    persistMarkedLibrary: persistNow,
    showToast,
    updateCourses,
    statePath,
    currentPrompt,
    currentCourse,
    aiRequiresSignIn,
    // Stable reference — an inline arrow here destabilised handleApiError and,
    // through it, every generation handler in useGemini on each App render,
    // defeating Workspace's React.memo.
    onApiKeyInvalid: useCallback(
      () => showToast('The AI service did not accept that request.', 'error'),
      [showToast]
    ),
    user,
    onUpdateUser,
    // Stable for the same reason as onApiKeyInvalid above. Inline, it rebuilt every AI handler on
    // each keystroke, which also cancelled a background enrichment as soon as the student typed.
    onCourseLocked: useCallback(
      (id: string) => requestCourseUnlock(id, true),
      [requestCourseUnlock]
    ),
  });

  const globalLoadingMessage = useMemo(() => {
    // NOTE: `isEvaluating` and `isImproving` are deliberately NOT here either.
    // Both already have a wait of their own, in the place the work is
    // happening: the marking veil sits over the writing card and reports the
    // real phases the request goes through (EvaluationProgressBar), and the
    // upgrade veil sits over the report it is rewriting (EvaluationDisplay).
    // Adding the whole-screen card on top meant two different blurred panes
    // for one action, one of them hiding the other's progress.
    // NOTE: `isEnriching` is deliberately NOT here. Enrichment (fetching a
    // prompt's missing scenario / keywords / outcomes) is a *background* task
    // that fires automatically on prompt selection — blocking the whole screen
    // with a modal for it froze the UI whenever the AI was slow or unreachable.
    // It now surfaces as a subtle, non-blocking inline indicator in the prompt
    // header instead (PromptDisplay `isEnriching`).
    // NOTE: `isGeneratingScenario` is deliberately NOT here for the same
    // reason. The question card covers its own scenario with a wait while it is
    // written (PromptDisplay), and the whole-screen card on top hid it.
    // The two left say what is happening in the reader's words; "analysing"
    // also tells LoadingIndicator which drawing to show (its `sniffTask`).
    if (isRegeneratingKeywords) return 'Analysing the syllabus terms';
    if (isSuggestingKeywords) return 'Analysing the syllabus for more terms';
    return null;
  }, [isRegeneratingKeywords, isSuggestingKeywords]);

  const quotaError = useMemo(() => {
    const errors = [
      evaluationError,
      enrichError,
      improveAnswerError,
      generateScenarioError,
      regenerateKeywordsError,
      suggestKeywordsError,
    ];
    return errors.find((e) => e && e.includes('Usage Limit Reached')) || null;
  }, [
    evaluationError,
    enrichError,
    improveAnswerError,
    generateScenarioError,
    regenerateKeywordsError,
    suggestKeywordsError,
  ]);

  // The course name a "request this course" click arrived with, if any.
  const [courseRequestPrefill, setCourseRequestPrefill] = useState('');
  // The course library adds shipped courses to the library on this device. A library
  // loaded from Supabase is the shared one, reloaded on every visit, so a course added
  // to it locally would be gone on the next load: the library is not offered there.
  const courseLibraryAvailable = isReady && storageStatus !== 'Supabase';
  const [userAnswer, setUserAnswer] = useState('');
  const debouncedUserAnswer = useDebounce(userAnswer, 1000);

  // What this student wrote as a guest just before signing in, waiting to be offered to them.
  const [guestDraft, setGuestDraft] = useState(() => claimGuestDraft(user.accountId));
  const offeredGuestDraft =
    guestDraft && guestDraft.promptId === currentPrompt?.id && guestDraft.text !== userAnswer
      ? guestDraft
      : null;
  const settleGuestDraft = useCallback(() => {
    clearGuestDraft();
    setGuestDraft(null);
  }, []);

  // Read when pressed: the sign-in toast can be on screen while the student is still typing.
  const openResponse = useRef<{ promptId: string; text: string } | undefined>(undefined);
  openResponse.current = currentPrompt && { promptId: currentPrompt.id, text: userAnswer };
  const signInFromGuest = useCallback(() => onGuestSignIn(openResponse.current), [onGuestSignIn]);

  // Unsubmitted responses on the account, so a second device can pick one up (#619). Only a
  // signed-in account on the shared library syncs; guests and local libraries never do.
  const draftSync = useDraftSync({
    enabled: !!user.accountId && user.role !== 'guest' && isCurriculumRemote(),
    scope: user.accountId,
    ready: isReady,
    courses,
    openDraft: openResponse.current,
    updateCourses,
    announceDraftChanges,
  });

  // Another tab wrote a newer draft to the question open here: show it, unless this question's text
  // has been typed in since (then the student's own words stand, and the next save keeps them).
  useEffect(() => {
    if (!foreignDrafts || !currentPrompt) return;
    const change = foreignDrafts.changes.find((c) => c.promptId === currentPrompt.id);
    if (!change || userAnswer !== (change.previous ?? '')) return;
    setUserAnswer(change.userDraft);
  }, [foreignDrafts]);
  const [newlyAddedIds, setNewlyAddedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (newlyAddedIds.size === 0) return;
    const timer = setTimeout(() => setNewlyAddedIds(new Set()), 5000);
    return () => clearTimeout(timer);
  }, [newlyAddedIds]);

  const courseUnlockGate = useCourseUnlockGate(user);
  const courseUnlockPrice = useCourseUnlockPrice();
  const {
    selection: mySubjects,
    setSelection: setMySubjects,
    loaded: subjectsLoaded,
  } = useStudentSubjects(user);
  const [subjectsOpen, setSubjectsOpen] = useState(false);
  const [catalogueLoading, setCatalogueLoading] = useState(false);
  const [catalogueError, setCatalogueError] = useState(false);
  const [subjectOffers, setSubjectOffers] = useState<ShippedCourseOffer[]>([]);
  const [subjectVisit, setSubjectVisit] = useState<{ id: string; unlock?: boolean } | null>(null);
  const subjectSaveInProgress = useRef(false);
  const offeredOnboarding = useRef(false);
  const [hasIncomingWork] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    return (
      query.has(ASSIGNMENT_PARAM) ||
      query.has('checkout') ||
      Boolean(parseCourseUnlockReturn(window.location.hash))
    );
  });

  useEffect(() => {
    // Choosing subjects can open another question, so the words written as a guest come first,
    // as an assignment link does. The subjects are offered on the next visit.
    if (offeredGuestDraft) offeredOnboarding.current = true;
    if (
      offeredOnboarding.current ||
      staffRegistration ||
      hasIncomingWork ||
      user.role !== 'user' ||
      (!user.accountId && !courseUnlocksTestSite()) ||
      !isReady ||
      !subjectsLoaded ||
      mySubjects ||
      activeModals.size > 0 ||
      navigatorCourses.length === 0
    )
      return;
    offeredOnboarding.current = true;
    setSubjectsOpen(true);
  }, [
    activeModals,
    hasIncomingWork,
    isReady,
    mySubjects,
    navigatorCourses.length,
    offeredGuestDraft,
    subjectsLoaded,
    staffRegistration,
    user.accountId,
    user.role,
  ]);

  // First run: open the quick-start guide once — for a genuinely new account,
  // or after the guide is re-versioned. It is marked as seen on OPEN rather
  // than on close, so someone who dismisses it immediately is not greeted by
  // it again on the next render.
  //
  // A new student meets the subject picker first. The guide's first step is the
  // navigator, which is empty until subjects are chosen, so the guide waits while
  // the picker is pending or open, and opens once the picker is closed, saved or
  // skipped. This effect sits after the subject offer above so the two read the
  // same state.
  const quickStartShownRef = useRef(false);
  // The local first run offers the curriculum import the same way: it opens from its
  // own effect above, so the guide holds while that import is due, open, or has not
  // yet been shown. It opens once the import has been shown and closed.
  const manifestOpen = activeModals.has('manifestImport');
  const [manifestShown, setManifestShown] = useState(false);
  useEffect(() => {
    if (manifestOpen) setManifestShown(true);
  }, [manifestOpen]);
  const manifestHold =
    !staffRegistration &&
    !isTeacherHubOpen &&
    (isDiscoveryInProgress ||
      (courses.length === 0 && discoveredDocs.length > 0 && (manifestOpen || !manifestShown)));
  const subjectPickerPending =
    !offeredOnboarding.current &&
    user.role === 'user' &&
    (Boolean(user.accountId) || courseUnlocksTestSite()) &&
    !hasIncomingWork &&
    !staffRegistration &&
    (!isReady || !subjectsLoaded || (!mySubjects && navigatorCourses.length > 0));
  useEffect(() => {
    // Not before the app is ready: until then the account that decides whether
    // the picker comes first is not known yet.
    if (
      !isReady ||
      staffRegistration ||
      isTeacherHubOpen ||
      quickStartShownRef.current ||
      !needsQuickStart(user) ||
      subjectsOpen ||
      subjectPickerPending ||
      manifestHold
    )
      return;
    quickStartShownRef.current = true;
    openModal('quickStart');
    markQuickStartSeen(user)
      .then(onUpdateUser)
      .catch(() => {
        /* Non-critical — the guide simply greets them once more. */
      });
  }, [
    user,
    openModal,
    onUpdateUser,
    isReady,
    staffRegistration,
    isTeacherHubOpen,
    subjectsOpen,
    subjectPickerPending,
    manifestHold,
  ]);

  useEffect(() => {
    if (!subjectsOpen || user.accountId || storageStatus === 'Supabase') return;
    let active = true;
    setCatalogueError(false);
    setCatalogueLoading(true);
    void loadCourseLibrary()
      .then(
        (offers) => {
          if (active) setSubjectOffers(offers);
        },
        () => {
          if (active) setCatalogueError(true);
        }
      )
      .finally(() => {
        if (active) setCatalogueLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadCourseLibrary, storageStatus, subjectsOpen, user.accountId]);

  const subjectCatalogue = useMemo(() => {
    const index = new Map(navigatorCourses.map((course) => [course.id, course]));
    if (!user.accountId && storageStatus !== 'Supabase') {
      for (const { id, course } of subjectOffers) {
        if (!index.has(id) && course.status !== 'draft') index.set(id, course);
      }
    }
    return [...index.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [navigatorCourses, storageStatus, subjectOffers, user.accountId]);

  const subjectsFirst = useMemo(() => {
    const preferred = new Set(mySubjects?.ids);
    return [
      ...navigatorCourses.filter((course) => preferred.has(course.id)),
      ...navigatorCourses.filter((course) => !preferred.has(course.id)),
    ];
  }, [mySubjects, navigatorCourses]);

  const saveSubjects = async (
    selection: StudentSubjects,
    target?: { id: string; unlock?: boolean }
  ) => {
    if (subjectSaveInProgress.current) return;
    subjectSaveInProgress.current = true;
    const stored = await saveStudentSubjects(user, selection);
    subjectSaveInProgress.current = false;
    if (stored === 'failed') {
      showToast('Subject preferences could not be saved. Try again.', 'error');
      return;
    }
    setMySubjects(selection);
    setSubjectsOpen(false);
    if (stored === 'device' && user.accountId) {
      showToast('Subjects saved on this device. Save again in My subjects to sync them.', 'info');
    }
    if (!user.accountId && storageStatus !== 'Supabase') {
      const existing = new Set(navigatorCourses.map((course) => course.id));
      const added = subjectOffers.filter(
        ({ id }) => selection.ids.includes(id) && !existing.has(id)
      );
      if (added.length) addShippedCourses(added);
    }
    const visit =
      target ??
      (selection.primaryId && selection.primaryId !== mySubjects?.primaryId
        ? { id: selection.primaryId }
        : null);
    if (visit) setSubjectVisit(visit);
  };

  // Wait for a newly imported local subject to be present in the navigation tree.
  useEffect(() => {
    if (!subjectVisit) return;
    const course = navigatorCourses.find((item) => item.id === subjectVisit.id);
    if (!course) return;
    setSubjectVisit(null);
    if (currentCourse?.id !== course.id || !currentPrompt) {
      let path: StatePath = { courseId: course.id };
      findQuestion: for (const topic of course.topics) {
        for (const sub of topic.subTopics) {
          for (const point of sub.dotPoints) {
            const prompt = point.prompts.find(
              (item) => !isQuestionTierLocked(getPromptTermInfo(item).tier, user)
            );
            if (!prompt) continue;
            path = {
              courseId: course.id,
              syllabusYear: yearOfTopic(topic),
              topicId: topic.id,
              subTopicId: sub.id,
              dotPointId: point.id,
              promptId: prompt.id,
            };
            break findQuestion;
          }
        }
      }
      setStatePath(path);
    }
    if (subjectVisit.unlock) requestCourseUnlock(course.id);
  }, [
    currentCourse?.id,
    currentPrompt,
    navigatorCourses,
    requestCourseUnlock,
    setStatePath,
    subjectVisit,
    user,
  ]);

  useCourseUnlockSession({
    user,
    courses,
    showToast,
    onUnlocked: (id) => {
      if (navigatorCourses.some((course) => course.id === id)) setSubjectVisit({ id });
    },
  });

  const courseLockNotice =
    currentCourse && courseUnlockGate.isLocked(currentCourse.id) ? (
      <CourseLockNotice
        courseName={currentCourse.name}
        priceText={courseUnlockPrice?.display}
        onUnlock={() => requestCourseUnlock(currentCourse.id)}
      />
    ) : undefined;

  const handleEvaluate = useCallback(() => {
    if (!currentPrompt || !userAnswer.trim()) return;
    if (aiRequiresSignIn) {
      showToast('Sign in for AI marking. You can keep writing as a guest.', 'info', {
        label: 'Sign in',
        onClick: signInFromGuest,
      });
      return;
    }
    if (currentPrompt.pendingSampleAnswersId) {
      showToast(
        sampleAnswersFailed
          ? 'Retry loading sample answers before marking this response.'
          : 'Sample answers are loading for this question.',
        'info',
        sampleAnswersFailed ? { label: 'Retry', onClick: retrySampleAnswers } : undefined
      );
      return;
    }
    // A locked course is refused before any quota is spent, so the unlock prompt
    // opens here rather than after a server 402. With unlocks off this is never true.
    if (currentCourse && isCourseLocked(currentCourse.id, user, getOwnedCourseUnlocks())) {
      requestCourseUnlock(currentCourse.id, true);
      return;
    }
    if (isEvalLimitReached(user)) {
      // Shared with the server-refusal path in useGemini, so the same event is
      // described the same way whichever side catches it. Reads the live figure
      // — a deployment override, or the limit the server itself last reported —
      // not the number compiled into this bundle.
      showToast(evalLimitMessage(), 'info');
      // `fullFeedback` because marking has no feature key of its own (it is
      // metered by count, not gated by plan); the reason is what makes the
      // prompt describe the limit rather than the criterion breakdown.
      requestUpgrade('fullFeedback', 'dailyLimit');
      return;
    }
    // Handing in ends the sitting. Exam Mode puts the aids away and runs the clock
    // until the response is submitted for marking, and the placard promises the aids
    // come back then. So the workspace goes back to Coach as it goes for marking:
    // the clock keeps the time it had reached, because Coach waits for writing.
    if (writingMode === 'exam') setWritingMode('coach');
    evaluate(userAnswer, currentPrompt);
  }, [
    currentPrompt,
    currentCourse,
    userAnswer,
    user,
    showToast,
    evaluate,
    requestCourseUnlock,
    aiRequiresSignIn,
    sampleAnswersFailed,
    retrySampleAnswers,
    writingMode,
  ]);

  // The course turned out to be included after all (the server's 409 course_included):
  // the marking the student asked for simply goes ahead.
  const proceedAfterCourseIncluded = useCallback(() => {
    if (currentPrompt && userAnswer.trim()) evaluate(userAnswer, currentPrompt);
  }, [currentPrompt, userAnswer, evaluate]);

  // The local free-evaluation mirror is spent inside useGemini, at the point
  // the marking call returns. It is deliberately NOT an effect on
  // `evaluationResult`: that object is replaced when the user rates the
  // feedback, and the effect charged them a second evaluation for it.

  // Default Focus Mode, from the same Settings: every question opens in Focus
  // Mode. Keyed on the question, not the preference — turning the setting on
  // should not throw the student out of the view they are in, and leaving
  // Focus Mode on one question must stay left until they open another.
  const defaultFocusRef = useRef(user.preferences.defaultFocusMode);
  defaultFocusRef.current = user.preferences.defaultFocusMode;
  const openPromptId = currentPrompt?.id;
  useEffect(() => {
    if (openPromptId && defaultFocusRef.current) setIsFocusMode(true);
  }, [openPromptId]);

  // Paint a calm ambient gradient on the page background while writing in Focus
  // Mode, so the mode reads as a distinct, immersive space (see index.css).
  useEffect(() => {
    document.body.classList.toggle('focus-mode', isFocusMode);
    return () => document.body.classList.remove('focus-mode');
  }, [isFocusMode]);

  // Entering or leaving Focus Mode adds/removes whole columns of the workspace.
  // Everything that sizes itself from a measurement — the two-column card sync
  // (ResizeObserver) and the viewport-derived height cap (a `resize` listener) —
  // has to re-run against the new layout, and a stale reading leaves cards
  // sized for a layout that is no longer on screen. Nudge both once the new
  // layout has been laid out (two frames: one to commit, one to measure).
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    });
    return () => {
      cancelAnimationFrame(first);
      if (second) cancelAnimationFrame(second);
    };
  }, [isFocusMode]);

  // Fold the syllabus navigator down to a breadcrumb the moment a question is
  // chosen, and re-open it whenever the selection is cleared. Keyed on the
  // selected prompt id only, so pressing "Change" (which just expands) is never
  // fought by this effect until the student actually picks a different question.
  useEffect(() => {
    setIsNavExpanded(!currentPrompt);
  }, [currentPrompt?.id]);

  const onResetApiStats = useCallback(() => apiMonitor.resetAll(), []);
  const onToggleFocusMode = useCallback(() => setIsFocusMode((f) => !f), []);

  // --- Teacher assignment links -------------------------------------------
  // Teachers copy a link to the selected question; students opening it land
  // directly on that question (see utils/assignmentLink.ts).

  const [shareAssignmentPath, setShareAssignmentPath] = useState<StatePath | null>(null);
  const handleShareAssignment = useCallback(() => {
    if (!currentPrompt) return;
    setShareAssignmentPath(statePath);
  }, [currentPrompt, statePath]);

  const copyAssignmentLink = async (mode: WritingMode) => {
    if (!shareAssignmentPath) return;
    const link = buildAssignmentLink(shareAssignmentPath, undefined, mode);
    if (!link) return;
    setShareAssignmentPath(null);
    const modeName = mode === 'exam' ? 'Exam Mode' : 'Coach Mode';
    try {
      await navigator.clipboard.writeText(link);
      showToast(`${modeName} assignment link copied.`, 'success');
    } catch {
      window.prompt(`Copy this ${modeName} assignment link:`, link);
    }
  };

  // Open an incoming assignment link once the course library is ready.
  const assignmentHandledRef = useRef(false);
  useEffect(() => {
    // First-time readers may still be importing the bundled course library.
    if (!isReady || courses.length === 0 || assignmentHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get(ASSIGNMENT_PARAM);
    if (!raw) return;
    assignmentHandledRef.current = true;
    const requestedMode = parseAssignmentMode(params.get(ASSIGNMENT_MODE_PARAM));
    const url = new URL(window.location.href);
    url.searchParams.delete(ASSIGNMENT_PARAM);
    url.searchParams.delete(ASSIGNMENT_MODE_PARAM);
    window.history.replaceState(window.history.state, '', url);

    const resolved = resolveAssignmentPath(courses, parseAssignmentParam(raw));
    if (resolved) {
      setStatePath(resolved.path);
      if (requestedMode === 'exam' && isFeatureLocked('examMode')) {
        setWritingMode('coach');
        showToast(
          'Exam Mode is unavailable on your plan. Assignment opened in Coach Mode.',
          'info'
        );
        return;
      }
      if (requestedMode) setWritingMode(requestedMode);
      const preview =
        resolved.question.length > 80 ? `${resolved.question.slice(0, 80)}…` : resolved.question;
      showToast(`Assignment loaded: "${preview}"`, 'success');
    } else {
      showToast(
        "This assignment isn't in your course library yet — ask your teacher to check the link, or load the curriculum library first.",
        'error'
      );
    }
  }, [isReady, courses, setStatePath, showToast]);

  // These handler bags are passed to the memoised Workspace. Wrapping each in
  // useMemo (with every member as a dep) keeps its reference stable except when
  // a member actually changes — so merely opening or closing a modal (which only
  // touches activeModals) no longer re-renders the whole writing area. Note:
  // `isModalOpen` is deliberately NOT in modalHandlers — nothing reads it via the
  // bag, and it changes on every modal toggle, which would defeat the memo.
  const modalHandlers = useMemo(
    () => ({
      openModal,
      closeModal,
      showConfirmation,
      requestRename,
      requestDelete,
      confirmRename: onConfirmRename,
      cancelRename,
      confirmDelete: onConfirmDelete,
      cancelDelete,
      handleConfirmAction,
      cancelConfirmation,
      showQualityCheck,
      closeQualityCheck,
      requestCourseUnlock,
    }),
    [
      openModal,
      closeModal,
      showConfirmation,
      requestRename,
      requestDelete,
      onConfirmRename,
      cancelRename,
      onConfirmDelete,
      cancelDelete,
      handleConfirmAction,
      cancelConfirmation,
      showQualityCheck,
      closeQualityCheck,
      requestCourseUnlock,
    ]
  );
  const syllabusHandlers = useMemo(
    () => ({
      handleCreateCourse,
      handleCreateTopic,
      handleCreateSubTopic,
      handleAddDotPoints,
      handleGeneratePrompt,
      confirmRename,
      confirmDelete,
      handleUpdateOutcomes,
      handleUpdateFocusAreas,
      handleSampleAnswerGenerated,
      handleUpdateSampleAnswer,
      handleDeleteSampleAnswer,
      handleContributeSampleAnswer,
      handleImportCourses,
      handleImportTopic,
      handleClearAllData,
      handleResetToDefault,
      updateCourses,
      persistNow,
      stashPendingDraft,
      discoveredDocs,
      importDiscoveredDocs,
      loadCourseLibrary,
      addShippedCourses,
      handleMoveTopic,
      onResetApiStats,
    }),
    [
      handleCreateCourse,
      handleCreateTopic,
      handleCreateSubTopic,
      handleAddDotPoints,
      handleGeneratePrompt,
      confirmRename,
      confirmDelete,
      handleUpdateOutcomes,
      handleUpdateFocusAreas,
      handleSampleAnswerGenerated,
      handleUpdateSampleAnswer,
      handleDeleteSampleAnswer,
      handleContributeSampleAnswer,
      handleImportCourses,
      handleImportTopic,
      handleClearAllData,
      handleResetToDefault,
      updateCourses,
      persistNow,
      stashPendingDraft,
      discoveredDocs,
      importDiscoveredDocs,
      loadCourseLibrary,
      addShippedCourses,
      handleMoveTopic,
      onResetApiStats,
    ]
  );
  const geminiHandlers = useMemo(
    () => ({
      evaluationResult,
      setEvaluationResult,
      handleGenerateScenario,
      handleRegenerateKeywords,
      recalibrateSamples,
      handleSuggestKeywords,
      suggestOutcomesForPrompt,
      improveAnswer,
      improvement,
      setImprovement,
      showImprovementReview,
      setShowImprovementReview,
      improvementReviewLeadsToFeedback,
      isGeneratingScenario,
      generateScenarioError,
      isRegeneratingKeywords,
      regenerateKeywordsError,
      isSuggestingKeywords,
      suggestKeywordsError,
      generateDotPointsForSubTopic,
      handleStartFullSyllabusImport,
      resetEvaluation,
      handleFeedbackSubmit,
      setEnrichError,
      attemptHistory,
      resultAttempts,
      tryAgain,
      startTryAgain,
      endTryAgain,
    }),
    [
      evaluationResult,
      setEvaluationResult,
      handleGenerateScenario,
      handleRegenerateKeywords,
      recalibrateSamples,
      handleSuggestKeywords,
      suggestOutcomesForPrompt,
      improveAnswer,
      improvement,
      setImprovement,
      showImprovementReview,
      setShowImprovementReview,
      improvementReviewLeadsToFeedback,
      isGeneratingScenario,
      generateScenarioError,
      isRegeneratingKeywords,
      regenerateKeywordsError,
      isSuggestingKeywords,
      suggestKeywordsError,
      generateDotPointsForSubTopic,
      handleStartFullSyllabusImport,
      resetEvaluation,
      handleFeedbackSubmit,
      attemptHistory,
      resultAttempts,
      tryAgain,
      startTryAgain,
      endTryAgain,
      setEnrichError,
    ]
  );

  // The header, the navigator and the breadcrumb bar are memoised, because this component renders
  // on every keystroke in the response and none of the three shows it. Their callbacks are built
  // here, each on what it really uses, so a new letter does not hand them new props.
  const headerActions = useMemo(
    () => ({
      onOpenAudit: () => setIsAuditModalOpen(true),
      onOpenReviewQueue: () => setIsReviewQueueOpen(true),
      onOpenClassInsights: () => setIsClassInsightsOpen(true),
      onOpenStudentProgress: () => setIsStudentProgressOpen(true),
      onOpenTeacherHub: () => setIsTeacherHubOpen(true),
      onOpenUsageDashboard: () => setIsUsageDashboardOpen(true),
      onOpenRuntimeKeys: () => setIsRuntimeKeyOpen(true),
    }),
    []
  );
  const openMySubjects = useCallback(() => setSubjectsOpen(true), []);
  const expandNavigator = useCallback(() => setIsNavExpanded(true), []);
  const openCourseLibrary = useCallback(() => openModal('courseLibrary'), [openModal]);
  const navigatorActions = useMemo(
    () => ({
      onAddCourse: () => openModal('courseCreator'),
      onRequestCourse: (prefill?: string) => {
        // Carries the text they searched for, so the request form
        // opens on their own words rather than an empty field.
        setCourseRequestPrefill(prefill ?? '');
        openModal('courseRequest');
      },
      onAddSubTopic: () => openModal('subTopicCreator'),
      onGeneratePrompt: () => openModal('promptGenerator'),
      onManualEntry: () => openModal('manualPrompt'),
      onEditOutcomes: () => openModal('outcomesEditor'),
      onOpenDataManager: () => openModal('dataManager'),
      onAddTopicFromSyllabus: () => openModal('topicSyllabusImport'),
      onGenerateDotPoints: () => openModal('dotPointGenerator'),
      onImportTopic: () => openModal('topicImport'),
      onImportSyllabus: () => openModal('fullSyllabusImport'),
    }),
    [openModal]
  );
  const addTopicWithContent = useCallback<PromptSelectorProps['onAddTopicWithContent']>(
    (topicName, subTopics, placement) => {
      // Created where the reader was when they asked, not where they
      // are now: this closure can be a render behind an awaited parse,
      // so it reads the place from PromptSelector, not from statePath.
      // The year is resolved there the same way the navigator
      // resolves it, `allowEmpty` and all, so an empty Year 11 does not
      // turn into a Year 12 topic.
      if (!placement.courseId) return;
      const newTopic = handleCreateTopicWithContent(
        placement.courseId,
        topicName,
        subTopics,
        placement.syllabusYear
      );
      setNewlyAddedIds((prev) => new Set(prev).add(newTopic.id));
      if (!placement.select) return;
      handlePathChange({
        topicId: newTopic.id,
        subTopicId: undefined,
        dotPointId: undefined,
        promptId: undefined,
      });
    },
    [handleCreateTopicWithContent, handlePathChange]
  );

  // The navigator is "collapsed" (shown as a breadcrumb bar) when a question is
  // selected and the student hasn't re-opened it to change their choice.
  const isNavCollapsed = !!currentPrompt && !isNavExpanded;

  // Every control in this region that destroys itself by being pressed hands
  // focus on to whatever replaced it; see the hook for which three, and why the
  // crumb count is a second trigger alongside the collapse seam.
  const { navigatorRef, expandButtonRef, noteNavigatorFocused } = useNavigatorFocusHandoff(
    isNavCollapsed,
    crumbJumps
  );

  return (
    <ViewerContext.Provider value={user}>
      {/* The app's first tab stop, and until now a keyboard user had nothing
          like it: the header put up to five controls between the page loading
          and the writing surface, on every single load, and <header> was the
          only landmark in the whole application. Invisible until focused, per
          the usual convention — it is a keyboard affordance, not chrome. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-skip-link
                   focus:px-4 focus:py-2 focus:rounded-xl focus:text-xs focus:font-bold
                   focus:uppercase focus:tracking-widest focus:bg-white focus:text-slate-900
                   focus:shadow-lg dark:focus:bg-[rgb(var(--color-bg-surface-elevated))]
                   dark:focus:text-white"
      >
        Skip to main content
      </a>

      {onLeaveBrowse && <ParentWorkspaceBar onBack={onLeaveBrowse} />}

      {/* Full-bleed banner: lives outside the max-width content container so it
          always spans the whole viewport and sits flush against the top edge
          (the old in-container version stopped 32px short on >1600px screens
          and floated below the container's top padding). */}
      {!isFocusMode && (
        <AppHeader
          user={user}
          onUpdateUser={onUpdateUser}
          storageStatus={storageStatus}
          auditRunning={isAuditRunning}
          openModal={openModal}
          onOpenMySubjects={user.role === 'user' && subjectsLoaded ? openMySubjects : undefined}
          {...headerActions}
        />
      )}

      {/* Only the padding actually changes when Focus Mode toggles. `transition-all`
          here also animated properties that keep every composited card in the
          workspace moving for half a second while the grid re-flows underneath
          them — the window in which stale tiles were being left behind. */}
      {/* `tabIndex={-1}` is what makes the skip link above actually work: without
          it the anchor scrolls the page and leaves focus behind, so the next Tab
          drops the reader straight back into the header they just skipped. */}
      <main
        id="main-content"
        tabIndex={-1}
        className={`relative max-w-[1600px] min-[1880px]:max-w-[1920px] mx-auto ${isFocusMode ? 'p-2 sm:p-4 pt-2' : 'p-4 sm:p-6 lg:p-8'} flex flex-col gap-6 transition-[padding] duration-500`}
      >
        {isFocusMode && (
          // The exit pill and, on a desktop, the layout choice beside it. One
          // centred row above the cards, in the flow (see the pill's note).
          <div className="mx-auto shrink-0 flex flex-wrap items-center justify-center gap-3">
            {/* The way out of Focus Mode, as a row above the cards. It is not pinned
                to the window: a fixed pill sat over the question text and the card
                toolbar as either scrolled beneath it, at 390px and at 1440px alike.
                In the flow it cannot cover a control, and it scrolls away with the
                page. Escape and the card's own Normal button also exit, so the pill
                is never the only way out. */}
            <button
              type="button"
              onClick={() => setIsFocusMode(false)}
              aria-label="Exit focus mode"
              title="Exit focus mode (Esc)"
              className="max-sm:min-h-11 shrink-0 flex items-center gap-2.5 pl-3 pr-4 py-2 rounded-full bg-black/40 light:bg-white/70 backdrop-blur-xl border border-white/15 light:border-slate-300 text-white light:text-slate-700 shadow-lg hover:bg-black/60 light:hover:bg-white transition-all animate-fade-in group"
            >
              <span className="w-6 h-6 rounded-full bg-amber-500/90 flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform">
                <Minimize className="w-3.5 h-3.5 text-white" />
              </span>
              <span className="t-label whitespace-nowrap">Focus Mode</span>
              {/* There is no Escape key on a phone, so the hint is a desktop-only
                  affordance. */}
              <kbd className="max-sm:hidden text-[9px] font-bold px-1.5 py-0.5 rounded-lg bg-white/10 light:bg-slate-200 border border-white/10 light:border-slate-300 tracking-widest">
                ESC
              </kbd>
            </button>
            {currentPrompt && <FocusArrangementSwitch />}
          </div>
        )}
        {!isFocusMode && <BillingAlertBanner />}
        {!isFocusMode && <SeatOverageNotice user={user} />}
        {!isFocusMode && <UpdateAvailableBanner />}

        {!isFocusMode && isNavCollapsed && currentPrompt && (
          <SyllabusNavBar
            crumbs={syllabusCrumbs}
            prompt={currentPrompt}
            expandButtonRef={expandButtonRef}
            onExpand={expandNavigator}
            onShareAssignment={canCurateContent(user.role) ? handleShareAssignment : undefined}
          />
        )}

        {/* Same collapsible treatment as the command verb ribbon and the
            workspace's live-feedback panels: `grid-rows-[1fr]`/`[0fr]` animates
            to whatever the content actually needs, `inert` keeps the tree out
            of the tab order while it's shut without costing an unmount, and
            the navigator's own internal state (search, inline "new topic"
            form, question filter) survives a collapse/reopen instead of
            resetting on every remount. */}
        {!isFocusMode && (
          <div
            inert={isNavCollapsed}
            onFocusCapture={noteNavigatorFocused}
            // `-mt-6` while collapsed, and it is a layout fix rather than a
            // nudge. Collapsed, this wrapper is a ZERO-HEIGHT flex child of
            // the main landmark, and `gap-6` is paid between flex items whether or not
            // an item has any height — so the column paid 24px above this
            // element and 24px below it for nothing in between. Measured in
            // Chromium at 1440x900: 60px of air above the verb ribbon against
            // 36px below, in both ribbon states, and the 24px difference is
            // exactly this doubled gap.
            //
            // The fix belongs here, on the element that causes it, rather than
            // as a compensating margin on whichever block happens to sit
            // downstream — that would be the same spacing-set-in-two-places
            // fault one step further along.
            //
            // Not unmounted, which is the other obvious way to stop a
            // zero-height child paying a gap: `PromptSelector` holds ten
            // pieces of its own state (the inline new-topic form and its
            // parsed syllabus text, the question filter, the focus-area
            // editor), and the comment below records that surviving a
            // collapse/reopen is the whole reason this is a grid transition
            // and not a conditional render. Unmounting to save 24px would
            // wipe a half-typed topic every time the navigator folds.
            //
            // The margin sits inside the same `transition-all` as the rows, so
            // the collapse still animates rather than snapping 24px shut.
            className={`grid transition-all duration-700 ease-in-out ${
              isNavCollapsed ? 'grid-rows-[0fr] opacity-0 -mt-6' : 'grid-rows-[1fr] opacity-100'
            }`}
          >
            {/* The clip only needs to bite on the Y axis — it exists purely to
                make `grid-rows-[0fr]` collapse to zero height instead of just
                overflowing out the bottom. The navigator's progress rail hangs
                its step dots into its own left padding gutter, centred on the
                connecting line, and the current step's dot is scaled up past
                its layout box; when the dots used to sit further left, a plain
                `overflow-hidden` here clipped them clean in half.
                `overflow-x: visible` can't fix that paired with
                `overflow-y: hidden` — the spec silently promotes it to `auto`,
                which still clips at the box edge. Pushing the box edge out
                with matched negative margin and padding is the standard
                escape: the content's rendered position doesn't move, but
                there's 6rem of slack on each side before anything is close to
                the box boundary. */}
            <div className="overflow-hidden -mx-24 px-24">
              {/* The navigator's own landmark, so it can be reached from a
                  screen reader's landmark list; the collapsed breadcrumb names
                  its own. `tabIndex={-1}` for the same reason the main landmark
                  carries one: a programmatic focus target, never a tab stop. */}
              <nav
                ref={navigatorRef}
                tabIndex={-1}
                aria-label="Syllabus navigator"
                className="relative z-50"
              >
                <PromptSelector
                  courses={subjectsFirst}
                  user={user}
                  statePath={statePath}
                  onPathChange={handlePathChange}
                  {...navigatorActions}
                  onAddTopicWithContent={addTopicWithContent}
                  onOpenCourseLibrary={courseLibraryAvailable ? openCourseLibrary : undefined}
                  onToggleCourseStatus={handleSetCourseStatus}
                  onRenameItem={requestRename}
                  onDeleteItem={requestDelete}
                  onUpdateFocusAreas={
                    canCurateContent(user.role) ? handleUpdateFocusAreas : undefined
                  }
                  onShareAssignment={
                    canCurateContent(user.role) ? handleShareAssignment : undefined
                  }
                  newlyAddedIds={newlyAddedIds}
                  userRole={user.role}
                  isLoading={!isReady}
                  curationOpenOnPhone={isEditingSyllabus}
                />
              </nav>

              {/* The foot of the navigator. The phone-only edit toggle sits
                  beside "Hide navigator", and it has to render with NO question
                  chosen too: that is when a curator most needs the rows, and
                  "Hide navigator" is absent then. */}
              {(currentPrompt || canCurateContent(user.role)) && (
                <div className="-mt-2 flex items-center justify-end gap-2">
                  {canCurateContent(user.role) && (
                    <button
                      type="button"
                      onClick={() => setIsEditingSyllabus((v) => !v)}
                      aria-pressed={isEditingSyllabus}
                      // Hidden from `sm` up, where the curation rows are always
                      // shown and a toggle would do nothing.
                      className={`sm:hidden flex items-center gap-2 min-h-11 px-3 py-1.5 rounded-lg border transition-all text-xs font-bold ${
                        isEditingSyllabus
                          ? 'bg-blue-500/15 text-blue-300 light:text-blue-700 border-blue-500/30'
                          : 'bg-white/5 light:bg-slate-100 text-[rgb(var(--color-text-secondary))] border-white/10 light:border-slate-300 hover:bg-white/10 light:hover:bg-slate-200 hover:text-[rgb(var(--color-text-primary))]'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      {isEditingSyllabus ? 'Done editing' : 'Edit syllabus'}
                    </button>
                  )}
                  {currentPrompt && (
                    <button
                      onClick={() => setIsNavExpanded(false)}
                      className="flex items-center gap-2 min-h-11 sm:min-h-0 px-3 py-1.5 rounded-lg bg-white/5 light:bg-slate-100 text-[rgb(var(--color-text-secondary))] border border-white/10 light:border-slate-300 hover:bg-white/10 light:hover:bg-slate-200 hover:text-[rgb(var(--color-text-primary))] transition-all text-xs font-bold"
                      title="Collapse the navigator and focus on your response"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                      {/* What it does for the reader, not what it turns into:
                          "Collapse to breadcrumb" named the mechanism. */}
                      Hide navigator
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* The verb reference, rendered from ONE site in both navigator states.
            It used to live inside the branch above, which meant choosing a
            question destroyed the reference that explains that question's
            command verb: the navigator folds to a breadcrumb the moment a
            question is picked, and it took the ribbon with it. The ribbon came
            back only if the student pressed "Change", and it came back as a
            fresh mount — so its own "a deliberate collapse survives the next
            question" logic could never fire, and no end-to-end test had ever
            rendered the component at all.

            It is shut beneath the breadcrumb and open beside the dropdowns.
            Folding the navigator buys a calm page above the writing surface,
            and seven hundred pixels of reference unfolding into that space
            would hand straight back what the fold just bought. Beside the
            dropdowns, where the page is a chooser rather than a writing
            surface, it is the same browsing aid it has always been.

            Not in Exam Mode at all: it is the verb guide, which is assistance, and
            the simulated paper has none (see `showsVerbReference`). */}
        {showsVerbReference(writingMode, isFocusMode) && (
          <CommandVerbHierarchy
            currentVerb={currentPrompt?.verb}
            currentBandCeiling={currentPrompt?.bandCeiling}
            defaultOpen={!isNavCollapsed}
          />
        )}

        {currentPrompt && canContribute && !isFocusMode && (
          // No `-mt-2` here. It pulled this row 8px up into the verb ribbon's
          // own bottom margin, which is a third place setting the spacing of
          // one boundary; with the ribbon's outer margin gone and the doubled
          // gap above it neutralised, the column's own `gap-6` is the only thing
          // spacing this row and it does not need correcting.
          <div className="flex justify-end">
            <button
              onClick={handleSubmitPromptToLibrary}
              disabled={isSubmittingPrompt}
              title="Submit this question to the shared library for reviewer approval"
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-500 border border-emerald-500/30 hover:bg-emerald-500/20 transition-all text-xs font-bold disabled:opacity-50"
            >
              <UploadCloud className={`w-3.5 h-3.5 ${isSubmittingPrompt ? 'animate-pulse' : ''}`} />
              {isSubmittingPrompt ? 'Submitting…' : 'Submit to shared library'}
            </button>
          </div>
        )}

        {currentPrompt ? (
          <Workspace
            courses={navigatorCourses}
            statePath={statePath}
            currentSelection={currentSelection}
            userAnswer={userAnswer}
            debouncedUserAnswer={debouncedUserAnswer}
            setUserAnswer={setUserAnswer}
            resultSave={resultSave}
            evaluationResult={evaluationResult}
            isEvaluating={isEvaluating}
            evaluationError={evaluationError}
            isEnriching={isEnriching}
            enrichError={enrichError}
            isImproving={isImproving}
            improveAnswerError={improveAnswerError}
            evaluatedAnswer={evaluatedAnswer || userAnswer}
            handleEvaluate={handleEvaluate}
            onSignInForMarking={aiRequiresSignIn ? signInFromGuest : undefined}
            sampleAnswersFailed={sampleAnswersFailed}
            onRetrySampleAnswers={retrySampleAnswers}
            courseLockNotice={courseLockNotice}
            geminiHandlers={geminiHandlers}
            modalHandlers={modalHandlers}
            syllabusHandlers={syllabusHandlers}
            userRole={user.role}
            isFocusMode={isFocusMode}
            onToggleFocusMode={onToggleFocusMode}
            writingMode={writingMode}
            onWritingModeChange={setWritingMode}
            showBreadcrumb={!isNavCollapsed}
            crumbs={syllabusCrumbs}
            showToast={showToast}
            draftSaved={(savedDrafts.get(currentPrompt.id)?.userDraft ?? '') === userAnswer}
            draftSaveFailed={storageStatus === 'Error'}
            draftNotices={
              offeredGuestDraft || draftSync.status !== 'off' ? (
                <>
                  {offeredGuestDraft && (
                    <GuestDraftNotice
                      draft={offeredGuestDraft}
                      hasResponse={Boolean(userAnswer.trim())}
                      onUse={() => {
                        setUserAnswer((current) =>
                          current.trim()
                            ? `${current.trimEnd()}\n\n${offeredGuestDraft.text}`
                            : offeredGuestDraft.text
                        );
                        settleGuestDraft();
                      }}
                      onLeaveOut={settleGuestDraft}
                    />
                  )}
                  {draftSync.status !== 'off' && (
                    <DraftSyncPanel
                      key={currentPrompt.id}
                      status={draftSync.status}
                      conflict={draftSync.conflicts.get(currentPrompt.id)}
                      localText={userAnswer}
                      copies={draftSync.copies.get(currentPrompt.id) ?? []}
                      error={draftSync.actionError}
                      onKeepThisVersion={() => void draftSync.keepThisVersion(currentPrompt.id)}
                      onUseOtherVersion={() => void draftSync.useOtherVersion(currentPrompt.id)}
                      onUseCopy={(copyId) => void draftSync.useCopy(copyId)}
                      onDeleteCopy={(copyId) => void draftSync.deleteCopy(copyId)}
                      onDismissError={draftSync.clearActionError}
                    />
                  )}
                </>
              ) : undefined
            }
          />
        ) : (
          <div className="min-h-[50vh] flex flex-col items-center justify-center animate-fade-in">
            <div className="text-center p-12 rounded-[48px] bg-[rgb(var(--color-bg-surface))]/40 light:bg-white border border-white/5 light:border-slate-300 relative group overflow-hidden">
              <MeshOverlay opacity="opacity-[0.05]" />
              <Compass className="w-20 h-20 text-indigo-500 mx-auto mb-8 opacity-40 group-hover:rotate-45 transition-transform duration-700" />
              <h3 className="text-3xl font-black text-white light:text-slate-900 mb-4 tracking-tighter italic">
                Ready to Write
              </h3>
              <p className="text-[rgb(var(--color-text-secondary))] light:text-slate-500 max-w-sm mx-auto font-medium">
                Choose a course, topic and question in the navigator above — your writing space will
                open here.
              </p>
              {/* `isReady` gates it: until the remote course fetch resolves,
                  `courses` is legitimately empty, and offering to create or
                  import one tells a returning student their courses do not
                  exist. */}
              {isReady && courses.length === 0 && (
                <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
                  {/* The first-run picker holds what discovery found on first run. A
                      returning library that has been emptied has no such list, so it
                      gets the course library, which reads the shipped courses afresh. */}
                  <button
                    onClick={() =>
                      openModal(
                        discoveredDocs.length > 0 || !courseLibraryAvailable
                          ? 'manifestImport'
                          : 'courseLibrary'
                      )
                    }
                    className="t-label px-8 py-3 rounded-2xl bg-indigo-600 text-white shadow-lg hover:scale-105 active:scale-[0.98] transition-all flex items-center gap-3"
                  >
                    <Sparkles className="w-4 h-4" /> Load Curriculum Library
                  </button>
                  {/* Building a course from syllabus text is course CREATION,
                      so it is admin-only here exactly as it is in the navigator
                      (canCreateCurriculum). "Load Curriculum Library" above
                      stays open to everyone: it installs the courses this build
                      ships with rather than authoring a new one, and it is the
                      only way a first-run user gets anything to write about. */}
                  {canCreateCurriculum(user.role) && (
                    <button
                      onClick={() => openModal('fullSyllabusImport')}
                      title="Build a course by pasting NESA syllabus text or fetching a syllabus URL"
                      className="t-label px-8 py-3 rounded-2xl bg-white/5 light:bg-white text-[rgb(var(--color-text-secondary))] light:text-slate-700 border border-white/10 light:border-slate-300 shadow-lg hover:scale-105 active:scale-[0.98] transition-all flex items-center gap-3"
                    >
                      <UploadCloud className="w-4 h-4" /> Import a Syllabus
                    </button>
                  )}
                  {/* Nobody is left stranded: someone who cannot create a
                      course can still say which one they need. */}
                  {!canCreateCurriculum(user.role) && isCourseDemandAvailable(user.role) && (
                    <button
                      onClick={() => {
                        setCourseRequestPrefill('');
                        openModal('courseRequest');
                      }}
                      className="t-label px-8 py-3 rounded-2xl bg-white/5 light:bg-white text-[rgb(var(--color-text-secondary))] light:text-slate-700 border border-white/10 light:border-slate-300 shadow-lg hover:scale-105 active:scale-[0.98] transition-all flex items-center gap-3"
                    >
                      <Compass className="w-4 h-4" /> Request a Course
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {subjectsOpen && (
          <Suspense fallback={null}>
            <StudentSubjectsModal
              subjects={subjectCatalogue}
              selection={mySubjects}
              isLoading={catalogueLoading}
              catalogueError={catalogueError}
              needsSync={hasPendingStudentSubjects(user)}
              canBuy={courseUnlocksTestSite() || Boolean(user.accountId && courseUnlockPrice)}
              availabilityOf={courseUnlockGate.availabilityOf}
              onClose={() => setSubjectsOpen(false)}
              onSave={(selection) => void saveSubjects(selection)}
              onOpen={(selection, id) => void saveSubjects(selection, { id })}
              onUnlock={(selection, id) => void saveSubjects(selection, { id, unlock: true })}
            />
          </Suspense>
        )}
        {shareAssignmentPath && (
          <AssignmentLinkModal
            onClose={() => setShareAssignmentPath(null)}
            onCopy={copyAssignmentLink}
          />
        )}
        <AppModals
          courseCacheScope={cacheScope}
          activeModals={activeModals}
          modalProps={modalProps}
          modalHandlers={modalHandlers}
          syllabusHandlers={syllabusHandlers}
          geminiHandlers={geminiHandlers}
          currentSelection={currentSelection}
          statePath={statePath}
          courses={courses}
          setStatePath={setStatePath}
          showToast={showToast}
          setNewlyAddedIds={setNewlyAddedIds}
          user={user}
          onUpdateUser={onUpdateUser}
          onLogout={handleLogout}
          onGuestSignIn={signInFromGuest}
          onOpenStaffRegistration={
            user.accountId && user.role !== 'parent' ? openStaffRegistration : undefined
          }
          onCourseIncluded={
            modalProps.resumeEvaluationAfterUnlock ? proceedAfterCourseIncluded : undefined
          }
        />
        {staffRegistration && user.accountId && (
          <Suspense fallback={null}>
            <StaffRegistrationModal
              key={staffRegistration}
              user={{ ...user, accountId: user.accountId }}
              kind={staffRegistration}
              onClose={closeStaffRegistration}
              onRefreshAccess={async () => {
                const current = await authService.refreshSession(user);
                if (
                  !current ||
                  !canModerate(current.role) ||
                  (staffRegistration === 'school' && !current.schoolId)
                ) {
                  throw new Error('Approved access is not available in this session yet.');
                }
                onUpdateUser(current);
              }}
              onOpenTeacherHub={() => {
                closeStaffRegistration();
                setIsTeacherHubOpen(true);
              }}
              showToast={showToast}
            />
          </Suspense>
        )}
        <UpgradeModal showToast={showToast} user={user} />
        <CourseRequestModal
          isOpen={isModalOpen('courseRequest')}
          onClose={() => closeModal('courseRequest')}
          initialName={courseRequestPrefill}
          showToast={showToast}
        />
        <GlobalLoadingOverlay message={globalLoadingMessage} error={quotaError} />
        <BackgroundTaskIndicator task={activeBackgroundTask} />
        {/* Not in Focus Mode: its counter sat over the Evaluate button in the corner
            the writing card fills there. Focus Mode already drops the other notices. */}
        {isSystemAdmin(user.role) && !isFocusMode && (
          <Suspense fallback={null}>
            <ApiMonitorDisplay />
          </Suspense>
        )}
        {/* fallback={null}: these all render their own portal/backdrop, so a
            spinner here would paint behind nothing. The gap is one network
            round trip on an admin's first open. */}
        <Suspense fallback={null}>
          {isSystemAdmin(user.role) && (isAuditModalOpen || isAuditRunning) && (
            <ContentAuditModal
              isOpen={isAuditModalOpen}
              onClose={() => setIsAuditModalOpen(false)}
              onReopen={() => setIsAuditModalOpen(true)}
              onRunStateChange={setIsAuditRunning}
              courses={courses}
              updateCourses={updateCourses}
              showToast={showToast}
            />
          )}
          {canModerate(user.role) && (
            <ReviewQueueModal
              isOpen={isReviewQueueOpen}
              onClose={() => setIsReviewQueueOpen(false)}
              showToast={showToast}
            />
          )}
          {canModerate(user.role) && (
            <ClassInsightsModal
              isOpen={isClassInsightsOpen}
              onClose={() => setIsClassInsightsOpen(false)}
              showToast={showToast}
            />
          )}
          {canModerate(user.role) && isTeacherHubOpen && (
            <TeacherHubModal
              isOpen={isTeacherHubOpen}
              onClose={() => setIsTeacherHubOpen(false)}
              user={user}
              courses={courses}
              showToast={showToast}
            />
          )}
          {canModerate(user.role) && (
            <StudentProgressModal
              isOpen={isStudentProgressOpen}
              onClose={() => setIsStudentProgressOpen(false)}
              showToast={showToast}
            />
          )}
          {isSystemAdmin(user.role) && (
            <UsageDashboard
              isOpen={isUsageDashboardOpen}
              onClose={() => setIsUsageDashboardOpen(false)}
              showToast={showToast}
            />
          )}
          {isSystemAdmin(user.role) && (
            <RuntimeKeyModal
              isOpen={isRuntimeKeyOpen}
              onClose={() => setIsRuntimeKeyOpen(false)}
              showToast={showToast}
            />
          )}
        </Suspense>
      </main>
    </ViewerContext.Provider>
  );
};

// Lazy, all six: these are the reviewer and system-admin surfaces, and a
// student — most of the people who ever load this app, often on school wifi —
// renders none of them. Imported statically they still travelled in the eager
// preload graph, so every student paid ~38 kB gzipped for tools they cannot
// open. The render conditions below are unchanged; only the fetch moves.
// Rendered only for system admins, but a static import kept its AI-engine
// selector — and so the whole admin chunk — in everyone's eager graph.
const ApiMonitorDisplay = lazy(() => import('./components/ApiMonitorDisplay'));
const ContentAuditModal = lazy(() => import('./components/admin/ContentAuditModal'));
const ReviewQueueModal = lazy(() => import('./components/admin/ReviewQueueModal'));
const UsageDashboard = lazy(() => import('./components/admin/UsageDashboard'));
const RuntimeKeyModal = lazy(() => import('./components/admin/RuntimeKeyModal'));
const ClassInsightsModal = lazy(() => import('./components/admin/ClassInsightsModal'));
const StudentProgressModal = lazy(() => import('./components/admin/StudentProgressModal'));
const StaffRegistrationModal = lazy(() => import('./components/StaffRegistrationModal'));
const TeacherHubModal = lazy(() => import('./components/teacher/TeacherHubModal'));
// A parent's home. Only a parent ever renders it, so it stays out of the first load.
const GuardianDashboard = lazy(() => import('./components/guardian/GuardianDashboard'));

const App: React.FC = () => {
  const { toast, showToast, hideToast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [isLoadingAuth, setIsLoadingAuth] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  // Guests are shown the charter as a courtesy notice they can wave away; this
  // remembers that they did, for the session. Signed-in users are gated
  // instead, and their acceptance is recorded on the account.
  const [guestNoticeDismissed, setGuestNoticeDismissed] = useState(false);
  const [isAcceptingAgreement, setIsAcceptingAgreement] = useState(false);
  // A parent lands on their dashboard; this is set when they choose to browse
  // questions instead. Cleared on sign-out so the next parent starts at home.
  const [isBrowsingQuestions, setIsBrowsingQuestions] = useState(false);
  // Bumped each time a parent returns from a Plus checkout, so the dashboard re-reads
  // the child's card. Reset when the parent leaves the dashboard or signs out.
  const [guardianCheckoutReturns, setGuardianCheckoutReturns] = useState(0);
  // The quick-start guide opened from the parent dashboard. The workspace has its own
  // modal manager; the dashboard is outside it, so it keeps this one flag.
  const [isGuardianQuickStartOpen, setIsGuardianQuickStartOpen] = useState(false);

  // The theme and High Contrast are applied here, on the root, rather than in the workspace.
  // The agreement gate and the parent's dashboard render without the workspace, so a
  // light-theme student's first sign-in showed the agreement in the dark theme until the
  // workspace mounted. Signed out, these keep whatever the device last showed.
  const profileTheme = user?.preferences.theme;
  useEffect(() => {
    if (profileTheme === undefined) return;
    const isLight = profileTheme === 'light';
    const html = document.documentElement;

    if (isLight) {
      html.setAttribute('data-theme', 'light');
      html.classList.remove('dark');
    } else {
      html.removeAttribute('data-theme');
      html.classList.add('dark');
    }
    // Remembered for the signed-out screens, which have no user to ask. A
    // light-theme user used to be greeted by a dark sign-in page on every
    // fresh load. Plain `localStorage` in a try: a blocked store only costs
    // the preload, never the theme itself.
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, isLight ? 'light' : 'dark');
    } catch {
      /* storage unavailable — the sign-in page falls back to dark */
    }
  }, [profileTheme]);

  // High Contrast, from the profile's Settings. The switch was there, saved and
  // read by nothing, so a student who turned it on saw no change at all. Most
  // of the app colours its text with fixed Tailwind shades rather than the
  // theme tokens, so re-pointing tokens would reach a fraction of it; the
  // filter on the root element reaches everything, including portalled
  // dialogs, and on the ROOT it creates no containing block, so fixed and
  // sticky chrome stays where it is. See index.css, `data-contrast`.
  const profileHighContrast = user?.preferences.highContrast;
  useEffect(() => {
    if (profileHighContrast === undefined) return;
    const html = document.documentElement;
    if (profileHighContrast) html.setAttribute('data-contrast', 'high');
    else html.removeAttribute('data-contrast');
  }, [profileHighContrast]);

  const handleAcceptAgreement = useCallback(async () => {
    if (!user) return;
    setIsAcceptingAgreement(true);
    try {
      setUser(await acceptAgreement(user));
    } catch {
      // acceptAgreement swallows storage failures itself, so reaching here
      // means something unexpected — let the user through rather than
      // stranding them, since the agreement was shown and consented to.
      setUser({ ...user, agreement: { version: AGREEMENT_VERSION, acceptedAt: Date.now() } });
    } finally {
      setIsAcceptingAgreement(false);
    }
  }, [user]);

  // Clear on sign-out, replacement of the account or application unmount.
  useEffect(() => clearAttemptCache, [user?.accountId, user?.username]);

  const handleLogout = useCallback(() => {
    setStaffRegistrationPath(null);
    authService.logout();
    setUser(null);
    setGuestNoticeDismissed(false);
    setIsBrowsingQuestions(false);
    setGuardianCheckoutReturns(0);
    // Whatever was offered to this student is not for the next one: neither the words they
    // wrote as a guest, nor a toast whose button acts on the session that just ended.
    clearGuestDraft();
    hideToast();
  }, [hideToast]);

  const handleGuestSignIn = useCallback(
    (open?: { promptId: string; text: string }) => {
      handleLogout();
      if (open) keepGuestDraft(open);
    },
    [handleLogout]
  );

  // Surface daily-AI-quota warnings (80% / 100%) as toasts. The proxy feeds
  // usage back through aiCore → quotaNotifier on every call; dedupe is handled
  // there so this fires at most once per threshold per UTC day.
  useEffect(
    () =>
      subscribeQuotaWarnings((w) =>
        showToast(w.message, w.level === 'reached' ? 'error' : 'warning')
      ),
    [showToast]
  );

  // One-off AI notices (e.g. automatic fallback to Gemini Flash when the
  // selected model has no free-tier quota). Fired at most once per condition.
  useEffect(() => subscribeAiNotices((message) => showToast(message, 'info')), [showToast]);

  // Reconcile the free-tier evaluation counter with the server as soon as
  // there is an account to reconcile it for. The local copy is per-browser, so
  // without this a second device — or a cleared cache — offers a full
  // allowance the server has already spent, and the student only finds out
  // after writing an answer and waiting out the marking call. Runs once per
  // sign-in; the counter's own daily rollover handles the rest.
  useEffect(() => {
    if (!user || user.role === 'guest') return;
    void refreshFreeEvalCount();
  }, [user?.username, user?.role]);

  // A licence that goes live or lapses on another device, or in a colleague's
  // checkout, reaches this session when the person comes back to the tab (see
  // utils/planFreshness.ts). Only the plan fields are merged, so anything newer
  // the app holds survives. The free counter is re-read on a change because a
  // lapsed licence leaves a local mirror the server never spent from.
  usePlanFreshness({
    user,
    onChange: (refreshed) => {
      setUser((current) =>
        current && current.username === refreshed.username
          ? applyPlanFields(current, refreshed)
          : current
      );
      void refreshFreeEvalCount();
    },
    notify: showToast,
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get('checkout');
    // Strip only our own params — wiping the whole query string would eat an
    // assignment link (?a=…) that hasn't been handled yet, and drop the hash.
    const clearCheckoutParams = () => {
      const next = new URLSearchParams(window.location.search);
      next.delete('checkout');
      next.delete('session_id');
      const query = next.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
      );
    };
    if (checkout === 'success') {
      // Read before clearCheckoutParams strips it: the session id is what lets the
      // server confirm this purchase itself instead of waiting on the webhook.
      const sessionId = checkoutSessionIdFrom(params);
      clearCheckoutParams();
      showToast('Payment received — activating your subscription…', 'info');
      // A parent pays, but the plan is written to the CHILD. The parent's own plan never
      // changes, so polling it would only time out. Confirm the purchase, tell the parent,
      // and let the dashboard re-read the child's card (GuardianDashboard).
      const parentReturn = authService.getCurrentUser()?.role === 'parent';
      if (parentReturn) setGuardianCheckoutReturns((n) => n + 1);
      // Stripe redirects back faster than its webhook fires, so the profile is
      // usually still 'free' on this first load. Confirm the purchase, then poll
      // until the plan is in the profile (typically 2-10s), and unlock live — no
      // re-login.
      let cancelled = false;
      (async () => {
        // Confirmed first, so the first refresh below already sees the plan. A
        // pending or unreachable answer changes nothing: the poll is the fallback.
        if (sessionId) await syncCheckoutSession(sessionId);
        if (parentReturn) {
          if (!cancelled) showToast(guardianCheckoutSuccessMessage(), 'success');
          return;
        }
        for (let attempt = 0; attempt < 10 && !cancelled; attempt++) {
          const current = authService.getCurrentUser();
          if (current && current.role !== 'guest') {
            try {
              const refreshed = await authService.refreshSession(current);
              if (cancelled) return;
              if (refreshed?.stripePlan && refreshed.stripePlan !== 'free') {
                setUser(refreshed);
                showToast(
                  `Subscription active. Welcome to ${PLAN_LABELS[refreshed.stripePlan]}.`,
                  'success'
                );
                return;
              }
            } catch {
              /* transient — keep polling */
            }
          }
          await new Promise((r) => setTimeout(r, 3000));
        }
        if (!cancelled) {
          showToast(
            'Payment received. Your plan will unlock within a minute — refresh if features stay locked.',
            'info'
          );
        }
      })();
      return () => {
        cancelled = true;
      };
    } else if (checkout === 'cancelled') {
      showToast('Checkout cancelled — no changes were made.', 'info');
      clearCheckoutParams();
    }
  }, [showToast]);

  useEffect(() => {
    // A password-recovery return is checked FIRST, ahead of both branches
    // below. The link signs the user in before they choose anything, so a
    // cached session would send them into the app and a `?code=` would be
    // consumed as an OAuth sign-in — either way they would never see the form
    // they asked for, and the reset would appear to do nothing.
    if (authService.isPasswordRecovery()) {
      setIsPasswordRecovery(true);
      setIsLoadingAuth(false);
      return;
    }

    const storedUser = authService.getCurrentUser();
    if (storedUser) {
      loadUserProfile(storedUser.username)
        .then((fullProfile) => authService.refreshSession(fullProfile || storedUser))
        .then((refreshedUser) => {
          // null means a cached Supabase session is no longer valid
          // (expired/revoked) — send the user back to the login screen
          // instead of trusting stale local data.
          if (!refreshedUser) {
            authService.logout();
            setUser(null);
          } else {
            setUser(refreshedUser);
          }
        })
        .catch(() => {
          // Never get stuck on a blank screen: if the profile load or session
          // refresh throws (IndexedDB/network error), fall back to login.
          authService.logout();
          setUser(null);
        })
        .finally(() => setIsLoadingAuth(false));
    } else {
      // No cached user — check for an OAuth redirect that just completed.
      authService
        .handleOAuthCallback({ onNotice: (message) => showToast(message, 'warning') })
        .then((oauthUser) => {
          // No "Signed in as …" toast here or on the form below. A first
          // sign-in lands on the agreement, the quick start and the syllabus
          // picker, and on a phone the toast sat over each one's title and
          // close button for its whole life, to say what the screen already
          // shows (the same reasoning that retired the "Marking complete"
          // toast in #389).
          if (oauthUser) setUser(oauthUser);
        })
        // A rejected sign-in must SAY so. This used to swallow everything,
        // which was survivable while the only failures were transient — but
        // the domain gate refuses deliberately, and being bounced back to the
        // login page with no message is indistinguishable from a broken app.
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : '';
          if (message) showToast(message, 'error');
        })
        .finally(() => setIsLoadingAuth(false));
    }
  }, []);

  // A saved session is being restored. Show the boot splash on the shared
  // background rather than a blank page; BootSplash waits before it shows the
  // mark, so a fast restore looks exactly as it did.
  if (isLoadingAuth) {
    return (
      <div className="relative z-10 selection:bg-indigo-500/30 selection:text-white">
        <AnimatedBackground />
        <BootSplash />
      </div>
    );
  }

  if (isPasswordRecovery) {
    return (
      <div className="min-h-screen relative z-10 selection:bg-indigo-500/30 selection:text-white">
        <AnimatedBackground />
        <ResetPasswordPage
          onComplete={(u) => {
            setIsPasswordRecovery(false);
            setUser(u);
            showToast('Password updated. You are signed in.', 'success');
          }}
          onCancel={() => {
            void authService.cancelPasswordRecovery();
            setIsPasswordRecovery(false);
            setUser(null);
          }}
        />
      </div>
    );
  }

  // The agreement gate. A signed-in user who has not accepted the current
  // version sees ONLY the agreement — the workspace is not rendered at all,
  // so there is nothing behind the dialog to reach around it to. Guests are
  // never blocked: they get the same charter as a dismissible notice over the
  // app they are already browsing.
  const isBlockedByAgreement = !!user && needsAgreement(user) && isAgreementBlocking(user);
  const showGuestNotice =
    !!user && needsAgreement(user) && !isAgreementBlocking(user) && !guestNoticeDismissed;

  return (
    <div className="min-h-screen relative z-10 selection:bg-indigo-500/30 selection:text-white">
      <AnimatedBackground />
      {!user ? (
        <LoginPage onLogin={setUser} />
      ) : isBlockedByAgreement ? null : user.role === 'parent' && !isBrowsingQuestions ? (
        <>
          <Suspense fallback={null}>
            <GuardianDashboard
              user={user}
              onBrowseQuestions={() => {
                setGuardianCheckoutReturns(0);
                setIsBrowsingQuestions(true);
              }}
              onOpenQuickStart={() => setIsGuardianQuickStartOpen(true)}
              onSignOut={handleLogout}
              checkoutReturn={guardianCheckoutReturns}
            />
          </Suspense>
          {/* The guide for a parent is mounted here, because AppModals only exists in
              the workspace. No legal reader is mounted on this view, so no footer link. */}
          <QuickStartModal
            isOpen={isGuardianQuickStartOpen}
            onClose={() => setIsGuardianQuickStartOpen(false)}
            user={user}
            showToast={showToast}
          />
        </>
      ) : (
        <AuthenticatedApp
          key={user.accountId ?? user.username}
          user={user}
          onUpdateUser={setUser}
          handleLogout={handleLogout}
          onGuestSignIn={handleGuestSignIn}
          onLeaveBrowse={user.role === 'parent' ? () => setIsBrowsingQuestions(false) : undefined}
          showToast={showToast}
        />
      )}
      {user && (isBlockedByAgreement || showGuestNotice) && (
        <UserAgreementModal
          user={user}
          onAccept={handleAcceptAgreement}
          onDismiss={() => setGuestNoticeDismissed(true)}
          onLogout={handleLogout}
          isSaving={isAcceptingAgreement}
        />
      )}
      {/* Toasts dock bottom-LEFT from `sm`, and full width at the TOP below it.

          Every other corner is occupied. `top-24 right-4`, where this used to
          sit, put the card on the breadcrumb bar — at 390px it covered the whole
          of it, and at 1440px it still covered "Change", the control for
          switching question. Moving it to bottom-right cleared that and landed
          on "Evaluate" instead, which is worse: that is the primary action.

          Bottom-left is the one corner that holds only reference material —
          measured, it covers the syllabus accordions and some verb chips, and
          no button a student needs. An informational notice should not be
          blocking clicks on anything for the fourteen seconds an actionable
          toast can live. */}
      {/* Portalled to <body>, beside the modals. Rendered here it sat inside
          the app root's `relative z-10` stacking context, so its z-toast
          only ranked it among the page's own layers: every modal is
          portalled to <body> at z-100 and up, and no toast could ever be seen
          over one. A failed PDF export and the Undo after a rewrite replaced
          the draft all landed under the dialog the student was looking at. */}
      <MilestoneCelebration />
      {toast &&
        createPortal(
          // On a phone it drops in at the TOP. Full-width at the foot of the
          // screen it sat over whatever a dialog keeps at its foot — the
          // agreement's tick box and the quick start's "Start writing" — for
          // its whole lifetime, and those are the first two screens a new
          // account sees. Over the app bar it covers only chrome, and the top
          // of the screen is where a phone's own notices arrive.
          //
          // `focusTrapCompanion` puts it in an open dialog's Tab cycle. Painted
          // above the dialog but portalled outside it, its "Undo" could be
          // pressed with a mouse and never reached with Tab: the trap wrapped
          // round the dialog's own controls and skipped it.
          <div
            {...focusTrapCompanion}
            className="fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] sm:top-auto sm:inset-x-auto sm:bottom-4 sm:left-4 z-toast animate-slide-in"
          >
            <Toast
              key={toast.id}
              message={toast.message}
              type={toast.type}
              action={toast.action}
              duration={toast.durationMs}
              onClose={hideToast}
            />
          </div>,
          document.body
        )}
      <ApiStatusIndicator />
      {/* Signed-in only. The dot reports on the AI connection, which nobody on
          the sign-in page can use yet — and at phone width it sat on top of
          the disclaimer and the demo-account chips. */}
      {user && <ApiHealthIndicator />}
    </div>
  );
};

export default App;
