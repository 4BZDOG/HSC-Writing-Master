import React from 'react';
import { DotPoint } from '../../../types';
import { FacultyGroup, TreeNode } from './auditModel';
import { BranchGapSummary, GapBadges } from './AuditPieces';
import { LEVEL_ICON_TINT } from '../../../utils/levelColors';
import {
  SUBJECT_AREA_FULL_NAME,
  SUBJECT_AREA_ICON,
  SUBJECT_AREA_ICON_TINT,
  SUBJECT_AREA_RULE,
} from '../../../utils/subjectAreas';
import {
  BookOpen,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  Hash,
  Layers,
  Square,
  Target,
} from 'lucide-react';

/**
 * One row of the audit tree.
 *
 * Split out and memoised. The tree draws around 1,500 rows for the three
 * shipped courses, and every one of them used to be rebuilt whenever anything
 * in the studio changed — a keystroke in the search box, a single checkbox, a
 * batch task finishing. The props here are the node plus two booleans, and the
 * node's identity only changes when Immer actually replaces the entity behind
 * it, so ticking one row now re-renders that row rather than the library.
 *
 * The handlers take the id back rather than closing over it, so the parent can
 * hold them stable across renders — a callback rebuilt per row would defeat the
 * memo it is passed to.
 */
interface AuditTreeRowProps {
  node: TreeNode;
  level: number;
  isSelected: boolean;
  isExpanded: boolean;
  hasChildren: boolean;
  /** This is the row the arrow keys are on, and the tree has focus. */
  isActive: boolean;
  /** This question is the one in the side panel. */
  isOpen: boolean;
  onToggleSelect: (id: string, checked: boolean, extend: boolean) => void;
  onToggleExpand: (id: string) => void;
  /** Shows a question in the side panel. */
  onOpen: (id: string) => void;
}

/** One indent step. The tree gained a sixth level when courses moved under
 *  their faculty, so the step came down from 24px to keep a question's text
 *  starting well left of centre. */
export const INDENT_STEP = 20;

/**
 * Faculty and course rows pin to the top of the tree while their own subtree
 * scrolls past.
 *
 * Expanded, the shipped library is around 1,500 rows: scroll into the middle of
 * one and the screen is a list of dot points and questions with nothing saying
 * which course, let alone which faculty, they belong to — and the answer is
 * hundreds of rows back up. Two levels pin, which is the two a reader loses
 * first; topics and sub-topics stay in the flow because four sticky bands would
 * be most of a short window.
 *
 * The offsets are why the heights below are fixed rather than derived from
 * padding: a course pins directly under the faculty band, so it has to know how
 * tall that band is. They are the heights those rows already had.
 */
const TREE_HEADER_H = 'h-8'; // 32px: the column labels pinned above both bands
const FACULTY_ROW_H = 'h-11'; // 44px
const BRANCH_ROW_H = 'h-9'; // 36px
const FACULTY_STICKY_TOP = 'top-8'; // clears the column labels exactly
const COURSE_STICKY_TOP = 'top-[4.75rem]'; // column labels (32px) plus the faculty band (44px)

/**
 * A pinned row scrolls over the rows behind it, so it needs a ground of its
 * own — the row's own fill is a translucent tint over the tree's background,
 * and left transparent the content underneath reads straight through it.
 */
const STICKY_GROUND = 'bg-[rgb(var(--color-bg-base))]';

/**
 * Where the keyboard is.
 *
 * The focus itself sits on the `treeitem` wrapper, which also contains the
 * whole subtree — outlining that would draw a box around a hundred rows. So
 * the wrapper's own outline is suppressed and the ring is drawn here, on the
 * row, which is what the arrow keys actually move between.
 */
const ACTIVE_RING = 'ring-2 ring-inset ring-indigo-400/70 light:ring-indigo-500/70';

/**
 * Where the readouts start, measured from the row's left edge.
 *
 * Everything before this — the tick, the chevron, the level glyph and the name
 * — shares one bounded column, and the indent is spent out of it rather than
 * added to it, so the coverage bar and the Q/S figures land in the same place
 * on a faculty band and on a dot point five levels under it. Without the
 * subtraction each level pushed its own readouts one step further right and
 * the column zig-zagged down the page.
 */
const NAME_COLUMN_REM = 46;
const nameColumnCap = (level: number) => `calc(${NAME_COLUMN_REM}rem - ${level * INDENT_STEP}px)`;

/**
 * The readout slots, named once. `TreeColumnHeader` pins labels over these same
 * classes, so a label and the figures under it cannot drift apart when a width
 * changes.
 */
// The floor keeps the tally clear of a long name: at 1280 the name is what gives way.
// Keep the flexible spacer below lg, even when the tally itself is hidden.
// Removing it makes each row's figures follow the length of its name.
const GAP_SLOT =
  'group-data-[compact]/tree:max-2xl:!hidden flex flex-1 min-w-0 invisible lg:visible lg:min-w-[6rem] items-center justify-end lg:pr-5';
// Beside an open question there is no room for the readouts until 2xl, so the names keep it.
// Sight lines: a hairline at the start of each readout column, in every row, so a figure
// can be followed back to its column. Both sides of the column share these colours.
const GUIDE = 'border-white/[0.16] light:border-slate-400';
const COVERAGE_SLOT = `group-data-[compact]/tree:max-2xl:!hidden hidden sm:flex items-center gap-2.5 shrink-0 border-l ${GUIDE} pl-3`;
const COVERAGE_BAR = 'w-16 lg:w-28';
const COVERAGE_PCT = 'w-9 text-right';
const FIGURES_SLOT =
  'group-data-[compact]/tree:max-2xl:!hidden flex shrink-0 items-center gap-4 ml-4';
const FIGURE = `w-20 pl-3 text-right border-l ${GUIDE}`;

const coverageTone = (pct: number) =>
  pct < 50
    ? 'text-red-400 light:text-red-700'
    : pct < 80
      ? 'text-amber-400 light:text-amber-800'
      : 'text-emerald-400 light:text-emerald-800';

const coverageFill = (pct: number) =>
  pct < 50 ? 'bg-red-400' : pct < 80 ? 'bg-amber-400' : 'bg-emerald-400';

/**
 * How much of this branch of the syllabus carries a question, as a bar.
 *
 * This was a pill reading "100%" pinned to the right edge of a row that was
 * otherwise empty from the label across. A percentage in a pill is a number you
 * read one row at a time; a bar at a fixed width is a shape you read down a
 * column, which is the actual question being asked of this screen — which topic
 * is furthest behind. Fixed width, not stretched to fill: a bar whose length
 * depended on how long the label above it was would compare nothing.
 */
const CoverageMeter: React.FC<{ covered: number; total: number }> = ({ covered, total }) => {
  const pct = total > 0 ? Math.round((covered / total) * 100) : 0;
  return (
    <div
      className={COVERAGE_SLOT}
      title={`${covered} of ${total} dot points have at least one question`}
    >
      <div
        className={`${COVERAGE_BAR} h-1.5 rounded-full bg-white/[0.14] light:bg-slate-300 ring-1 ring-inset ring-white/[0.08] light:ring-slate-400 overflow-hidden`}
      >
        <div
          className={`h-full rounded-full ${coverageFill(pct)}`}
          style={{ width: `${pct}%` }}
          aria-hidden="true"
        />
      </div>
      <span className={`font-mono text-[10px] tabular-nums ${COVERAGE_PCT} ${coverageTone(pct)}`}>
        {pct}%
      </span>
    </div>
  );
};

/**
 * The faculty band.
 *
 * A faculty is not a sixth syllabus level, so it does not take a sixth level
 * hue or another `Folder`-family glyph — it is the boundary a school's own
 * structure draws across the library, and it is drawn as one: the subject's
 * mark, its name in the section voice, and a rule beneath it in the faculty's
 * colour. `LEVEL_ICON_TINT`'s five levels, five hues stays intact underneath.
 */
const FacultyRow: React.FC<AuditTreeRowProps> = ({
  node,
  isSelected,
  isExpanded,
  isActive,
  onToggleSelect,
  onToggleExpand,
}) => {
  const group = node.dataRef as FacultyGroup;
  const Icon = SUBJECT_AREA_ICON[group.area];
  const courseCount = group.courses.length;

  return (
    <div
      className={`relative flex items-center ${FACULTY_ROW_H} pl-4 pr-6 border-b border-white/10 light:border-slate-300 transition-colors ${isActive ? ACTIVE_RING : ''} ${
        isSelected
          ? 'bg-indigo-500/10 light:bg-indigo-50'
          : 'bg-white/[0.02] light:bg-slate-100/70 hover:bg-white/[0.05] light:hover:bg-slate-100'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0 top-0 bottom-0 w-[3px] ${SUBJECT_AREA_RULE[group.area]}`}
      />
      <div className="flex items-center gap-3 min-w-0 mr-4">
        <button
          onClick={(e) => onToggleSelect(node.id, !isSelected, e.shiftKey)}
          aria-label={`${isSelected ? 'Deselect' : 'Select'} the whole ${node.label} faculty`}
          aria-pressed={isSelected}
          tabIndex={-1}
          className={`transition-all ${isSelected ? 'opacity-100 scale-110' : 'opacity-60 hover:opacity-100'}`}
        >
          {isSelected ? (
            <CheckSquare className="w-4 h-4 text-indigo-400 light:text-indigo-700" />
          ) : (
            <Square className="w-4 h-4 text-slate-400 light:text-slate-700" />
          )}
        </button>
        <button
          onClick={() => onToggleExpand(node.id)}
          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.label}`}
          tabIndex={-1}
          className="p-1 text-slate-400 light:text-slate-600"
        >
          {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        <Icon className={`w-4 h-4 shrink-0 ${SUBJECT_AREA_ICON_TINT[group.area]}`} />
        <span
          className="t-section text-white light:text-slate-900 truncate"
          title={SUBJECT_AREA_FULL_NAME[group.area]}
        >
          {node.label}
        </span>
        <span className="t-label text-slate-300 light:text-slate-700 whitespace-nowrap">
          {courseCount} course{courseCount === 1 ? '' : 's'}
        </span>
      </div>
      <div className={GAP_SLOT}>
        <BranchGapSummary stats={node.stats} />
      </div>
      <CoverageMeter covered={node.stats.coveredDotPoints} total={node.stats.totalDotPoints} />
      <div
        className={`${FIGURES_SLOT} text-[10px] font-bold text-slate-300 light:text-slate-800 font-mono`}
      >
        <div className={FIGURE} title={`${node.stats.questions} questions`}>
          {node.stats.questions}
        </div>
        <div className={FIGURE} title={`${node.stats.samples} sample answers`}>
          {node.stats.samples}
        </div>
      </div>
    </div>
  );
};

const BranchRow: React.FC<AuditTreeRowProps> = (props) => {
  const {
    node,
    level,
    isSelected,
    isExpanded,
    hasChildren,
    isActive,
    isOpen,
    onToggleSelect,
    onToggleExpand,
    onOpen,
  } = props;

  return (
    <div
      className={`flex items-center ${BRANCH_ROW_H} pr-6 hover:bg-white/[0.03] light:hover:bg-slate-50 transition-all group border-b border-white/10 light:border-slate-300 ${isActive ? ACTIVE_RING : ''} ${isOpen ? 'bg-indigo-500/20 light:bg-indigo-100' : isSelected ? 'bg-indigo-500/5 light:bg-indigo-50' : ''}`}
      style={{ paddingLeft: `${level * INDENT_STEP + 16}px` }}
    >
      <button
        onClick={(e) => onToggleSelect(node.id, !isSelected, e.shiftKey)}
        aria-label={`${isSelected ? 'Deselect' : 'Select'} ${node.label}`}
        aria-pressed={isSelected}
        tabIndex={-1}
        className={`mr-3 transition-all ${isSelected ? 'opacity-100 scale-110' : 'opacity-60 group-hover:opacity-100'}`}
      >
        {isSelected ? (
          <CheckSquare className="w-4 h-4 text-indigo-400 light:text-indigo-700" />
        ) : (
          <Square className="w-4 h-4 text-slate-400 light:text-slate-700" />
        )}
      </button>
      <button
        onClick={() => onToggleExpand(node.id)}
        aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.label}`}
        aria-hidden={!hasChildren}
        tabIndex={-1}
        className={`mr-2 p-1 text-slate-400 light:text-slate-600 ${hasChildren ? 'visible' : 'invisible'}`}
      >
        {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
      </button>
      <div
        className={`flex items-center gap-3 min-w-0 mr-4 ${node.type === 'prompt' ? 'flex-1' : ''}`}
        style={node.type === 'prompt' ? undefined : { maxWidth: nameColumnCap(level) }}
      >
        {node.type === 'course' && (
          <BookOpen className={`w-4 h-4 shrink-0 ${LEVEL_ICON_TINT.course}`} />
        )}
        {node.type === 'topic' && (
          <Layers className={`w-4 h-4 shrink-0 ${LEVEL_ICON_TINT.topic}`} />
        )}
        {node.type === 'subTopic' && (
          <Folder className={`w-4 h-4 shrink-0 ${LEVEL_ICON_TINT.subTopic}`} />
        )}
        {node.type === 'dotPoint' &&
          ((node.dataRef as DotPoint).focusAreas?.length ? (
            <Target className={`w-4 h-4 shrink-0 ${LEVEL_ICON_TINT.dotPoint}`} />
          ) : (
            <Hash className="w-4 h-4 shrink-0 text-slate-600" />
          ))}
        {node.type === 'prompt' && (
          <FileText className={`w-4 h-4 shrink-0 ${LEVEL_ICON_TINT.prompt}`} />
        )}
        {/* The name does what a click on it should: a question opens beside the tree, a branch
            opens in it. */}
        <button
          type="button"
          tabIndex={-1}
          title={node.label}
          onClick={() => (node.type === 'prompt' ? onOpen(node.id) : onToggleExpand(node.id))}
          className={`text-sm text-left truncate font-medium ${node.type === 'course' ? 'font-black text-white light:text-slate-900 tracking-tight' : node.type === 'topic' ? 'font-semibold text-white light:text-slate-900' : 'text-slate-300 light:text-slate-700'} ${node.type === 'prompt' ? 'hover:underline underline-offset-2' : ''}`}
        >
          {node.label}
        </button>
        <GapBadges node={node} />
      </div>
      {node.type !== 'prompt' && (
        <div className={GAP_SLOT}>
          <BranchGapSummary stats={node.stats} />
        </div>
      )}
      {node.type !== 'prompt' && (
        <CoverageMeter covered={node.stats.coveredDotPoints} total={node.stats.totalDotPoints} />
      )}
      {node.type !== 'prompt' && (
        <div
          className={`${FIGURES_SLOT} text-[10px] font-bold text-slate-300 light:text-slate-800 font-mono`}
        >
          <div className={FIGURE} title={`${node.stats.questions} questions`}>
            {node.stats.questions}
          </div>
          <div className={FIGURE} title={`${node.stats.samples} sample answers`}>
            {node.stats.samples}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * The column labels, pinned above the whole tree.
 *
 * The readouts were figures with no names: a red "304" beside ENGLISH, "32%" and
 * "457" and "1444" on the faculty band, and nothing saying what any of them
 * measured until the cursor found a tooltip. These labels sit over the same
 * slots the rows draw into, so each one names its column in place.
 *
 * It lives inside the tree's scroll container and pins at the top, so it is
 * always in view while the faculty and course bands pin under it.
 */
export const TreeColumnHeader: React.FC = () => {
  const label = 't-label text-slate-400 light:text-slate-700 whitespace-nowrap';
  return (
    <div
      aria-hidden="true"
      className={`sticky top-0 z-30 flex items-center ${TREE_HEADER_H} pl-4 pr-6 border-b border-white/10 light:border-slate-300 ${STICKY_GROUND}`}
    >
      <span className={label}>Syllabus</span>
      <span
        className={`${GAP_SLOT} ${label}`}
        title="Gaps: each coloured figure counts one kind of gap in that part of the syllabus"
      >
        Gaps
      </span>
      <div className={`${COVERAGE_SLOT} ${label}`}>
        <span className={`${COVERAGE_BAR} text-left`}>Coverage</span>
        <span className={COVERAGE_PCT} aria-hidden="true" />
      </div>
      <div className={`${FIGURES_SLOT} ${label}`}>
        <span className={FIGURE}>Questions</span>
        <span className={FIGURE}>Samples</span>
      </div>
    </div>
  );
};

/**
 * The row, plus the ground it pins to when it is one of the two levels that
 * pin. The wrapper is what carries `position: sticky`, not the row itself:
 * the row lives inside a `treeitem` that also holds its whole subtree, and
 * making THAT sticky would pin the branch rather than its heading.
 */
const AuditTreeRowInner: React.FC<AuditTreeRowProps> = (props) => {
  const row = props.node.type === 'faculty' ? <FacultyRow {...props} /> : <BranchRow {...props} />;

  if (props.node.type === 'faculty')
    return <div className={`sticky ${FACULTY_STICKY_TOP} z-20 ${STICKY_GROUND}`}>{row}</div>;
  if (props.node.type === 'course')
    return <div className={`sticky ${COURSE_STICKY_TOP} z-10 ${STICKY_GROUND}`}>{row}</div>;
  return row;
};

const AuditTreeRow = React.memo(AuditTreeRowInner);
AuditTreeRow.displayName = 'AuditTreeRow';

export default AuditTreeRow;
