import React, { useEffect, useRef, useState } from 'react';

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
 * How far below the top of the desk a section counts as the one being read. The bar
 * itself covers about 60px there, so a section is "reached" once its heading has
 * cleared the bar by a comfortable margin.
 */
const READING_LINE_PX = 120;

/** The nearest ancestor that scrolls vertically: the desk the report sits in. */
const scrollParentOf = (el: HTMLElement | null): HTMLElement | null => {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
    node = node.parentElement;
  }
  return null;
};

/**
 * Links to the report's sections, held at the top of the report as it scrolls.
 *
 * A long response makes a long report, and the criteria and the response sat
 * several screens below the mark. These are plain in-page links, so they work
 * with a keyboard and a screen reader, and they scroll the section into view
 * rather than jumping, unless the reader has asked for less motion.
 *
 * The bar is solid, not translucent, and runs to the edges of the desk, so a
 * section scrolls under it cleanly rather than showing through it. The section
 * being read is marked with `aria-current`, so the bar also says where the reader is.
 */
const ReportNav: React.FC<ReportNavProps> = ({ items, className = '' }) => {
  const navRef = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const idsKey = items.map((item) => item.id).join('|');

  useEffect(() => {
    const ids = idsKey ? idsKey.split('|') : [];
    const scroller = scrollParentOf(navRef.current);
    if (!scroller || ids.length < 2) return;

    const update = () => {
      const present = ids.filter((id) => document.getElementById(id));
      if (!present.length) return;
      const line = scroller.getBoundingClientRect().top + READING_LINE_PX;
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      let found = present[0];
      for (const id of present) {
        if (document.getElementById(id)!.getBoundingClientRect().top <= line) found = id;
      }
      // A short section at the foot of the report may never reach the reading line.
      setCurrent(atEnd ? present[present.length - 1] : found);
    };

    update();
    scroller.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      scroller.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [idsKey]);

  if (items.length < 2) return null;

  const go = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    setCurrent(id);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <nav
      ref={navRef}
      aria-label="Report sections"
      className={`no-print sticky top-0 z-10 -mx-6 sm:-mx-10 px-6 sm:px-10 py-3 bg-surface border-b border-slate-300 dark:border-white/10 ${className}`}
    >
      <ul className="flex gap-2 overflow-x-auto custom-scrollbar">
        {items.map((item) => {
          const active = item.id === current;
          return (
            <li key={item.id} className="shrink-0">
              <a
                href={`#${item.id}`}
                onClick={(e) => go(e, item.id)}
                aria-current={active ? 'true' : undefined}
                className={`t-label inline-flex items-center min-h-9 px-3 rounded-full border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 dark:focus-visible:ring-white/60 ${
                  active
                    ? 'border-slate-700 bg-slate-200 text-slate-900 dark:border-white/60 dark:bg-white/10 dark:text-white'
                    : 'border-slate-400 bg-surface text-slate-800 hover:bg-surface-inset dark:border-white/25 dark:text-slate-200'
                }`}
              >
                {item.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

export default ReportNav;
