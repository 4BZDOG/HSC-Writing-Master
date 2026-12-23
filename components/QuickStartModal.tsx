import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
  X,
  Rocket,
  Crown,
  Lightbulb,
  Clock,
  Lock,
  Scale,
  ArrowRight,
  ChevronDown,
} from 'lucide-react';
import type { User } from '../types';
import type { ToastType } from '../hooks/useToast';
import { QUICK_START_ICONS } from './agreementIcons';
import { trackForRole, POWER_TIPS } from '../data/quickStartContent';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import PlanComparison from './PlanComparison';
import { PLAN_LABELS, getUserPlan } from '../services/entitlements';

/**
 * The quick-start guide. Opens by itself on a genuinely new account (see
 * `needsQuickStart`), and is re-openable from the header and the profile —
 * the first-run tour you can actually get back to.
 *
 * Three tabs, because they answer three different questions: how do I use
 * this, what does it cost, and what am I missing. Content for all three comes
 * from `data/quickStartContent.ts` and the live entitlement rules, so a new
 * step or a changed plan needs no work here.
 *
 * The header is the same surface as the body, set off by a hairline, so the
 * dialog reads as one quiet document rather than a coloured banner.
 */

type QuickStartTab = 'guide' | 'plans' | 'tips';

interface QuickStartModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  /** Opens the Terms & Privacy reader — offered as a footer link. Left out where
   *  no reader is mounted (the parent dashboard). */
  onOpenLegal?: () => void;
  /** Passed through to the plan comparison, whose School licence route can
   *  start a checkout and has to be able to report a failure. */
  showToast: (message: string, type: ToastType) => void;
  /** Which tab opens first. The profile's "Compare plans" opens on `plans`;
   *  AppModals keys this component on the value so a re-open honours it. */
  initialTab?: QuickStartTab;
}

const QuickStartModal: React.FC<QuickStartModalProps> = ({
  isOpen,
  onClose,
  user,
  onOpenLegal,
  showToast,
  initialTab = 'guide',
}) => {
  const [tab, setTab] = useState<QuickStartTab>(initialTab);
  // The body scrolls, and its bottom edge says so while there is more below.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(false);
  const updateAtEnd = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight <= 8);
  }, []);
  useEffect(() => {
    updateAtEnd();
    window.addEventListener('resize', updateAtEnd);
    return () => window.removeEventListener('resize', updateAtEnd);
  }, [updateAtEnd, tab, isOpen]);
  useEscapeKey(isOpen, onClose);
  // Tab stays inside the dialog while it is open, and focus returns to
  // whatever opened it on close. Partners `useEscapeKey` — same stack,
  // same topmost-only arbitration.
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);
  useScrollLock(isOpen);

  if (!isOpen) return null;

  const track = trackForRole(user.role);
  const plan = getUserPlan(user);
  // The plan comparison is not a guide, so it does not wear the guide's header.
  // "Quick start · 3 min read" over "Set your class up in five steps" told a
  // person deciding whether to pay that they were reading a how-to.
  const header =
    tab === 'plans'
      ? {
          eyebrow: 'Plans',
          timeToRead: '',
          title: 'What each plan includes',
          intro: 'Free, Band 6 Plus and School, compared on the access rules the app enforces.',
        }
      : track;

  const TABS: { id: QuickStartTab; label: string; icon: typeof Rocket }[] = [
    { id: 'guide', label: 'Getting started', icon: Rocket },
    // Named for what it shows — three plans, not two. It was "Free vs Plus"
    // while the table already carried a School column with its own price.
    { id: 'plans', label: 'Compare plans', icon: Crown },
    { id: 'tips', label: 'Good to know', icon: Lightbulb },
  ];

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-quickstart bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quickstart-title"
    >
      <div className="clip-stable w-full max-w-3xl rounded-surface bg-[rgb(var(--color-bg-surface))] border border-white/10 light:border-slate-300 shadow-[0_32px_96px_-16px_rgba(0,0,0,0.7)] overflow-hidden animate-fade-in-up flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="relative px-6 sm:px-8 py-6 bg-[rgb(var(--color-bg-surface))] light:bg-white border-b border-white/10 light:border-slate-200 shrink-0">
          <button
            onClick={onClose}
            aria-label="Close"
            /* z-20, above the header's own content wrapper.
               That wrapper is `relative z-10` and comes LATER in the DOM, so
               at the same z-index it wins the stacking contest and covers this
               button. At laptop width the title block is narrow enough that
               they never overlap; at a phone width the headline wraps, the
               block grows under the X, and the close button silently stops
               working — Playwright reported the wrapper "intercepts pointer
               events" for every click on it. The only way out of the guide on
               a phone was "Start writing" at the bottom, or Escape. */
            className="absolute top-3 right-3 w-11 h-11 flex items-center justify-center rounded-xl text-[rgb(var(--color-text-secondary))] hover:text-[rgb(var(--color-text-primary))] hover:bg-[rgb(var(--color-bg-surface-inset))] transition-colors z-20"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="relative z-10 pr-10">
            <span className="t-label text-[rgb(var(--color-text-muted))] flex items-center gap-2">
              {header.eyebrow}
              {header.timeToRead && (
                <span className="inline-flex items-center gap-1 text-[rgb(var(--color-text-muted))]">
                  <Clock className="w-3 h-3" /> {header.timeToRead}
                </span>
              )}
            </span>
            <h2
              id="quickstart-title"
              className="text-2xl sm:text-3xl font-black tracking-tighter leading-tight mt-1 text-white light:text-slate-900"
            >
              {header.title}
            </h2>
            <p className="text-sm text-slate-300 light:text-slate-600 leading-relaxed mt-2 max-w-xl font-medium">
              {header.intro}
            </p>
          </div>
        </div>

        {/* Tabs. A row of 44px tabs that scrolls sideways when it is wider than the
            phone, rather than wrapping into a second line or clipping the last tab. */}
        <div className="flex border-b border-white/5 light:border-slate-200 px-2 sm:px-6 shrink-0 overflow-x-auto custom-scrollbar">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={`t-label shrink-0 min-h-11 px-4 sm:px-5 py-4 border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
                tab === id
                  ? 'border-indigo-500 text-[rgb(var(--color-text-primary))]'
                  : 'border-transparent text-[rgb(var(--color-text-muted))] hover:text-[rgb(var(--color-text-primary))]'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 ${tab === id ? 'text-indigo-400 light:text-indigo-600' : ''}`}
              />{' '}
              {label}
            </button>
          ))}
        </div>

        {/*
          Focusable because it scrolls. The "Getting started" tab is a list of
          steps with nothing interactive in it, so a keyboard user could tab to
          the tabs above and the buttons below but never scroll the guide
          itself — the one panel whose whole job is to be read. `tabIndex={0}`
          makes the arrow keys work on it; the label says which panel has
          focus, since the three tabs share this one container.
         */}
        <div className="relative flex-1 min-h-0 flex flex-col">
          <div
            ref={scrollRef}
            onScroll={updateAtEnd}
            className="flex-1 min-h-0 p-6 sm:p-8 overflow-y-auto custom-scrollbar"
            tabIndex={0}
            role="region"
            aria-label={`${TABS.find((t) => t.id === tab)?.label ?? 'Guide'} — scrollable`}
          >
            {tab === 'guide' && (
              <>
                <ol className="space-y-4">
                  {track.steps.map((step, index) => {
                    const Icon = QUICK_START_ICONS[step.icon];
                    return (
                      <li
                        key={step.title}
                        className="flex gap-4 p-5 rounded-2xl bg-white/[0.03] light:bg-surface-inset border border-white/5 light:border-slate-300"
                      >
                        <div className="shrink-0 flex flex-col items-center gap-2">
                          <span className="w-10 h-10 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 light:text-indigo-600">
                            <Icon className="w-4 h-4" />
                          </span>
                          <span className="t-label tabular-nums text-[rgb(var(--color-text-muted))]">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-black text-[rgb(var(--color-text-primary))] leading-snug">
                            {step.title}
                          </h3>
                          <p className="text-xs leading-relaxed text-[rgb(var(--color-text-secondary))] mt-1.5">
                            {step.body}
                          </p>
                          {step.detail && (
                            // The detail is there for whoever wants it. Collapsed, the
                            // step reads as a title and one sentence.
                            <details className="group mt-3">
                              <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg text-xs font-semibold text-indigo-400 light:text-indigo-700 hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">
                                <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
                                <span className="group-open:hidden">
                                  Show the detail for “{step.title}”
                                </span>
                                <span className="hidden group-open:inline">
                                  Hide the detail for “{step.title}”
                                </span>
                              </summary>
                              <ul className="mt-2.5 space-y-1.5">
                                {step.detail.map((line) => (
                                  <li
                                    key={line}
                                    className="text-xs leading-relaxed text-[rgb(var(--color-text-muted))] flex gap-2.5"
                                  >
                                    <span className="mt-1.5 shrink-0 w-1 h-1 rounded-full bg-indigo-400/60" />
                                    <span>{line}</span>
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                          {/* Never let the guide promise something this account
                            cannot do — the note only appears when the feature
                            is genuinely beyond their plan. */}
                          {step.planNote && plan === 'free' && (
                            <p className="mt-3 inline-flex items-start gap-2 text-xs text-amber-500 light:text-amber-800 leading-relaxed">
                              <Lock className="w-3 h-3 mt-0.5 shrink-0" />
                              {step.planNote}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>

                <div className="mt-5 p-5 rounded-2xl bg-indigo-500/[0.07] light:bg-indigo-100/60 border border-indigo-500/20 light:border-indigo-300">
                  <span className="t-label text-indigo-400 light:text-indigo-700 block mb-2">
                    The one thing to remember
                  </span>
                  <p className="text-xs leading-relaxed text-[rgb(var(--color-text-secondary))] font-medium">
                    {track.closer}
                  </p>
                </div>
              </>
            )}

            {tab === 'plans' && (
              <>
                <p className="text-xs leading-relaxed text-[rgb(var(--color-text-secondary))] mb-5">
                  {/* A parent holds no plan of their own, so "You are on Free" would
                    describe nothing; what they are choosing is their child's plan. */}
                  {user.role === 'parent' ? (
                    <>Here is what each plan gives a student, and what it costs.</>
                  ) : (
                    <>
                      You are on <span className="font-bold">{PLAN_LABELS[plan]}</span>. Here is
                      exactly what that includes — and what the other plans add.
                    </>
                  )}{' '}
                  Everything below is read straight from the app’s own access rules, so it is always
                  current.
                </p>
                <PlanComparison user={user} showToast={showToast} onDone={onClose} />
              </>
            )}

            {tab === 'tips' && (
              <>
                <ul className="space-y-3">
                  {POWER_TIPS.map((tip) => (
                    <li
                      key={tip.label}
                      className="flex items-start gap-4 p-4 rounded-2xl bg-white/[0.03] light:bg-surface-inset border border-white/5 light:border-slate-300"
                    >
                      <span className="t-label shrink-0 px-2.5 py-1 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 light:text-indigo-700">
                        {tip.label}
                      </span>
                      <p className="text-xs leading-relaxed text-[rgb(var(--color-text-secondary))] pt-0.5">
                        {tip.body}
                      </p>
                    </li>
                  ))}
                </ul>

                {onOpenLegal && (
                  <button
                    onClick={onOpenLegal}
                    className="mt-5 w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-white/[0.03] light:bg-surface-elevated border border-white/5 light:border-slate-300 hover:bg-white/[0.06] light:hover:bg-surface-inset transition-colors text-left"
                  >
                    <Scale className="w-4 h-4 text-indigo-400 light:text-indigo-600 shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="t-label block text-[rgb(var(--color-text-primary))]">
                        Your agreement, terms and privacy
                      </span>
                      <span className="block text-xs text-[rgb(var(--color-text-muted))] mt-0.5">
                        What the AI marker is, who can see what, and what we do with the work.
                      </span>
                    </span>
                    <ArrowRight className="w-4 h-4 text-slate-400 light:text-slate-600 shrink-0" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* On a phone the note takes its own line above the buttons. Beside them it
            wrapped to three lines, and "More below" broke across two. */}
        <div className="px-6 sm:px-8 py-4 border-t border-white/5 light:border-slate-200 shrink-0 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <span className="t-label text-[rgb(var(--color-text-muted))]">
            Re-open any time from your profile
          </span>
          <div className="flex items-center justify-end gap-3">
            {/* The cue that more steps follow. It sits in the footer, beside the
                button, so it never covers the text of the step above it. */}
            {!atEnd && (
              <span
                aria-hidden="true"
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-[rgb(var(--color-text-secondary))] bg-[rgb(var(--color-bg-surface-elevated))] border border-white/10 light:border-slate-400 shadow-sm"
              >
                <ChevronDown className="w-3.5 h-3.5" /> More below
              </span>
            )}
            <button
              onClick={onClose}
              className="t-label whitespace-nowrap min-h-11 px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg active:scale-[0.98] transition-all"
            >
              {tab === 'guide' ? 'Start writing' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default QuickStartModal;
