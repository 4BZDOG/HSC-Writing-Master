import React from 'react';

export interface ReportNavItem {
  /** The id of the section the link goes to. */
  id: string;
  label: string;
}

interface ReportNavProps {
  items: ReportNavItem[];
  className?: string;
}

/**
 * Links to the report's sections, held at the top of the report as it scrolls.
 *
 * A long response makes a long report, and the criteria and the response sat
 * several screens below the mark. These are plain in-page links, so they work
 * with a keyboard and a screen reader, and they scroll the section into view
 * rather than jumping, unless the reader has asked for less motion.
 */
const ReportNav: React.FC<ReportNavProps> = ({ items, className = '' }) => {
  if (items.length < 2) return null;
  const go = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  };
  return (
    <nav
      aria-label="Report sections"
      className={`no-print sticky top-0 z-10 -mx-1 px-1 py-2 bg-[rgb(var(--color-bg-base))]/90 backdrop-blur-sm ${className}`}
    >
      <ul className="flex gap-2 overflow-x-auto custom-scrollbar">
        {items.map((item) => (
          <li key={item.id} className="shrink-0">
            <a
              href={`#${item.id}`}
              onClick={(e) => go(e, item.id)}
              className="t-label inline-flex items-center min-h-9 px-3 rounded-full border border-slate-500 bg-surface text-slate-800 hover:bg-surface-inset dark:border-white/30 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60"
            >
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
};

export default ReportNav;
