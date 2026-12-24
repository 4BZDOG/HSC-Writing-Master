---
name: project
description: >
  Orientation skill for the HSC AI Evaluator. Read this first when starting
  any task in this repository — covers what the app is, the tech stack,
  where things live, and the commands and conventions that apply to all work.
category: project
---

# HSC AI Evaluator — Project Skill

An AI-powered assessment tool for NSW HSC teachers and students. It turns NESA
syllabus content into exam-style questions with marking rubrics, then marks
student responses like a senior HSC marker using Google Gemini (with an
optional Claude engine via the admin AI Engine selector).

## Stack

- **Frontend**: React 19 + TypeScript + Vite, Tailwind CSS, `use-immer` for state
- **AI**: `@google/genai` via a server-side proxy (`api/gemini.ts`) — API keys are never bundled client-side
- **Storage**: Offline-first IndexedDB (`idb`); optional Supabase for multi-user auth and shared backend. Drafts merge across tabs and survive a close: `projectDocs/dataSpecifications.md`, "Draft durability"
- **Validation**: Zod schemas; **Testing**: Vitest (unit) + Playwright (e2e)

## Where things live

| Path                          | Purpose                                                                                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `App.tsx`                     | Top-level state (useImmer) and composition root                                                     |
| `components/`                 | UI — mostly modals, mounted via `AppModals.tsx`                                                     |
| `hooks/`                      | Custom hooks (`useModalManager`, `useGemini`, `useToast`…)                                          |
| `services/`                   | AI layer (`geminiService`, `aiCore` circuit breaker, `aiCache`), auth, Supabase                     |
| `api/`                        | Vercel serverless proxy for AI calls + auth gate                                                    |
| `utils/`                      | Pure helpers — IDs, storage/migrations, Zod schemas, IDB transactions                               |
| `types.ts`                    | Shared domain types (Course → Topic → SubTopic → DotPoint → Prompt)                                 |
| `public/courseData/`, `data/` | Syllabus JSON content and manifest (public/ so builds ship it)                                      |
| `projectDocs/`                | Design spec, pedagogy rules (GoldStandard), system prompts                                          |
| `docs/seed-data-playbook.md`  | Read before revising `public/courseData/`: past-paper pipeline, conventions, pitfalls, what is left |
| `supabase/`                   | Schema, seed, and backend tests                                                                     |

## Commands

```bash
npm run dev          # start Vite dev server
npm run test:all     # lint + unit tests + type-check + build checks (run before pushing)
npm run type-check   # fastest feedback loop
npm run test:e2e     # Playwright e2e
npm run check:build  # production build + the two chunk guards CI runs after it; removes dist/
```

`check:build` exists because CI's build job runs two checks that `test:all`
used to skip: `check:bundle` (no top-level read crosses a chunk cycle) and
`check:eager-chunks` (no admin, PDF or provider chunk joined the first load).
A shared module placed under `components/admin/` and imported by an eager
component pulls the whole admin chunk into every student's first load, and it
only shows in a production build. It is now part of `test:all` too; it takes
about 20 seconds.

### How CI runs the E2E suite

CI runs one job per Playwright project, side by side, not one long job. The legs
come from `scripts/e2eMatrix.mjs` (`node scripts/e2eMatrix.mjs pull_request`
prints a PR's, `push` prints main's); a pull request runs Chromium, Mobile
Safari, the Supabase project and the test site, and a push to main adds Firefox,
desktop WebKit and Mobile Chrome. The slow engines are split into shards. A gate
job keeps the check name **E2E Tests**, so anything waiting on that name still
finds it. A spec that behaves differently on Firefox or Mobile Chrome therefore
passes its pull request and fails on main: before merging one, run every browser
on the branch from the Actions tab (Build & Test, Run workflow).

CI tests a production build (`PW_TARGET=build`), not the dev server, because the
dev server sends some 360 modules per page load. Locally the dev server is the
default; add `PW_TARGET=build` to reproduce a failure that only CI shows.

To run one leg locally: `npx playwright test --project=chromium` (add
`--shard=1/2` for half of it). Only Chromium is installed in the development
container, so WebKit and Firefox answers come from CI: a test that passes here
can still fail on Mobile Safari, and a click that resolves in ~100 ms in
Chromium can take much longer on a loaded WebKit runner, so do not put a short
timeout on a helper action that WebKit runs (it broke eight tests once).

In the development container Playwright 1.58 looks for `chromium-1208` but
`chromium-1243` is installed, so pass it explicitly:
`PW_SERVERS=default PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome npx playwright test --project=chromium <spec>`.
CI's E2E legs are pinned to `ubuntu-24.04` (Playwright 1.58's WebKit cannot load
on 26.04); move the pin when Playwright is upgraded. Inside a git worktree, run
ESLint as `npx eslint --no-ignore --resolve-plugins-relative-to . <files>`.

The latest handoff (what changed recently, open decisions, working notes) is
`projectDocs/handoff-2026-11-14.md`. The round before it is `projectDocs/handoff-2026-11-03.md`.

Copy `.env.example` to `.env.local` for local setup. Husky + lint-staged run on
commit — fix failures rather than using `--no-verify`.

## House rules

- **British/Australian English everywhere** — UI text, AI prompts, docs
  ("Analyse", "Colour", "Summarise").
- The `Prompt` entity is the atomic unit; band/verb logic (`getBandForMark`,
  the Verb Gate) must never be bypassed or recalculated inline.
- `apiGuard` is a singleton (`services/aiCore.ts`), not a wrapper function — there
  is no `apiGuard(fn)` call form. `generateContentWithRetry` already checks
  `apiGuard.isBlocked()` and records every attempt itself, so a new AI call just
  goes through it directly. `safeJsonParse` only strips markdown fences and
  parses — it does not validate shape; use a Zod schema in `services/aiSchemas.ts`
  for that. See `.claude/skills/hsc-feature.md` §3 for the real pattern.
- New data fields: update `types.ts`, the Zod schemas in
  `utils/dataManagerUtils.ts`, and bump `DATA_VERSION` with a migration.
- Mock `services/geminiService.ts` in all tests — never hit the real API.
- **Styling.** Existing code uses arbitrary-value CSS-variable classes —
  `bg-[rgb(var(--color-bg-surface))] light:bg-white` — and that form stays valid
  (don't migrate it). Semantic tokens now also compile and are theme-aware via the
  CSS vars, so **no `light:` needed for these**: `bg-surface` /
  `bg-surface-inset` / `bg-surface-elevated` / `bg-surface-light` / `bg-base`,
  `text-primary|secondary|muted|dim`, `border-primary|secondary|accent`
  (e.g. `bg-surface-inset` == `bg-[rgb(var(--color-bg-surface-inset))]`). The
  `light:` variant (not `prefers-color-scheme`) still drives the arbitrary form.
  For band/tier colour call `getBandConfig()` from `utils/renderUtils.ts` — never
  hand-write colour literals. See `.claude/skills/hsc-feature.md` §6.

- **Visual design.** When building a new surface or reshaping an existing one,
  read `.claude/skills/frontend-design/SKILL.md` (Anthropic's `frontend-design`
  skill) alongside `projectDocs/DesignSpec.md`. The spec is the authority on what
  this app looks like; the skill is the check against templated defaults. The
  app's standing review against it is `projectDocs/Plan-FrontendDesignReview.md`
  — read the findings there before re-deriving them.

For detailed feature-development patterns (modals, AI functions, UI design
system, testing requirements), see `.claude/skills/hsc-feature.md`.
