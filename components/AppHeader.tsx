import React from 'react';
import { AlertTriangle, BookOpen, FlaskConical, LifeBuoy, Sun, Moon } from 'lucide-react';
import BandLadderMark from './BandLadderMark';
import { authService } from '../services/authService';
import MeshOverlay from './MeshOverlay';
import AppHeaderToolsMenu from './AppHeaderToolsMenu';
import HeaderPlanControl from './HeaderPlanControl';
import {
  HEADER_ACTION,
  HEADER_ACTION_LABELLED,
  HEADER_BAR,
  HEADER_INNER,
  HEADER_LOCKUP,
  HEADER_LOCKUP_STACK,
  HEADER_PROFILE,
  HEADER_STORAGE_ALERT,
  HEADER_SUBLABEL,
  HEADER_WORDMARK,
} from '../utils/headerChrome';
import { StorageStatus } from '../utils/storageUtils';
import { ModalName } from '../hooks/useModalManager';
import { User } from '../types';
import { courseUnlocksTestSite } from '../services/courseAccess';

interface AppHeaderProps {
  user: User;
  onUpdateUser: (user: User) => void;
  storageStatus: StorageStatus;
  /** A content-audit batch is running behind a closed studio. */
  auditRunning?: boolean;
  openModal: (name: ModalName) => void;
  onOpenMySubjects?: () => void;
  onOpenAudit: () => void;
  onOpenReviewQueue: () => void;
  onOpenClassInsights: () => void;
  onOpenStudentProgress: () => void;
  onOpenTeacherHub: () => void;
  onOpenUsageDashboard: () => void;
  onOpenRuntimeKeys: () => void;
}

/**
 * The application header. Extracted verbatim from `App.tsx` so the redesign
 * that follows has a file of its own to work in; the Focus Mode guard that
 * decides whether it renders at all stays with the app shell.
 *
 * The class strings come from `utils/headerChrome.ts`, which is where the bar's
 * appearance is decided and where what-each-value-is-painted-on is recorded.
 * The bar is a translucent token surface now, not a gradient wall. The only
 * white left in this file is the avatar's initial on solid indigo.
 *
 * There is no routine telemetry on the rail. API health was stated here, in the
 * bottom-left health chip and in the blocked-countdown banner all at once, and
 * the header's version was the least informative of the three; storage mode is
 * worth knowing but is not per-second news, so it moved to the profile control's
 * title and the tools popover's footer, neither of which has a breakpoint. What
 * survives on the rail is the alarm: a storage FAILURE gets a chip at every
 * width, because work that is not saving is the one thing a student must not
 * find out about later.
 */
/**
 * The avatar's letter. Upper-cased because a display name that falls back to an
 * email address ("jsmith@…") otherwise gives a lower-case chip, and never empty:
 * a blank name would leave a bare indigo square with nothing in it.
 */
const avatarInitial = (displayName: string): string =>
  displayName.trim().charAt(0).toUpperCase() || '?';

const AppHeader: React.FC<AppHeaderProps> = ({
  user,
  onUpdateUser,
  storageStatus,
  auditRunning,
  openModal,
  onOpenMySubjects,
  onOpenAudit,
  onOpenReviewQueue,
  onOpenClassInsights,
  onOpenStudentProgress,
  onOpenTeacherHub,
  onOpenUsageDashboard,
  onOpenRuntimeKeys,
}) => {
  return (
    <header className={HEADER_BAR} data-app-header="">
      {/* Texture, below the content row's `z-10`.
          The mesh is a dark-theme flourish only. A second pass in slate was
          tried on the light rail and measured at one luminance step in 255 —
          `mix-blend-overlay` resolves to the backdrop wherever the backdrop is
          near white, whatever colour the strokes are, so no stroke colour and
          no honest opacity can make it appear. A texture nobody can see is not
          worth a second DOM node. (MeshOverlay bakes in `light:opacity-[0.06]`
          that a call site cannot outrank; that is the residue measured, and it
          is why `opacity-0` here reads as "off" without being zero.) */}
      <MeshOverlay opacity="opacity-0 dark:opacity-[0.03]" />
      <div className={HEADER_INNER}>
        {/* The sign-in page's lockup, at rail size: the band scale over the
            wordmark, as wide as the word, with the caret over the 6. It was a
            dark tile holding the scale as six 4px-wide bars with the tallest
            last, which at that size read as a bar chart or a signal meter. Laid
            flat over the name, the rungs are wider than they are tall again, so
            the scale reads as a scale, and the header and the sign-in page show
            one mark. The scale is decorative here: the heading beside it already
            says "Band 6". Below 360px the wordmark steps aside (see
            HEADER_WORDMARK) and `min-w-14` keeps the scale on its own. */}
        <div className={HEADER_LOCKUP}>
          <div className={HEADER_LOCKUP_STACK}>
            <BandLadderMark size="lockup" fluid decorative />
            <h1 className={HEADER_WORDMARK}>Band 6</h1>
          </div>
          <span className={HEADER_SUBLABEL}>HSC Writing Coach</span>
        </div>
        <div className="flex items-center justify-end gap-1 min-[390px]:gap-2 sm:gap-4 ml-auto shrink-0">
          {/* Only when storage has actually failed, and then at every width.
              `role="status"` so it is announced when it appears rather than only
              when someone happens to look at the top of the screen. Below `lg`
              the label drops and the triangle carries it alone — the rail no
              longer wraps, and a 147px chip there would break the header it is
              warning about. `aria-label` states it in full either way, so what
              a screen reader hears does not change with the viewport. */}
          {storageStatus === 'Error' && (
            <div
              role="status"
              aria-label="Storage error — your work may not be saving"
              title="Your work may not be saving — open your profile to check storage"
              className={HEADER_STORAGE_ALERT}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">Storage error</span>
            </div>
          )}
          {/* First in the cluster, nearest the work: it is the one control here
              that is about the plan rather than the app. Renders nothing for
              anyone the upgrade prompt does not sell to. */}
          <HeaderPlanControl user={user} />
          {onOpenMySubjects && (
            <button
              type="button"
              onClick={onOpenMySubjects}
              className={`${HEADER_ACTION} ${HEADER_ACTION_LABELLED}`}
              aria-label="My subjects"
              aria-haspopup="dialog"
              title="My subjects"
            >
              <BookOpen className="w-5 h-5" aria-hidden="true" />
              <span className="hidden lg:inline">My subjects</span>
            </button>
          )}
          <AppHeaderToolsMenu
            user={user}
            storageStatus={storageStatus}
            auditRunning={auditRunning}
            openModal={openModal}
            onOpenAudit={onOpenAudit}
            onOpenReviewQueue={onOpenReviewQueue}
            onOpenClassInsights={onOpenClassInsights}
            onOpenStudentProgress={onOpenStudentProgress}
            onOpenTeacherHub={onOpenTeacherHub}
            onOpenUsageDashboard={onOpenUsageDashboard}
            onOpenRuntimeKeys={onOpenRuntimeKeys}
          />
          {/* The test site's course unlocks panel, for every account, so the whole flow
              can be tried from a student's seat as well as an admin's. */}
          {courseUnlocksTestSite() && (
            <button
              onClick={() => openModal('courseUnlocksPanel')}
              title="Test site: course unlocks"
              aria-label="Test site: course unlocks"
              className={HEADER_ACTION}
              data-testid="course-unlocks-test-button"
            >
              <FlaskConical className="w-5 h-5" />
            </button>
          )}
          <button
            onClick={() => openModal('quickStart')}
            title="Quick start guide, plans and the fine print"
            aria-label="Quick start guide, plans and the fine print"
            className={HEADER_ACTION}
          >
            <LifeBuoy className="w-5 h-5" />
          </button>
          <button
            onClick={() => {
              const next = user.preferences.theme === 'light' ? 'dark' : 'light';
              const updatedUser: User = {
                ...user,
                preferences: { ...user.preferences, theme: next },
              };
              onUpdateUser(updatedUser);
              // Fire-and-forget, but not unhandled: the theme has already
              // changed on screen, and a failed profile write (offline, an
              // expired session) should not surface as an uncaught rejection
              // for a preference the next toggle will save again anyway.
              authService.updateUser(updatedUser).catch(() => {});
            }}
            title={
              user.preferences.theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'
            }
            aria-label={
              user.preferences.theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'
            }
            className={HEADER_ACTION}
          >
            {user.preferences.theme === 'light' ? (
              <Moon className="w-5 h-5" />
            ) : (
              <Sun className="w-5 h-5" />
            )}
          </button>
          <button
            onClick={() => openModal('userProfile')}
            /* Storage mode rides on the title so a student — who never sees the
               tools popover — can still find out where their work is going, at
               any width. The accessible name stays the plain sentence: the
               button opens a profile, and reading a storage mode out as part of
               its name would be noise every time focus lands on it. */
            title={`Open your profile — storage: ${storageStatus}`}
            aria-label="Open your profile"
            className={HEADER_PROFILE}
          >
            <span className="text-xs font-bold hidden sm:block text-slate-900 dark:text-white">
              {user.displayName}
            </span>
            {/* `-600`, not `-500`, and for the same reason every other indigo button
                in the app rests on `-600`: white on `indigo-500` is 4.47:1, which
                is under AA's 4.5:1 for the 12px bold initial this holds. `-600`
                is 6.29:1. The avatar was the one place that had drifted. */}
            <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center text-white font-bold text-xs shadow-lg">
              {avatarInitial(user.displayName)}
            </div>
          </button>
        </div>
      </div>
    </header>
  );
};

// Memoised: App renders on every keystroke in the response, and the header shows none of it.
export default React.memo(AppHeader);
