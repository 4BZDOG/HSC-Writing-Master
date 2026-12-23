import type { StaffRegistrationKind } from '../utils/registrationPath';
import React, { lazy, Suspense } from 'react';
import type { ToastType } from '../hooks/useToast';
import { Course, StatePath, Topic, User } from '../types';
import { Draft } from 'immer';
import ConfirmationModal from './ConfirmationModal';
import QuickStartModal from './QuickStartModal';
import LegalDocumentModal from './LegalDocumentModal';
import { visibleCourses } from '../utils/courseVisibility';
import {
  reconcileImportedTopicIds,
  mergeTopicContents,
  getFocusAreas,
  parseSubItemsFromDescription,
} from '../utils/dataManagerUtils';
import type { RenameFocusAreaGuard } from './RenameModal';
import { findAndUpdateItem, selectPromptIfStillThere } from '../utils/stateUtils';
import { canCurateContent, isSystemAdmin } from '../utils/permissions';
import {
  activeSyllabusYear,
  outcomesForYear,
  topicsForYear,
  yearShortLabel,
} from '../utils/syllabusYear';
import { generateId } from '../utils/idUtils';
import { courseUnlocksTestSite } from '../services/courseAccess';
import type { TopicSyllabusImportPayload } from './TopicSyllabusImportModal';
import type {
  AppModalProps,
  AppModalHandlers,
  AppSyllabusHandlers,
  AppGeminiHandlers,
  AppCurrentSelection,
} from '../hooks/appHandlerTypes';

/**
 * System-admin only, and lazy for it: mounted eagerly it pulled the whole
 * admin chunk into every student's first load for a modal they can never open.
 */
const DatabaseDashboard = lazy(() => import('./admin/DatabaseDashboard'));
// The same rule as the Database Manager: a system-admin surface, and out of the
// eager graph, so a student never fetches the billing figures they cannot open.
const BillingOverview = lazy(() => import('./admin/BillingOverview'));

/**
 * Lazy, all sixteen: each is opened by a click or an effect, and none is on the
 * first screen. Imported statically they all rode in the eager graph, so every
 * student paid for the `modals` chunk (about 63 kB gzipped) before opening one.
 *
 * Each is rendered only once it has been opened (see `mounted` in the
 * component), and then stays mounted, so the state it holds survives a close
 * exactly as it did when every dialog was mounted up front.
 *
 * QuickStartModal, ConfirmationModal and LegalDocumentModal stay eager because
 * something on the first load imports each one already: App (the first-run
 * guide), Workspace through SampleAnswersAccordion (confirmations), and the
 * login screen (the legal reader). Lazy-loading them would save nothing.
 */
const CourseCreatorModal = lazy(() => import('./CourseCreatorModal'));
const SubTopicCreatorModal = lazy(() => import('./SubTopicCreatorModal'));
const PromptGeneratorModal = lazy(() => import('./PromptGeneratorModal'));
const ManualPromptModal = lazy(() => import('./ManualPromptModal'));
const OutcomesEditorModal = lazy(() => import('./OutcomesEditorModal'));
const DataManagerModal = lazy(() => import('./DataManagerModal'));
const RenameModal = lazy(() => import('./RenameModal'));
const TopicSyllabusImportModal = lazy(() => import('./TopicSyllabusImportModal'));
const DotPointGeneratorModal = lazy(() => import('./DotPointGeneratorModal'));
const SyllabusImportModal = lazy(() => import('./SyllabusImportModal'));
const StarterQuestionsModal = lazy(() => import('./StarterQuestionsModal'));
const TopicImportModal = lazy(() => import('./TopicImportModal'));
const QualityCheckModal = lazy(() => import('./QualityCheckModal'));
const UserProfileModal = lazy(() => import('./UserProfileModal'));
const ManifestImportModal = lazy(() => import('./ManifestImportModal'));
// The shipped courses a library does not hold, to add at any time. Opened from the course picker.
const CourseLibraryModal = lazy(() => import('./CourseLibraryModal'));
const ProgressReportModal = lazy(() => import('./ProgressReportModal'));
// The one-off unlock for a locked course (projectDocs/course-unlocks.md). Lazy: it is
// opened only when a student marks a locked course, never on the first screen.
const CourseUnlockModal = lazy(() => import('./CourseUnlockModal'));
// Course unlocks for admins, and on the test site for anyone trying the flow.
const CourseUnlocksPanel = lazy(() => import('./CourseUnlocksPanel'));

interface AppModalsProps {
  courseCacheScope?: string;
  activeModals: Set<string>;
  modalProps: AppModalProps;
  modalHandlers: AppModalHandlers;
  syllabusHandlers: AppSyllabusHandlers;
  geminiHandlers: AppGeminiHandlers;
  currentSelection: AppCurrentSelection;
  statePath: StatePath;
  courses: Course[];
  setStatePath: React.Dispatch<React.SetStateAction<StatePath>>;
  showToast: (
    message: string,
    type: ToastType,
    action?: { label: string; onClick: () => void }
  ) => void;
  setNewlyAddedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  user: User | null;
  onUpdateUser: (user: User) => void;
  onLogout: () => void;
  /** Takes a guest to sign in, with the response they have open. */
  onGuestSignIn: () => void;
  onOpenStaffRegistration?: (kind: StaffRegistrationKind) => void;
  /** Carries on with the marking that asked for a course the server found already included. */
  onCourseIncluded?: () => void;
}

const AppModals: React.FC<AppModalsProps> = ({
  courseCacheScope,
  activeModals,
  modalProps,
  modalHandlers,
  syllabusHandlers,
  geminiHandlers,
  currentSelection,
  statePath,
  courses,
  setStatePath,
  showToast,
  setNewlyAddedIds,
  user,
  onUpdateUser,
  onLogout,
  onGuestSignIn,
  onOpenStaffRegistration,
  onCourseIncluded,
}) => {
  const { currentCourse, currentTopic, currentSubTopic, currentDotPoint } = currentSelection;

  // The year the navigator is showing — resolved exactly as IT resolves it,
  // `allowEmpty` included. A curator standing in an empty Year 11 is there to
  // fill it, so everything created or imported from here belongs to Year 11,
  // not to whichever year happens to have content already.
  const activeYear = activeSyllabusYear(
    currentCourse,
    statePath.syllabusYear,
    !!user && canCurateContent(user.role)
  );

  const isModalOpen = (name: string) => activeModals.has(name);
  const closeModal = modalHandlers.closeModal;

  /**
   * Which lazy dialogs have been opened at least once. A dialog is mounted from
   * its first open and kept mounted after that: unmounting on close would throw
   * away whatever it holds (a draft, a selected tab) on every close.
   *
   * Updated during render, the pattern React documents for state that depends
   * on a prop. It is idempotent and converges in one extra render.
   */
  const [openedOnce, setOpenedOnce] = React.useState<ReadonlySet<string>>(() => new Set());
  const newlyOpened = [...activeModals].filter((name) => !openedOnce.has(name));
  if (newlyOpened.length > 0) setOpenedOnce(new Set([...openedOnce, ...newlyOpened]));
  const mounted = (name: string): boolean => openedOnce.has(name) || activeModals.has(name);

  // Which tab the quick-start guide should open on. "Compare plans" in the
  // profile goes straight to the plan table rather than making the user find
  // it behind the getting-started steps.
  const [quickStartTab, setQuickStartTab] = React.useState<'guide' | 'plans' | 'tips'>('guide');

  /**
   * Which course the starter-questions offer is about.
   *
   * Held explicitly rather than read from the navigator: merging a syllabus
   * into a course that is NOT the one on screen leaves the selection where it
   * was, so the offer would have counted the empty dot points of whatever
   * course the person happened to be looking at and written questions into it.
   */
  const [starterCourseId, setStarterCourseId] = React.useState<string | null>(null);

  /**
   * The library as it is NOW, for callbacks that outlive their render.
   *
   * The import is awaited, so by the time it returns, the `courses` prop
   * captured in that callback's closure is the list from BEFORE it ran — and a
   * newly created course is not in it at all. Reading it there found nothing,
   * counted zero empty syllabus points, and silently skipped the offer in
   * exactly the case the offer is for.
   */
  // The progress report's course picker offers what the navigator shows this role.
  const reportCourses = React.useMemo(
    () => (user ? visibleCourses(courses, user.role) : []),
    [courses, user]
  );

  const coursesRef = React.useRef(courses);
  coursesRef.current = courses;

  // User-facing labels for syllabus item types — the raw type names
  // (subTopic, dotPoint) must never leak into modal titles or messages.
  const ITEM_LABELS: Record<string, string> = {
    course: 'Course',
    topic: 'Topic',
    subTopic: 'Sub-topic',
    dotPoint: 'Dot point',
    prompt: 'Question',
  };

  // Sibling names for the item being renamed, so RenameModal can flag
  // duplicates. Renaming to a sibling's name breaks import matching, which
  // pairs topics/sub-topics/dot points by normalised name.
  /**
   * Renaming a dot point rewrites the text its focus areas are read from, so
   * unless the teacher has already set them by hand the rename silently changes
   * what generated questions are narrowed to. Handed to RenameModal, which
   * surfaces the change and offers to pin the current list.
   */
  const renameFocusAreaGuard = ((): RenameFocusAreaGuard | undefined => {
    const target = modalProps.renameTarget;
    if (target?.type !== 'dotPoint') return undefined;
    const dotPoint = courses
      .flatMap((c) => c.topics)
      .flatMap((t) => t.subTopics)
      .flatMap((st) => st.dotPoints)
      .find((dp) => dp.id === target.id);
    if (!dotPoint) return undefined;
    return {
      current: getFocusAreas(dotPoint),
      previewFor: (name: string) => parseSubItemsFromDescription(name),
      isOverridden: !!dotPoint.focusAreas,
      onKeep: (focusAreas) => syllabusHandlers.handleUpdateFocusAreas(dotPoint.id, focusAreas),
    };
  })();

  const renameSiblingNames = ((): string[] => {
    const target = modalProps.renameTarget;
    if (!target) return [];
    switch (target.type) {
      case 'course':
        return courses.filter((c) => c.id !== target.id).map((c) => c.name);
      case 'topic':
        return topicsForYear(currentCourse, activeYear)
          .filter((t: Topic) => t.id !== target.id)
          .map((t: Topic) => t.name);
      case 'subTopic':
        return (currentTopic?.subTopics || [])
          .filter((st: { id: string }) => st.id !== target.id)
          .map((st: { name: string }) => st.name);
      case 'dotPoint':
        return (currentSubTopic?.dotPoints || [])
          .filter((dp: { id: string }) => dp.id !== target.id)
          .map((dp: { description: string }) => dp.description);
      default:
        return [];
    }
  })();

  return (
    <>
      <Suspense fallback={null}>
        {mounted('courseCreator') && (
          <CourseCreatorModal
            isOpen={isModalOpen('courseCreator')}
            onClose={() => closeModal('courseCreator')}
            existingNames={courses.map((c) => c.name)}
            onCourseCreated={(name, outcomes, subject) => {
              const newCourse = syllabusHandlers.handleCreateCourse(name, outcomes, subject);
              if (newCourse) {
                setStatePath({ courseId: newCourse.id });
                setNewlyAddedIds((prev) => new Set(prev).add(newCourse.id));
              }
            }}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {mounted('subTopicCreator') && (
          <SubTopicCreatorModal
            isOpen={isModalOpen('subTopicCreator')}
            onClose={() => closeModal('subTopicCreator')}
            onItemCreated={async (name, { generateDotPoints }) => {
              const newSubTopic = syllabusHandlers.handleCreateSubTopic(statePath, name);
              if (newSubTopic) {
                setNewlyAddedIds((prev) => new Set(prev).add(newSubTopic.id));
                // Navigate to the new sub-topic straight away — dot point
                // generation targets its path explicitly, so the user shouldn't
                // wait on a multi-second AI call to see their new sub-topic.
                setStatePath({
                  ...statePath,
                  subTopicId: newSubTopic.id,
                  dotPointId: undefined,
                  promptId: undefined,
                });
                if (generateDotPoints && currentCourse && currentTopic) {
                  const generatedDotPoints = await geminiHandlers.generateDotPointsForSubTopic(
                    currentCourse.name,
                    currentTopic.name,
                    newSubTopic.name
                  );
                  if (generatedDotPoints) {
                    const pathForNewSubTopic = { ...statePath, subTopicId: newSubTopic.id };
                    syllabusHandlers.handleAddDotPoints(pathForNewSubTopic, generatedDotPoints);
                  }
                }
              }
            }}
            existingNames={currentTopic?.subTopics.map((st) => st.name) || []}
            destination={currentTopic?.name}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {mounted('promptGenerator') && (
          <PromptGeneratorModal
            isOpen={isModalOpen('promptGenerator')}
            onClose={() => closeModal('promptGenerator')}
            onPromptGenerated={async (prompt) => {
              const newPrompt = await syllabusHandlers.handleGeneratePrompt(statePath, prompt);
              if (newPrompt) {
                // Select it only if the reader is still where they asked from.
                setStatePath((current) =>
                  selectPromptIfStillThere(current, statePath, newPrompt.id)
                );
                setNewlyAddedIds((prev) => new Set(prev).add(newPrompt.id));
              }
            }}
            courseName={currentCourse?.name || ''}
            topicName={currentTopic?.name || ''}
            subTopicName={currentSubTopic?.name || ''}
            dotPoint={currentDotPoint?.description || ''}
            marks={0}
            // A Year 11 question must not be offered HSC outcomes to link itself
            // to. Lenient: a course that has never labelled its outcomes still
            // offers all of them, which is what it did before the split.
            courseOutcomes={outcomesForYear(currentCourse, activeYear)}
            selectedFocusItems={statePath.selectedSubItems || []}
            focusAreaOptions={getFocusAreas(currentDotPoint)}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {mounted('manualPrompt') && (
          <ManualPromptModal
            isOpen={isModalOpen('manualPrompt')}
            onClose={() => closeModal('manualPrompt')}
            onSave={async (prompt) => {
              const newPrompt = await syllabusHandlers.handleGeneratePrompt(statePath, prompt);
              if (newPrompt) {
                setStatePath((current) =>
                  selectPromptIfStillThere(current, statePath, newPrompt.id)
                );
                setNewlyAddedIds((prev) => new Set(prev).add(newPrompt.id));
                showToast('Manual prompt refined and saved.', 'success');
              }
            }}
            courseName={currentCourse?.name || ''}
            topicName={currentTopic?.name || ''}
            subTopicName={currentSubTopic?.name || ''}
            dotPoint={currentDotPoint?.description || ''}
            outcomes={outcomesForYear(currentCourse, activeYear)}
            showToast={showToast}
          />
        )}
      </Suspense>

      {currentCourse && (
        <Suspense fallback={null}>
          {mounted('outcomesEditor') && (
            <OutcomesEditorModal
              isOpen={isModalOpen('outcomesEditor')}
              onClose={() => closeModal('outcomesEditor')}
              onSave={(outcomes) =>
                syllabusHandlers.handleUpdateOutcomes(currentCourse.id, outcomes)
              }
              // Both years: the editor has a tab for each, so it can take a NESA
              // page that lists them together.
              initialOutcomes={currentCourse.outcomes}
              courseName={currentCourse.name}
              year={activeYear}
              showToast={showToast}
            />
          )}
        </Suspense>
      )}

      <Suspense fallback={null}>
        {mounted('dataManager') && (
          <DataManagerModal
            isOpen={isModalOpen('dataManager')}
            onClose={() => closeModal('dataManager')}
            courses={courses}
            onImportCourses={(importedCourses, conflictResolutions) => {
              const newIds = syllabusHandlers.handleImportCourses(
                importedCourses,
                conflictResolutions
              );
              if (newIds && newIds.length > 0) {
                setStatePath({
                  courseId: newIds[0],
                  topicId: undefined,
                  subTopicId: undefined,
                  dotPointId: undefined,
                  promptId: undefined,
                });
                setNewlyAddedIds((prev) => {
                  const newSet = new Set(prev);
                  newIds.forEach((id) => newSet.add(id));
                  return newSet;
                });
              }
              const newCount = newIds?.length || 0;
              const mergedCount = importedCourses.filter(
                (c) => conflictResolutions.get(c.id) === 'merge'
              ).length;
              const parts: string[] = [];
              if (newCount > 0)
                parts.push(`${newCount} new course${newCount !== 1 ? 's' : ''} added`);
              if (mergedCount > 0)
                parts.push(`${mergedCount} course${mergedCount !== 1 ? 's' : ''} merged`);
              if (parts.length > 0) {
                showToast(`Import complete: ${parts.join(', ')}.`, 'success');
              } else {
                showToast('Import finished — all courses were skipped.', 'info');
              }
            }}
            onImportTopic={syllabusHandlers.handleImportTopic}
            onClearAll={() => {
              modalHandlers.showConfirmation({
                title: 'Clear All Data?',
                message:
                  'This will permanently delete all your courses and questions. This action cannot be undone.',
                confirmButtonText: 'Yes, Clear Everything',
                isDestructive: true,
                onConfirm: () => {
                  syllabusHandlers.handleClearAllData();
                  setStatePath({});
                },
              });
            }}
            onResetToDefault={() => {
              modalHandlers.showConfirmation({
                title: 'Reset to Default Data?',
                message:
                  'This will delete all your current data and load the default sample courses. This action cannot be undone.',
                confirmButtonText: 'Yes, Reset Data',
                isDestructive: true,
                onConfirm: () => {
                  syllabusHandlers.handleResetToDefault();
                  setStatePath({});
                },
              });
            }}
            onResetApiStats={syllabusHandlers.onResetApiStats}
            onMoveTopic={syllabusHandlers.handleMoveTopic}
            showToast={showToast}
          />
        )}
      </Suspense>

      {/* Gated on the role as well as the open flag — the Database Manager is
          a system-admin tool, and nobody else should be mounting it at all. */}
      {user && isSystemAdmin(user.role) && (
        <Suspense fallback={null}>
          <DatabaseDashboard
            courseCacheScope={courseCacheScope}
            isOpen={isModalOpen('databaseDashboard')}
            onClose={() => closeModal('databaseDashboard')}
            courses={courses}
            showToast={showToast}
          />
        </Suspense>
      )}

      {user && isSystemAdmin(user.role) && (
        <Suspense fallback={null}>
          <BillingOverview
            isOpen={isModalOpen('billingOverview')}
            onClose={() => closeModal('billingOverview')}
          />
        </Suspense>
      )}

      <Suspense fallback={null}>
        {mounted('fullSyllabusImport') && (
          <SyllabusImportModal
            isOpen={isModalOpen('fullSyllabusImport')}
            onClose={() => closeModal('fullSyllabusImport')}
            courses={courses}
            defaultYear={activeYear}
            onImport={async (
              courseName,
              structure,
              outcomes,
              targetCourseId,
              targetTopicId,
              year
            ) => {
              const { courseId, emptyDotPoints } =
                await geminiHandlers.handleStartFullSyllabusImport(
                  courseName,
                  structure,
                  outcomes,
                  targetCourseId,
                  targetTopicId,
                  // The modal's own control, which opens on the navigator's year. A
                  // NESA document is one year's, so the import needs to be told which
                  // — including for a brand-new course, which is the whole point of
                  // seeding one from a Year 11 syllabus in a single pass.
                  year
                );
              // Land the user on a freshly created course; leave an in-progress
              // selection untouched when merging into an existing course.
              if (!targetCourseId && courseId) {
                setStatePath({ courseId });
              }
              if (!courseId) return;

              /**
               * Offer what comes next, rather than opening it at them.
               *
               * An imported syllabus has no questions in it, which is the one thing
               * a student opens the app for — so the offer belongs right here,
               * while the import is still what the person is thinking about. It
               * used to be a modal that opened itself, which is a heavy way to ask
               * a question the answer to which may well be "not now".
               *
               * Merging into a course that is NOT on screen gets a way to go there
               * instead: the navigator deliberately stays put, so without this the
               * message names a place the person cannot reach from it.
               */
              const imported = coursesRef.current.find((c) => c.id === courseId);
              // Counted by the import itself, from the merged course — see the note
              // on `coursesRef` for why this cannot be worked out here.
              const empty = emptyDotPoints;
              const wentElsewhere = !!targetCourseId && targetCourseId !== currentCourse?.id;

              if (empty > 0) {
                showToast(
                  `${empty} syllabus point${empty === 1 ? '' : 's'} in "${imported?.name ?? 'the course'}" have no question yet.`,
                  'info',
                  {
                    label: 'Write starter questions',
                    onClick: () => {
                      setStarterCourseId(courseId);
                      if (wentElsewhere) setStatePath({ courseId });
                      modalHandlers.openModal('starterQuestions');
                    },
                  }
                );
              } else if (wentElsewhere) {
                showToast(`Merged into "${imported?.name ?? 'that course'}".`, 'success', {
                  label: 'Go to it',
                  onClick: () => setStatePath({ courseId }),
                });
              }
            }}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {mounted('starterQuestions') && (
          <StarterQuestionsModal
            isOpen={isModalOpen('starterQuestions')}
            onClose={() => {
              setStarterCourseId(null);
              closeModal('starterQuestions');
            }}
            course={courses.find((c) => c.id === starterCourseId) ?? currentCourse}
            updateCourses={syllabusHandlers.updateCourses}
            showToast={showToast}
          />
        )}
      </Suspense>

      {currentCourse && (
        <Suspense fallback={null}>
          {mounted('topicImport') && (
            <TopicImportModal
              isOpen={isModalOpen('topicImport')}
              onClose={() => closeModal('topicImport')}
              courseName={currentCourse.name}
              existingTopics={currentCourse.topics}
              onImport={(topic) => {
                const topicWithNewIds = reconcileImportedTopicIds(topic, currentCourse.topics);
                // An export from before the two years existed says nothing about
                // which it belongs to; it joins the one being looked at. A file
                // that DOES declare a year keeps it — the file knows better.
                const placed: Topic =
                  topicWithNewIds.year || activeYear === 'year12'
                    ? topicWithNewIds
                    : { ...topicWithNewIds, year: activeYear };
                const newTopic = syllabusHandlers.handleImportTopic(currentCourse.id, placed);
                if (newTopic) {
                  setStatePath({
                    ...statePath,
                    topicId: newTopic.id,
                    subTopicId: undefined,
                    dotPointId: undefined,
                    promptId: undefined,
                  });
                }
              }}
            />
          )}
        </Suspense>
      )}

      <Suspense fallback={null}>
        {mounted('manifestImport') && (
          <ManifestImportModal
            isOpen={isModalOpen('manifestImport')}
            onClose={() => closeModal('manifestImport')}
            discoveredDocs={syllabusHandlers.discoveredDocs}
            onImport={syllabusHandlers.importDiscoveredDocs}
            user={user}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        {mounted('courseLibrary') && (
          <CourseLibraryModal
            isOpen={isModalOpen('courseLibrary')}
            onClose={() => closeModal('courseLibrary')}
            courses={courses}
            loadCatalogue={syllabusHandlers.loadCourseLibrary}
            user={user}
            onAdd={(offers) => {
              const added = syllabusHandlers.addShippedCourses(offers);
              // One course added is one the user means to open, so the navigator goes
              // to it. With several there is no telling which, so it stays put.
              if (added.length === 1) {
                setStatePath({
                  courseId: added[0],
                  topicId: undefined,
                  subTopicId: undefined,
                  dotPointId: undefined,
                  promptId: undefined,
                  selectedSubItems: undefined,
                });
              }
              return added;
            }}
          />
        )}
      </Suspense>

      {modalProps.qualityCheckProps && (
        <Suspense fallback={null}>
          {mounted('qualityCheck') && (
            <QualityCheckModal
              isOpen={isModalOpen('qualityCheck')}
              onClose={modalHandlers.closeQualityCheck}
              content={modalProps.qualityCheckProps.content}
              contentType={modalProps.qualityCheckProps.type}
              onUpdateContent={modalProps.qualityCheckProps.onUpdate}
            />
          )}
        </Suspense>
      )}

      {user && (
        <Suspense fallback={null}>
          {mounted('userProfile') && (
            <UserProfileModal
              isOpen={isModalOpen('userProfile')}
              onClose={() => closeModal('userProfile')}
              user={user}
              courses={courses}
              onUpdateUser={onUpdateUser}
              onLogout={onLogout}
              onOpenStaffRegistration={
                onOpenStaffRegistration &&
                ((kind) => {
                  closeModal('userProfile');
                  onOpenStaffRegistration(kind);
                })
              }
              /*
               * Each of these three HANDS OFF to another modal, so the profile
               * closes behind them.
               *
               * It is not a tidiness preference — without it the three rows are
               * dead buttons. `activeModals` is a Set, so nothing closes anything
               * else, and the profile sits at `z-profile` (2000) while the guide
               * and the legal reader sit at 940 and 950. The modal they open
               * therefore renders UNDERNEATH the profile's own opaque panel and
               * its `bg-black/80` backdrop: the user presses "Compare Plans" and
               * the screen does not change. The plan comparison is the only route
               * to the plan table, which is also the only in-app route to a School
               * licence, so this buried the entire thing.
               *
               * Closing is the right answer rather than re-tiering the shared
               * z-scale: each row already carries an external-link icon, which
               * promises "this takes you somewhere else", and the scale's ordering
               * has a documented rationale that is not ours to reshuffle from
               * here.
               */
              onOpenQuickStart={() => {
                closeModal('userProfile');
                setQuickStartTab('guide');
                modalHandlers.openModal('quickStart');
              }}
              onComparePlans={() => {
                closeModal('userProfile');
                setQuickStartTab('plans');
                modalHandlers.openModal('quickStart');
              }}
              onOpenLegal={() => {
                closeModal('userProfile');
                modalHandlers.openModal('legalDocuments');
              }}
              /* Hands off to the report's options, as the three rows above do. */
              onOpenProgressReport={() => {
                closeModal('userProfile');
                modalHandlers.openModal('progressReport');
              }}
            />
          )}
        </Suspense>
      )}

      {user && (
        <Suspense fallback={null}>
          {mounted('courseUnlock') && (
            <CourseUnlockModal
              isOpen={isModalOpen('courseUnlock')}
              onClose={() => closeModal('courseUnlock')}
              courseId={modalProps.courseUnlockCourseId}
              courseName={
                courses.find((c) => c.id === modalProps.courseUnlockCourseId)?.name ?? 'this course'
              }
              user={user}
              showToast={showToast}
              onIncluded={onCourseIncluded}
              onOpenTestPanel={() => {
                closeModal('courseUnlock');
                modalHandlers.openModal('courseUnlocksPanel');
              }}
              onSignIn={user.role === 'guest' ? onGuestSignIn : undefined}
            />
          )}
        </Suspense>
      )}

      {user && (isSystemAdmin(user.role) || courseUnlocksTestSite()) && (
        <Suspense fallback={null}>
          {mounted('courseUnlocksPanel') && (
            <CourseUnlocksPanel
              isOpen={isModalOpen('courseUnlocksPanel')}
              onClose={() => closeModal('courseUnlocksPanel')}
              user={user}
              courses={courses}
              showToast={showToast}
              onRequestUnlock={modalHandlers.requestCourseUnlock}
            />
          )}
        </Suspense>
      )}

      {user && (
        <Suspense fallback={null}>
          {mounted('progressReport') && (
            <ProgressReportModal
              isOpen={isModalOpen('progressReport')}
              onClose={() => closeModal('progressReport')}
              user={user}
              courses={reportCourses}
              showToast={showToast}
            />
          )}
        </Suspense>
      )}

      {user && (
        // Keyed on the requested tab: the guide stays mounted while closed, so
        // without this a second open would reuse the tab from the first.
        <QuickStartModal
          key={quickStartTab}
          isOpen={isModalOpen('quickStart')}
          onClose={() => {
            closeModal('quickStart');
            // Back to the guide for the next opener. The header's help button
            // opens this modal without saying which tab it wants, so without
            // this reset it inherited whatever the last opener chose — press
            // "Compare plans" once and the help button showed the price table
            // from then on.
            setQuickStartTab('guide');
          }}
          user={user}
          initialTab={quickStartTab}
          onOpenLegal={() => modalHandlers.openModal('legalDocuments')}
          showToast={showToast}
        />
      )}

      <LegalDocumentModal
        isOpen={isModalOpen('legalDocuments')}
        onClose={() => closeModal('legalDocuments')}
      />

      {modalProps.renameTarget && (
        <Suspense fallback={null}>
          {mounted('rename') && (
            <RenameModal
              isOpen={isModalOpen('rename')}
              onClose={modalHandlers.cancelRename}
              onRename={modalHandlers.confirmRename}
              targetType={ITEM_LABELS[modalProps.renameTarget.type] ?? 'Item'}
              initialName={modalProps.renameTarget.name}
              existingNames={renameSiblingNames}
              focusAreaGuard={renameFocusAreaGuard}
              // Dot points and questions are the two that run to several lines —
              // see RenameModal's `multiline`.
              multiline={
                modalProps.renameTarget.type === 'dotPoint' ||
                modalProps.renameTarget.type === 'prompt'
              }
            />
          )}
        </Suspense>
      )}

      {modalProps.deleteTarget && (
        <ConfirmationModal
          isOpen={isModalOpen('deleteConfirmation')}
          onClose={modalHandlers.cancelDelete}
          onConfirm={() => {
            const newPath = syllabusHandlers.confirmDelete(statePath, modalProps.deleteTarget);
            setStatePath(newPath);
            modalHandlers.cancelDelete();
          }}
          title={`Delete ${(ITEM_LABELS[modalProps.deleteTarget.type] ?? 'item').toLowerCase()}?`}
          message={`Are you sure you want to delete "${modalProps.deleteTarget.name}"? This action cannot be undone.`}
          confirmButtonText="Delete"
          isDestructive
        />
      )}

      {modalProps.confirmationProps && (
        <ConfirmationModal
          isOpen={isModalOpen('confirmation')}
          onClose={modalHandlers.cancelConfirmation}
          onConfirm={modalHandlers.handleConfirmAction}
          {...modalProps.confirmationProps}
        />
      )}

      {currentCourse && (
        <Suspense fallback={null}>
          {mounted('topicSyllabusImport') && (
            <TopicSyllabusImportModal
              isOpen={isModalOpen('topicSyllabusImport')}
              onClose={() => closeModal('topicSyllabusImport')}
              courseName={currentCourse.name}
              year={activeYear}
              topics={topicsForYear(currentCourse, activeYear).map((t: Topic) => ({
                id: t.id,
                name: t.name,
              }))}
              initialTopicId={currentTopic?.id ?? null}
              onImport={(payload: TopicSyllabusImportPayload) => {
                const importedTopic: Topic = {
                  id: generateId('topic'),
                  name: payload.topicName,
                  // Year 11 syllabus text pasted while looking at Year 11 lands in
                  // Year 11. Written only for the non-default year, so Year 12
                  // content keeps meaning "no year field" as it always has.
                  ...(activeYear === 'year12' ? {} : { year: activeYear }),
                  subTopics: payload.subTopics.map((st) => ({
                    id: generateId('subTopic'),
                    name: st.name,
                    dotPoints: st.dotPoints.map((dp) => ({
                      id: generateId('dp'),
                      description: dp,
                      prompts: [],
                    })),
                  })),
                };

                let resultTopicId = importedTopic.id;
                let mergedIntoName = '';
                syllabusHandlers.updateCourses((draft: Draft<Course[]>) => {
                  const course = draft.find((c) => c.id === currentCourse.id);
                  if (!course) return;
                  // An explicit destination topic, or an existing topic whose name
                  // matches the new one — merge rather than create a duplicate.
                  const target = payload.targetTopicId
                    ? course.topics.find((t) => t.id === payload.targetTopicId)
                    : course.topics.find(
                        (t) =>
                          t.name.trim().toLowerCase() === payload.topicName.trim().toLowerCase()
                      );
                  if (target) {
                    const merged = mergeTopicContents(target, {
                      ...importedTopic,
                      id: target.id,
                      name: target.name,
                    });
                    const idx = course.topics.findIndex((t) => t.id === target.id);
                    course.topics[idx] = merged;
                    resultTopicId = target.id;
                    mergedIntoName = target.name;
                  } else {
                    course.topics.push(importedTopic);
                  }
                });

                const subTopicCount = payload.subTopics.length;
                const dotPointCount = payload.subTopics.reduce(
                  (acc, st) => acc + st.dotPoints.length,
                  0
                );
                showToast(
                  mergedIntoName
                    ? `Added ${subTopicCount} sub-topics and ${dotPointCount} dot points to "${mergedIntoName}".`
                    : `Created "${payload.topicName}" with ${subTopicCount} sub-topics and ${dotPointCount} dot points.`,
                  'success'
                );

                if (!mergedIntoName) {
                  setNewlyAddedIds((prev) => new Set(prev).add(resultTopicId));
                }
                setStatePath({
                  ...statePath,
                  topicId: resultTopicId,
                  subTopicId: undefined,
                  dotPointId: undefined,
                  promptId: undefined,
                });
              }}
            />
          )}
        </Suspense>
      )}

      {currentSubTopic && (
        <Suspense fallback={null}>
          {mounted('dotPointGenerator') && (
            <DotPointGeneratorModal
              isOpen={isModalOpen('dotPointGenerator')}
              onClose={() => closeModal('dotPointGenerator')}
              courseName={currentCourse?.name || ''}
              topicName={currentTopic?.name || ''}
              subTopicName={currentSubTopic.name}
              existingDotPoints={(currentSubTopic.dotPoints || []).map((dp) => dp.description)}
              onDotPointsGenerated={(dotPoints) => {
                syllabusHandlers.handleAddDotPoints(statePath, dotPoints);
              }}
            />
          )}
        </Suspense>
      )}
    </>
  );
};

export default AppModals;
