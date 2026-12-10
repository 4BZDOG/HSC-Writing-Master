import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { DiscoveredDoc } from '../hooks/useSyllabusData';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { SUBJECT_AREAS, SUBJECT_AREA_ICON, SUBJECT_AREA_TILE } from '../utils/subjectAreas';
import { countQuestions } from '../utils/shippedCatalogue';
import { compareCourseNames } from '../utils/courseGrouping';
import { isSameCourseName } from '../utils/courseNames';
import type { Course, User } from '../types';
import { useCourseUnlockGate } from '../hooks/useCourseUnlocks';
import { useCourseUnlockPrice } from '../hooks/useLivePrices';
import { summariseAvailability } from '../utils/courseAvailability';
import { CourseStatusChip } from './CourseStatusChip';
import {
  ChevronDown,
  Download,
  Loader2,
  AlertCircle,
  Lock,
  Search,
  X,
  Library,
} from 'lucide-react';

interface ManifestImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  discoveredDocs: DiscoveredDoc[];
  onImport: (docs: DiscoveredDoc[]) => Promise<boolean>;
  /** The viewer, so each course can say whether it is purchased, included or to unlock. */
  user?: User | null;
}

/**
 * NESA courses a faculty teaches that the app may not carry. A name the shipped
 * list already holds is dropped where it is read (see `notCarriedNames`), so a
 * course that ships later never shows twice: once to tick and once as "not
 * carried yet". Physics, Visual Arts and eight others did exactly that.
 */
const PLACEHOLDERS: Record<string, string[]> = {
  English: ['English Extension 1', 'English Extension 2'],
  Mathematics: [
    'Mathematics Standard 2',
    'Mathematics Advanced',
    'Mathematics Extension 1',
    'Mathematics Extension 2',
  ],
  Science: ['Physics', 'Earth and Environmental Science'],
  HSIE: ['Modern History', 'Ancient History', 'Business Studies', 'Legal Studies', 'Economics'],
  TAS: ['Design and Technology', 'Engineering Studies', 'Industrial Technology'],
  'Creative Arts': ['Visual Arts', 'Music 1', 'Drama'],
  PDHPE: ['Community and Family Studies'],
};

/** A course's question count as a reader says it. Zero means it ships as structure only. */
const questionsLabel = (n: number): string =>
  n === 0 ? 'No questions yet' : n === 1 ? '1 question' : `${n} questions`;

const MeshOverlay = ({ opacity = 'opacity-[0.05]' }: { opacity?: string }) => (
  <div
    className={`absolute inset-0 ${opacity} pointer-events-none mix-blend-overlay z-0`}
    style={{
      backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='10' viewBox='0 0 10 10' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 0v10M0 1h10' stroke='%23ffffff' stroke-width='0.5' fill='none'/%3E%3C/svg%3E")`,
    }}
  />
);

const ManifestImportModal: React.FC<ManifestImportModalProps> = ({
  isOpen,
  onClose,
  discoveredDocs,
  onImport,
  user = null,
}) => {
  // Purchased, Included, Unlock · price or Coming soon, as the course picker says it.
  const unlockGate = useCourseUnlockGate(user);
  const priceText = useCourseUnlockPrice()?.display ?? null;
  const [localDocs, setLocalDocs] = useState<DiscoveredDoc[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isImporting, setIsImporting] = useState(false);
  // Escape closes this modal like every other modal surface (but never mid-operation).
  useEscapeKey(isOpen && !isImporting, onClose);
  useScrollLock(isOpen);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (isOpen) {
      setLocalDocs([...discoveredDocs]);
      const initialSelected = new Set<string>();
      discoveredDocs.forEach((d) => {
        // A course with no questions yet is listed as coming soon, so it starts
        // unticked. Otherwise "Add N syllabuses" would add courses with nothing in them.
        const isComingSoon = d.type === 'course' && countQuestions(d.data as Course) === 0;
        if (d.selected && !isComingSoon) initialSelected.add(d.id);
      });
      setSelectedIds(initialSelected);
      setError(null);
      setSearchQuery('');
    }
  }, [isOpen, discoveredDocs]);

  const toggleSelect = (id: string) => {
    if (isImporting) return;
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setSelectedIds(newSet);
  };

  const handleSubjectChange = (docId: string, newSubject: string) => {
    setLocalDocs((prev) =>
      prev.map((doc) => (doc.id === docId ? { ...doc, subject: newSubject } : doc))
    );
  };

  const handleImportClick = async () => {
    if (selectedIds.size === 0) return;
    setIsImporting(true);
    setError(null);
    try {
      const docsToImport = localDocs.filter((d) => selectedIds.has(d.id));
      const success = await onImport(docsToImport);
      if (success) onClose();
      // The hook has already raised a notice saying why (no course for a topic,
      // or a failure that changed nothing). This names the outcome, not a
      // pipeline stage, and promises no retry it does not make.
      else setError('Nothing was added. The notice that just appeared says why.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Internal system fault during data synthesis.');
    } finally {
      setIsImporting(false);
    }
  };

  const filteredGroupedDocs = useMemo(() => {
    const groups: Record<string, { docs: DiscoveredDoc[]; placeholders: string[] }> = {};
    const allVisibleDocIds: string[] = [];
    const query = searchQuery.toLowerCase();

    SUBJECT_AREAS.forEach((s) => {
      const subjectDocs = localDocs.filter((doc) => {
        const docSubject = doc.subject || 'Other';
        const matchesSubject =
          docSubject === s || (s === 'Other' && !(SUBJECT_AREAS as string[]).includes(docSubject));
        const matchesQuery =
          doc.name.toLowerCase().includes(query) || doc.source.toLowerCase().includes(query);
        return matchesSubject && matchesQuery;
      });
      // By name, as the course picker lists them: in manifest order a faculty read
      // English Extension 1, English Studies, English EAL/D, English Standard.
      subjectDocs.sort((a, b) => compareCourseNames(a.name, b.name));

      if (subjectDocs.length > 0) {
        subjectDocs.forEach((d) => allVisibleDocIds.push(d.id));
      }

      const subjectPlaceholders = (PLACEHOLDERS[s] || []).filter(
        (ph) =>
          ph.toLowerCase().includes(query) &&
          !localDocs.some((doc) => doc.type === 'course' && isSameCourseName(doc.name, ph))
      );

      if (subjectDocs.length > 0 || subjectPlaceholders.length > 0) {
        groups[s] = { docs: subjectDocs, placeholders: subjectPlaceholders };
      }
    });

    return { groups, allVisibleDocIds };
  }, [localDocs, searchQuery]);

  /** The faculties with names the app does not carry yet, in catalogue order. */
  const notCarried = useMemo(
    () =>
      SUBJECT_AREAS.map((subject) => ({
        subject,
        placeholders: filteredGroupedDocs.groups[subject]?.placeholders ?? [],
      })).filter((entry) => entry.placeholders.length > 0),
    [filteredGroupedDocs]
  );

  /**
   * Fix: Added type assertion to Object.values to prevent 'unknown' type errors during placeholder checking.
   */
  const hasResults = useMemo(
    () =>
      filteredGroupedDocs.allVisibleDocIds.length > 0 ||
      (Object.values(filteredGroupedDocs.groups) as { placeholders: string[] }[]).some(
        (g) => g.placeholders.length > 0
      ),
    [filteredGroupedDocs]
  );

  /** "1 purchased · 3 to unlock · 9 coming soon" across the courses on offer. */
  const availabilitySummary = useMemo(
    () =>
      summariseAvailability(
        localDocs
          .filter((doc) => doc.type === 'course')
          .map((doc) => unlockGate.availabilityOf(doc.data as Course))
      ),
    [localDocs, unlockGate]
  );

  const unresolvedTopicCount = useMemo(
    () =>
      localDocs.filter(
        (doc) => doc.type === 'topic' && !doc.targetCourseId && !doc.targetCourseName
      ).length,
    [localDocs]
  );

  /** Ticks every syllabus in a faculty, or unticks them all when every one is ticked. */
  const toggleFaculty = (ids: string[]) => {
    if (isImporting) return;
    const allTicked = ids.every((id) => selectedIds.has(id));
    const newSet = new Set(selectedIds);
    ids.forEach((id) => (allTicked ? newSet.delete(id) : newSet.add(id)));
    setSelectedIds(newSet);
  };

  const toggleSelectAll = () => {
    if (isImporting) return;
    const visibleDocIds = filteredGroupedDocs.allVisibleDocIds;
    const allVisibleSelected = visibleDocIds.every((id) => selectedIds.has(id));
    const newSet = new Set(selectedIds);
    if (allVisibleSelected) {
      visibleDocIds.forEach((id) => newSet.delete(id));
    } else {
      visibleDocIds.forEach((id) => newSet.add(id));
    }
    setSelectedIds(newSet);
  };
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen);

  if (!isOpen) return null;

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      /* Named by its own heading rather than by a second, separate string.
         The hand-written name was "Import a course pack" while the heading
         read "Add syllabuses", so a screen reader announced the dialog as one
         thing and then read out another — and the two had already drifted
         once. `aria-labelledby` cannot drift. */
      aria-labelledby="manifest-import-title"
      className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-modal-elevated p-3 sm:p-6 animate-fade-in"
    >
      <div className="bg-[rgb(var(--color-bg-surface))]/90 light:bg-white/95 rounded-surface shadow-[0_64px_128px_-24px_rgba(0,0,0,0.7)] w-full max-w-[1200px] border border-white/10 light:border-slate-200 clip-stable animate-fade-in-up overflow-hidden flex flex-col max-h-[calc(100dvh-1.5rem)] sm:max-h-[90dvh] relative">
        <MeshOverlay opacity="opacity-[0.03]" />

        {/* Dynamic Header */}
        <div className="px-5 sm:px-12 pt-6 sm:pt-10 pb-5 sm:pb-6 flex flex-col md:flex-row md:items-center justify-between gap-6 md:gap-10 relative z-10">
          <div className="flex items-center gap-4 sm:gap-8">
            {/* A quiet tile, as on the creator dialogs (utils/creatorChrome.ts).
                It was an indigo-to-sky gradient with a blur behind it that
                brightened and grew on hover, on an icon that does nothing: the
                generic mark finding 8 of the design review took off the login
                page, on the screen a new account meets straight after it. */}
            <div
              aria-hidden="true"
              className="w-12 h-12 sm:w-16 sm:h-16 shrink-0 rounded-tile flex items-center justify-center border bg-indigo-100 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30"
            >
              <Library className="w-6 h-6 sm:w-8 sm:h-8" />
            </div>
            {/* The eyebrow above the heading read "Content Library" and the
                heading read "Content Library". A label that repeats the thing
                it labels is not a label. */}
            <div className="min-w-0">
              <h2
                id="manifest-import-title"
                className="text-2xl sm:text-4xl font-black text-white light:text-slate-900 tracking-tight leading-none"
              >
                Add syllabuses
              </h2>
              <p className="text-slate-400 light:text-muted text-sm font-medium mt-3 max-w-lg leading-relaxed">
                {/* Students meet this on their first sign-in too, and were
                    asked for the syllabuses they teach. */}
                Tick the NESA syllabuses you study or teach. You can add more at any time.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 w-full md:w-auto">
            <div className="relative group/search w-full md:w-auto md:min-w-[320px]">
              <Search className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted transition-colors group-focus-within/search:text-indigo-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-12 pr-12 py-4 bg-black/20 light:bg-[rgb(var(--color-bg-surface-inset))] border border-white/5 light:border-slate-200 rounded-2xl text-white light:text-slate-900 placeholder:text-dim focus:outline-none focus:border-indigo-500/50 focus:ring-4 focus:ring-indigo-500/10 transition-all shadow-inner font-medium"
                placeholder="Search syllabuses"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-4 top-1/2 -translate-y-1/2 p-1 rounded-lg hover:bg-white/10 light:hover:bg-slate-200 text-muted hover:text-white light:hover:text-slate-900 transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable Catalogue */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-12 pb-8 sm:pb-12 custom-scrollbar bg-black/10 light:bg-slate-50/50 relative">
          <div className="sticky top-0 z-20 py-4 sm:py-6 flex flex-wrap justify-between items-center gap-3 bg-[rgb(var(--color-bg-surface))]/60 light:bg-white/80 backdrop-blur-md -mx-5 sm:-mx-12 px-5 sm:px-12 border-b border-white/5 light:border-slate-200 mb-8">
            {/* A chip reading "Filter Content" sat here, styled exactly like
                a button and doing nothing — the search field above is the
                filter. The count is what this row is for. */}
            <div className="flex items-center gap-5 flex-wrap">
              <span className="text-xs font-bold text-muted">
                <span className="text-white light:text-slate-900">
                  {filteredGroupedDocs.allVisibleDocIds.length}
                </span>{' '}
                {filteredGroupedDocs.allVisibleDocIds.length === 1 ? 'syllabus' : 'syllabuses'}
                {selectedIds.size > 0 && (
                  <span className="text-indigo-400 light:text-indigo-700">
                    {' '}
                    · {selectedIds.size} ticked
                  </span>
                )}
              </span>
              {availabilitySummary && (
                <span className="t-label text-muted" data-testid="course-availability-summary">
                  {availabilitySummary}
                </span>
              )}
              {unresolvedTopicCount > 0 && (
                <div className="t-label flex items-center gap-2.5 px-4 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 light:text-amber-700">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {unresolvedTopicCount === 1
                    ? '1 topic names no course to add itself to'
                    : `${unresolvedTopicCount} topics name no course to add themselves to`}
                </div>
              )}
            </div>

            <button
              onClick={toggleSelectAll}
              disabled={isImporting}
              className="t-label text-indigo-400 light:text-indigo-700 hover:text-indigo-300 transition-colors py-2 px-4 rounded-xl hover:bg-indigo-500/5"
            >
              {filteredGroupedDocs.allVisibleDocIds.every((id) => selectedIds.has(id))
                ? 'Clear selection'
                : 'Select all'}
            </button>
          </div>

          {!hasResults ? (
            <div className="flex flex-col items-center justify-center py-32 animate-fade-in">
              <div className="w-24 h-24 rounded-tile bg-white/5 light:bg-slate-100 flex items-center justify-center mb-8 border border-white/5 light:border-slate-200">
                <Search className="w-10 h-10 text-muted" />
              </div>
              <p className="text-xl font-black text-muted tracking-tight">
                No syllabus matches “{searchQuery}”
              </p>
              <button
                onClick={() => setSearchQuery('')}
                className="mt-6 text-sm font-bold text-indigo-400 light:text-indigo-700 hover:underline"
              >
                Show all syllabuses
              </button>
            </div>
          ) : (
            <div className="space-y-10">
              {SUBJECT_AREAS.map((subject) => {
                const group = filteredGroupedDocs.groups[subject];
                // A faculty with nothing to tick is not a section. Five of the
                // eight rendered as a full heading — coloured icon tile, 20px
                // black title, "0 available" and an empty bordered list — to
                // say the app does not carry them yet. Measured on the shipped
                // manifest, those five took 41% of the scroll height of a
                // screen whose entire job is choosing between the other three.
                // Everything they had to say is one line, and it is now at the
                // bottom with the rest of it.
                if (!group || group.docs.length === 0) return null;

                const { docs } = group;
                const Icon = SUBJECT_AREA_ICON[subject];
                const docIds = docs.map((d) => d.id);
                const tickedHere = docIds.filter((id) => selectedIds.has(id)).length;
                const allTickedHere = tickedHere === docIds.length;

                return (
                  <section key={subject} className="animate-fade-in">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3 px-1">
                      <div
                        className={`p-2.5 rounded-xl border shadow-lg ${SUBJECT_AREA_TILE[subject]}`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="flex-1">
                        <h3 className="text-xl font-black text-white light:text-slate-900 tracking-tight">
                          {subject}
                        </h3>
                        <span className="text-xs font-medium text-muted">
                          {tickedHere} of {docs.length} ticked
                        </span>
                      </div>
                      {/* A teacher picks by faculty: the science head wants every
                          science, not five clicks to say so. */}
                      {docs.length > 1 && (
                        <button
                          type="button"
                          onClick={() => toggleFaculty(docIds)}
                          disabled={isImporting}
                          aria-label={`${allTickedHere ? 'Untick' : 'Tick'} every ${subject} syllabus`}
                          className="t-label py-1.5 px-3 rounded-lg text-indigo-400 light:text-indigo-700 hover:bg-indigo-500/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:opacity-40"
                        >
                          {allTickedHere ? 'Untick all' : 'Tick all'}
                        </button>
                      )}
                    </div>

                    {/*
                      A checklist, not a gallery.

                      These were cards in a three-up grid: 280px each to carry
                      one thing the reader is actually choosing between — the
                      syllabus name — alongside a file icon identical on every
                      card, a "Course JSON" pill naming a file format, and the
                      source filename. Eight syllabuses filled two and a half
                      screens, so picking the three you teach meant scrolling
                      past the ones you don't.

                      The content is a list of names to tick. So it is a list
                      of names to tick, and all eight fit above the fold.
                    */}
                    {/* Two columns from `lg`: with every shipped course offered, one
                        column ran to three screens of rows a third as wide as the
                        dialog. Each row still reads as one line of a list. */}
                    <ul className="grid gap-2 lg:grid-cols-2">
                      {docs.map((doc) => {
                        const isSelected = selectedIds.has(doc.id);
                        const orphanTopic =
                          doc.type === 'topic' && !doc.targetCourseName && !doc.targetCourseId;
                        return (
                          <li
                            key={doc.id}
                            className={`flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 rounded-xl border transition-colors ${
                              isSelected
                                ? 'border-indigo-500/40 bg-indigo-500/[0.07] light:border-indigo-300 light:bg-indigo-50/70'
                                : 'border-white/5 bg-white/[0.02] hover:bg-white/[0.04] light:border-slate-300 light:bg-white light:hover:bg-slate-50'
                            } ${isImporting ? 'opacity-40 pointer-events-none' : ''}`}
                          >
                            {/*
                              The checkbox is a checkbox. It used to be a
                              decorative circle inside a clickable `<div>`, with
                              no tab stop, no role and no key handler, so
                              choosing what to import — the only thing this
                              screen does — could not be done from a keyboard
                              at all. The label covers the name and the empty
                              space beside it, giving a large target without
                              swallowing the subject picker to its right.
                            */}
                            <input
                              type="checkbox"
                              id={`doc-${doc.id}`}
                              checked={isSelected}
                              onChange={() => toggleSelect(doc.id)}
                              disabled={isImporting}
                              className="w-4 h-4 shrink-0 accent-indigo-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[rgb(var(--color-bg-surface))]"
                            />
                            {/* Capped, so the picker to its right stays beside
                                the name it belongs to. Uncapped it was pushed
                                to the far edge of an 1150px row — the name at
                                x=140, the subject that names it at x=995, with
                                nothing in between and every select in the
                                section reading the same word. */}
                            <label
                              htmlFor={`doc-${doc.id}`}
                              className="flex-1 min-w-0 cursor-pointer select-none"
                              title={doc.source}
                            >
                              <span
                                className={`block text-sm font-bold leading-snug ${
                                  isSelected
                                    ? 'text-white light:text-slate-900'
                                    : 'text-slate-300 light:text-slate-800'
                                }`}
                              >
                                {doc.name}
                              </span>
                              {/* What a topic attaches to, as a sentence. It
                                  was a pill reading "Target HSC Biology" —
                                  a label and a value with no verb between
                                  them, sitting at the same weight as a pill
                                  naming the file format. */}
                              {doc.type === 'course' && (
                                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted mt-0.5">
                                  {questionsLabel(countQuestions(doc.data as Course))}
                                  <CourseStatusChip
                                    availability={unlockGate.availabilityOf(doc.data as Course)}
                                    priceText={priceText}
                                  />
                                </span>
                              )}
                              {doc.type === 'topic' && !orphanTopic && (
                                <span className="block text-xs text-muted mt-0.5">
                                  adds to {doc.targetCourseName || doc.targetCourseId}
                                </span>
                              )}
                              {orphanTopic && (
                                <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400 light:text-amber-700 mt-0.5">
                                  <AlertCircle className="w-3 h-3 shrink-0" />
                                  No course named — this one has nowhere to go
                                </span>
                              )}
                            </label>

                            {/* `appearance-none` and a drawn chevron, like
                                every other select in the app — left native, it
                                rendered an OS control in the middle of the
                                app's own surfaces. Beside the name on a phone
                                too: on a line of its own it doubled the height
                                of every row, and with every shipped course on
                                offer that was three screens of drop-downs. A
                                long name wraps to two lines instead. */}
                            <div className="relative shrink-0">
                              <select
                                value={doc.subject || 'Other'}
                                onChange={(e) => handleSubjectChange(doc.id, e.target.value)}
                                disabled={isImporting}
                                aria-label={`Subject area for ${doc.name}`}
                                className="t-label w-[8.5rem] sm:w-[9.5rem] appearance-none bg-black/20 light:bg-slate-100 border border-white/5 light:border-slate-300 text-slate-400 light:text-muted rounded-lg py-2 pl-3 pr-9 cursor-pointer hover:border-indigo-500/30 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                              >
                                {SUBJECT_AREAS.map((area) => (
                                  <option key={area} value={area}>
                                    {area}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted pointer-events-none" />
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}

              {/* Everything the app does not carry yet, once, at the end.
                  These were full dashed cards the same size as a real choice,
                  then a line under each faculty — which still meant a faculty
                  with nothing in it wore a heading. A teacher does want to
                  know whether Drama is coming, so no name is dropped; it is
                  simply not laid out like something you can tick. */}
              {notCarried.length > 0 && (
                <section className="pt-8 border-t border-white/5 light:border-slate-200">
                  <h3 className="t-label flex items-center gap-2 text-muted">
                    <Lock className="w-3 h-3" />
                    Not carried yet
                  </h3>
                  <dl className="mt-3 space-y-1.5">
                    {notCarried.map(({ subject, placeholders }) => (
                      <div key={subject} className="flex flex-wrap gap-x-2 text-xs leading-relaxed">
                        {/* A fixed column so seven faculty names scan down
                            the left edge rather than ragging against their
                            own lengths. Drops back to flow on a phone, where
                            the names wrap anyway. */}
                        <dt className="font-bold text-slate-400 light:text-muted sm:w-32 sm:shrink-0">
                          {subject}
                        </dt>
                        <dd className="text-muted">{placeholders.join(', ')}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
            </div>
          )}
        </div>

        {/* Studio Footer Controls */}
        <div className="px-5 sm:px-12 py-5 sm:py-10 bg-[rgb(var(--color-bg-surface))]/95 light:bg-white/95 border-t border-white/5 light:border-slate-200 flex flex-col sm:flex-row justify-between items-center backdrop-blur-3xl z-30 gap-3 sm:gap-8">
          <div className="flex items-center gap-4">
            <button
              onClick={onClose}
              disabled={isImporting}
              className="t-label px-6 sm:px-10 py-3 sm:py-4 rounded-panel text-muted hover:text-white light:hover:text-slate-900 transition-all disabled:opacity-30"
            >
              Skip for now
            </button>
          </div>

          {error && (
            <div className="flex items-center gap-3 px-6 py-3 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-400 light:text-red-700 animate-shake">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span className="text-xs font-bold">{error}</span>
            </div>
          )}

          <button
            onClick={handleImportClick}
            disabled={selectedIds.size === 0 || isImporting}
            className={`
 w-full sm:w-auto sm:min-w-[280px] px-6 py-4 rounded-panel font-bold text-sm text-white shadow-lg transition-all flex items-center justify-center gap-4
                    ${
                      selectedIds.size > 0 && !isImporting
                        ? 'bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98]'
                        : 'bg-white/5 light:bg-slate-100 text-muted cursor-not-allowed border border-white/5 light:border-slate-200'
                    }
                `}
          >
            {isImporting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                Adding…
              </>
            ) : (
              <>
                <Download className="w-5 h-5" />
                {selectedIds.size === 1 ? 'Add 1 syllabus' : `Add ${selectedIds.size} syllabuses`}
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ManifestImportModal;
