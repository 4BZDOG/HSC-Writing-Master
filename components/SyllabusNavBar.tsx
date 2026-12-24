import React from 'react';
import { Pencil, Award, Link2 } from 'lucide-react';
import { Prompt } from '../types';
import { getTargetBand, getCommandTermInfo, getPromptTermInfo } from '../data/commandTerms';
import { getTierScaleConfig, getBandRgb } from '../utils/renderUtils';
import { marksLabel } from '../utils/marksLabel';
import Breadcrumb from './Breadcrumb';
import type { SyllabusCrumb } from '../types';

// The crumb shape now lives in `types.ts` so this bar and the workspace
// breadcrumb build the path from one definition, instead of two that drift
// apart. Re-exported so existing imports of `SyllabusCrumb` from here keep
// working.
export type { SyllabusCrumb };

interface SyllabusNavBarProps {
  /** Course → Topic → Sub-Topic → Dot Point (the path above the question). */
  crumbs: SyllabusCrumb[];
  prompt: Prompt;
  /** Re-open the full syllabus navigator without changing the selection. */
  onExpand: () => void;
  /**
   * The "Change" button, so `App` can hand focus to it when the navigator
   * folds. "Collapse to breadcrumb" makes its own wrapper `inert` on the click
   * that presses it; this bar is what replaces it, and this button is its
   * counterpart control.
   */
  expandButtonRef?: React.Ref<HTMLButtonElement>;
  /** Copy a shareable link to this question (teachers/admins only). */
  onShareAssignment?: () => void;
}

/**
 * The collapsed state of the syllabus navigator. Once a student has chosen a
 * course → … → question, the tall picker folds down into this single elegant
 * bar so the screen belongs to the writing. It stays a live breadcrumb: any
 * level can be clicked to jump back and re-choose, and "Change" re-opens the
 * full navigator with the current selection intact.
 */
const SyllabusNavBar: React.FC<SyllabusNavBarProps> = ({
  crumbs,
  prompt,
  onExpand,
  onShareAssignment,
  expandButtonRef,
}) => {
  const verbInfo = getPromptTermInfo(prompt);
  // Clamped exactly as `PromptSelector` clamps it, so the two surfaces cannot
  // disagree about a question's tier by construction rather than by luck.
  const safeTier = Math.max(1, Math.min(6, Math.floor(verbInfo.tier || 4)));
  const targetBand = getTargetBand(prompt.totalMarks, safeTier);
  // Tier-identity colour; the band number stays in the text badge.
  const band = getTierScaleConfig(safeTier);
  const marks = marksLabel(prompt.totalMarks);

  return (
    <div
      // The tier's trim down the left is the bar's own edge (`card-rule-left`), so it
      // follows the rounded corners. It reads the tier from `--band-rgb`.
      className={`clip-stable card-rule-left relative overflow-hidden rounded-panel border ${band.border} band-surface-primary bg-[rgb(var(--color-bg-surface-elevated))]/50 light:bg-white backdrop-blur-xl shadow-lg animate-fade-in`}
      style={{ '--band-rgb': getBandRgb(safeTier) } as React.CSSProperties}
    >
      <div className="flex items-center justify-between gap-4 pl-6 pr-4 py-3.5">
        <div className="min-w-0 flex-1">
          {/* Path breadcrumb — each level jumps back to re-choose. The same
              component the workspace renders, one density down. */}
          <Breadcrumb items={crumbs} size="dense" label="Syllabus path" />

          {/* The question's own TEXT used to sit here, on a second row under
              the path, truncated at 13px.

              It was defended as the copy "a student reads while the card is
              scrolled away". That is not something this bar can do. It is a
              plain flex child of `<main>` (see `App.tsx`) with no `sticky`, and
              it sits ABOVE the question card — so it scrolls off FIRST, and
              there is no scroll position at which it is visible and the card is
              not. The question was simply being stated twice, ~430px apart,
              once truncated small and once as the card's own content in the
              reading face at 20px.

              What identifies the question rather than the path — the verb, the
              marks and the target band — moves to the row below, where the
              controls already are. The bar is one row now. */}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {/* Below `xl` the marks and band are not shown here: the path needs the
              width, and the Writing Prompt card directly beneath repeats both. The
              chip's title keeps them one hover away, so nothing is lost. */}
          <span
            className={`t-label shrink-0 px-2 py-0.5 rounded-lg ${band.solidBg} ${band.solidText} shadow-sm`}
            title={`${prompt.verb} · ${marks} · Band ${targetBand}`}
          >
            {prompt.verb}
          </span>
          <div className="t-label hidden xl:flex items-center gap-2.5 text-[rgb(var(--color-text-muted))]">
            <span className="band-chip rounded-lg px-2 py-0.5">{marks}</span>
            <span className="w-px h-3.5 bg-edge" />
            <span
              className={`band-chip flex items-center gap-1.5 rounded-lg px-2 py-0.5 ${band.text}`}
            >
              <Award className="w-3.5 h-3.5" /> Band {targetBand}
            </span>
          </div>
          {/* The two buttons are the 44px touch floor on a phone, where the bar
              has nothing else to tap; they step down to 36px from `sm`. */}
          {onShareAssignment && (
            <button
              onClick={onShareAssignment}
              aria-haspopup="dialog"
              className={`flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-xl ${band.text} ${band.border} border ${band.bg} hover:brightness-110 active:scale-[0.98] transition-all`}
              title="Share assignment link"
              aria-label="Share assignment link"
            >
              <Link2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            ref={expandButtonRef}
            onClick={onExpand}
            aria-label="Change question"
            className={`t-label flex items-center gap-2 px-3.5 h-11 sm:h-9 rounded-xl border ${band.border} ${band.bg} ${band.text} hover:brightness-110 active:scale-[0.98] transition-all`}
            title="Open the syllabus navigator to change your selection"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Change</span>
          </button>
        </div>
      </div>
    </div>
  );
};

// Memoised: App renders on every keystroke in the response, and this bar shows none of it.
export default React.memo(SyllabusNavBar);
