# HSC AI Evaluator - Data Specifications (v2.2.1)

## 1. Data Philosophy

The system relies on an **Offline-First**, **Validated-Always** approach. All user curriculum data is stored in the browser's IndexedDB.

## 2. Technical Hierarchy

A 5-level recursive structure enforced by Zod schemas:
`Course (Root) -> Topic -> SubTopic -> DotPoint -> Prompt (Leaf)`

### Migration & Versioning

- **DATA_VERSION**: Currently `2.49.0` (`utils/storageUtils.ts`).
- **Automated Migrations**: On app load, `runMigrations()` checks the stored version and applies necessary patches (e.g., recalculating Band scores, repairing verbs, or formatting rubrics).

## 3. The Discovery System (Manifest)

The app utilises a `/courseData/manifest.json` file to discover "Standard Library" courses.

- Allows the UI to suggest "Wollemi" or "Enterprise Computing" modules to new users.
- Synchronises local IDB with static JSON assets on demand.

## 4. Field-Level Requirements

### Prompt (The Practice Question)

- **Verb**: Must be upper-case normalized (e.g., "EVALUATE"). Must exist in the `CommandTermInfo` map.
- **Marks**: Integer (1-20).
- **Scenario**: Recommended for Tier 3+. Must be > 15 characters to be considered "Complete" by the Audit Studio.
- **Scenario Image**: Optional `scenarioImage: ScenarioImageRef` (`id`, `alt?`, `updatedAt`, `storagePath?`) — a lightweight reference only. The image bytes themselves live in the `scenario_images_store` IDB object store (see `utils/scenarioImageStorage.ts`), keyed by the owning Prompt's id, never inline on the Prompt/Course JSON blob. `components/ScenarioCarousel.tsx` toggles between the scenario text and this image when both are present.
- **Marking Criteria**: Stored as raw text but parsed via RegEx into a visual hierarchy. Supports "[Mark] marks: [Descriptor]" formatting.

### Sample Answer

- **Source**: `AI` (Generated), `USER` (Saved), or `HSC_EXEMPLAR` (Pre-seeded).
- **Band**: Strictly calculated by `getBandForMark(mark, total, tier)`. The Band is CAPPED by the cognitive tier (e.g., an "Identify" question can never yield a Band 6 result).

## 5. Storage Architecture

- **main_store**: Active courses and curriculum.
- **backups_store**: Automated hourly snapshots (Last 7 kept).
- **library_store**: Saved "Templates" for quick loading.
- **users_store**: User profiles, XP, and preferences.
- **scenario_images_store**: Scenario/diagram image bytes (data URL), keyed by Prompt id — kept out of the `courses_data` blob deliberately (see `Prompt.scenarioImage` above).
- **cache**: AICache (TTL 30 days) for heavy reasoning tasks.

### Draft durability

A draft goes from the keyboard to IndexedDB in three steps, and each step has its own guard.

1. **In memory, at once.** Typing sets the prompt's `userDraft` in the library state. The writing card flushes it one second after typing stops, and again on the way out (`pagehide`, the tab becoming hidden, unmount).
2. **To IndexedDB, in one transaction.** `saveCoursesMerged` (`utils/storageUtils.ts`) writes `courses_data` and `courses_rev` together. `courses_rev` is a counter that every write of the library bumps. When the stored revision is the one this tab last saw, nothing else has written, and the library is written without being read back. Otherwise the stored library is read in the same transaction and merged (`utils/draftMerge.ts`): another tab's draft replaces this tab's only where this tab has not changed that draft since its last read or write (its draft base). `draftElapsedSeconds` takes the larger total, so time is never handed back.

   **What is written** is only the courses that changed (`utils/courseChanges.ts`). The library is one value of up to 38 MB, and copying it froze a slow laptop for 0.6 s on every pause in typing. So `courses_data` is the library as last written in full, and `courses_changed` holds the courses changed since, stamped with the revision it was written at. It counts only while that is still the library's revision. The full record is written instead when a course is added, removed or moved, when more than four courses or half the library have changed, and when another tab has written. Leaving the tab folds the two together (`foldCourseChanges`), so an older version of the app, which reads only `courses_data`, finds the latest text.

3. **Brought up to date when the tab is seen again.** On window focus, or when the tab becomes visible, `pullForeignDrafts` (`hooks/useSyllabusData.ts`) takes the drafts another tab has written, unless a save is in flight.

**The closing-tab stash.** An IndexedDB write started on the way out is aborted when the page goes, so the words are also written synchronously to localStorage under `hsc.pendingDraft` as `{ promptId, text, elapsed, prev, at }`. `prev` is the draft this tab last knew was stored. On the next load the stash is applied only if the stored draft still equals `prev` and the text differs (`decidePendingDraft`, `utils/pendingDraft.ts`); otherwise it is discarded. It is cleared once a save holds its text. Text over 200,000 characters is not stashed.

| Key                      | Where                                         | Holds                                                                      |
| ------------------------ | --------------------------------------------- | -------------------------------------------------------------------------- |
| `courses_data`           | IndexedDB `hsc-ai-evaluator-db`, `main_store` | The library, as last written in full                                       |
| `courses_changed`        | same                                          | The courses changed since `courses_data` was written, `{ rev, changed }`   |
| `courses_rev`            | same                                          | The library's revision, bumped by every write                              |
| `hsc.pendingDraft`       | localStorage                                  | The closing-tab stash                                                      |
| `hsc.focus.promptHeight` | localStorage                                  | The question card's height in Focus Mode, clamped on read                  |
| `hsc.writingMode`        | sessionStorage                                | `exam` only: a reload mid-sitting stays in Exam; a new tab starts in Coach |
| `hsc.guestDraft`         | sessionStorage                                | A guest's open response, on its way across a sign-in (below)               |

Rules for changing it:

- A personal per-prompt field (the student's words or time, not an edit to the course) must be listed in `PERSONAL_PROMPT_FIELDS` (`utils/shippedCourseStamp.ts`). Otherwise a shipped-course refresh overwrites it. If two tabs must share it, it also belongs in `DraftFields` and the merge in `utils/draftMerge.ts`.
- These changes needed no `DATA_VERSION` bump, because the shape of the library did not change. A library saved before `courses_rev` existed reads its revision as unknown, so its first save takes the merge path.
- Read the library through `utils/storageUtils.ts`, never from `courses_data` alone: the latest draft may be in `courses_changed`.
- Change the library only through its immer state. A course edited in place keeps its reference, and the save cannot see that it changed.

Known limits:

- Only the two personal fields merge. Everything else (course structure, marking guides, course names) is last save wins across tabs.
- Two tabs typing in the same question is last save wins too: a draft this tab has typed in since its last read or write is kept as it is.
- Storage that refuses writes makes the stash a no-op, and the footer says "Not saved".

### Account drafts (#619)

A signed-in student's unsubmitted response is also copied to the account, so a second device can pick it up. The browser copy is still the one the editor reads and writes. The account is synced from it. Schema §37 holds `response_drafts` (one current draft per student and question, with a revision) and `response_draft_copies` (versions set aside).

- `utils/draftSync.ts` decides each question from three things: this library's text, this device's **base** (the account revision it last saw, and the text at that revision), and the account's current text. The base is kept in IndexedDB under `draft_sync_base:<account id>`, so each account has its own and a shared computer never reads another student's base.
- `hooks/useDraftSync.ts` runs a cycle 3 seconds after a library change, on focus or visibility, on `online`, and every 60 seconds. Cycles never overlap.
- A save names the base revision (`save_response_draft`). A device that is behind gets the account's copy back, and nothing is overwritten.
- When both devices typed in the response and the texts differ, `DraftSyncPanel` offers two choices above the writing surface. The version not chosen is kept as a copy, so both survive. Copies can be used (the current words are kept first) or deleted.
- Time never goes backwards on any path, as in the local merge.
- Guests and local-only libraries never sync. A draft for a question the shared library does not hold is refused by the account, and the device does not retry it until reload.
- The personal export includes both tables. Deleting the account cascades from `profiles`.

Verified by unit tests (`tests/unit/draftSync.test.ts`, `useDraftSync.test.tsx`, `DraftSyncPanel.test.tsx`) and the RLS suite (`supabase/tests/response_draft_tests.sql`). Not yet run against a live Supabase project: the two-device run, offline recovery on a real connection, and sign-out on a shared computer.

### A guest's response at sign-in

A guest's library is cached under the `guest` scope and an account's under its own, so signing in does not bring a guest's work with it. "Sign in for AI marking" carries one response across: the one open when it is pressed (`utils/guestDraft.ts`).

- It is **offered, never added**. School computers are shared, so the person who signs in may not be the person who wrote it. `GuestDraftNotice` shows a line on that question's writing card, and the words reach the account only when the student reads them and presses "Use these words". If the account's response already has words, they go below them.
- It is kept in sessionStorage, so it belongs to one tab and survives the redirect to Google or Microsoft. The first account to sign in claims it, and no other account is shown it. It is removed when it is used or left out, on sign-out, when a guest session starts, and if nobody signs in within 30 minutes.
- The guest's own copy is not touched. Leaving the words out loses nothing: they are still there for the next guest in that browser, as all guest work is.
- Only the open response is carried. A confirmation email opened in another tab does not have it, but signing in from the first tab does.

Verified by `tests/unit/guestDraft.test.ts`, `guestDraftNotice.test.tsx` and `tests/e2e/account-draft-sync.spec.ts`.

## 6. Export Schema

Portability is maintained via a standard JSON array of `Course` objects. The importer handles duplicate IDs via a interactive resolution UI.
