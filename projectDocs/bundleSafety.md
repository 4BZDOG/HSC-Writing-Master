# Bundle safety: the blank-page bug

## What happened

A deployed build rendered nothing at all. The only clue:

```
Uncaught ReferenceError: Cannot access 'Cs' before initialization
    at legalContent.ts
```

`Cs` was the minified `FREE_TIER_EVAL_LIMIT`. `data/legalContent.ts` interpolated
it into the Terms of Use **at module scope**:

```ts
// data/legalContent.ts — the broken version
import { FREE_TIER_EVAL_LIMIT } from '../services/entitlements';

const TERMS_OF_USE = {
  sections: [{ body: [`Free accounts get ${FREE_TIER_EVAL_LIMIT} marked evaluations per day…`] }],
};
```

`components/EvaluationDisplay.tsx` imports the marking disclaimer from that same
file, so Rollup pulled `legalContent` into the **`workspace`** chunk while
`entitlements` stayed in the **entry** chunk. Those two chunks import each other,
so `workspace` executed first and read a `const` the entry chunk had not
initialised. A temporal-dead-zone error thrown during module init means React
never mounts: white screen, whole app.

## Why nothing caught it

| Check             | Why it passed                                                  |
| ----------------- | -------------------------------------------------------------- |
| `npm run dev`     | Vite serves modules unbundled — the chunk cycle does not exist |
| `npm run build`   | It is a _runtime_ ordering fault, not a compile error          |
| Unit tests        | Vitest resolves modules individually, like dev                 |
| Playwright e2e    | Runs against the **dev server**                                |
| Type check / lint | Nothing type-incorrect about it                                |

Every gate was green while the deployed site was blank. That is the whole reason
this document and the two checks below exist.

## The rule

**Never read an imported value at module scope.** Anything that dereferences an
import — a template literal, an object or array literal, a top-level call —
must live inside a function, so it runs after every module has initialised.

```ts
// WRONG — evaluated the instant this module loads
const LABEL = `${FREE_TIER_EVAL_LIMIT} per day`;
const PRICES = { plus: `${PLAN_PRICING.yearly}/year` };

// RIGHT — evaluated when something asks
const label = () => `${FREE_TIER_EVAL_LIMIT} per day`;
const prices = () => ({ plus: `${PLAN_PRICING.yearly}/year` });
```

Two supporting habits:

- **Keep shared constants in import-free leaf modules.** `data/agreementVersion.ts`
  and `services/planLimits.ts` import nothing, so they cannot drag a cycle in
  behind them. `services/entitlements.ts` re-exports the limits, so call sites
  are unaffected.
- **Type-only imports are free.** `import type { X }` is erased, so it can never
  participate in this.

## The two checks

Both run in CI. Neither existed when the bug shipped.

### `npm run check:bundle` — the gate

`scripts/checkChunkInitOrder.mjs` parses the **real build output**, builds the
chunk import graph, finds cycles, and fails if any chunk reads an imported
binding at its top level from a chunk that imports it back.

Because it inspects the actual artefact, it cannot be fooled by how the bundler
happened to split things — which is the only thing that decides whether the bug
fires. It runs after `npm run build` in both `build.yml` and
`deploy-pages.yml`.

Verified against the broken commit: it reported all three constants
(`Cs`, `Ss`, `Ms`) and exited non-zero. On the fixed tree it reports
`✓ 16 chunks checked`.

### `npm run check:eager-reads` — the early warning

`scripts/findModuleInitReads.mjs` scans the TypeScript sources for module-scope
reads of imported values. It flags _latent_ hazards — code that is fine only
because of where the bundler currently puts it. It found
`components/PlanComparison.tsx` building a price-line object at module scope,
one component import away from the identical crash.

Structurally-safe cases live in a `KNOWN_SAFE` list in the script, each with a
reason. Two are accepted today:

- `data/seedData.ts` — only reached through a dynamic `import()`, so it executes
  long after every eager chunk.
- `index.tsx` — the entry itself; nothing imports it, so it cannot sit on a cycle.

If you add an eager read, either move it inside a function or add it to
`KNOWN_SAFE` with the reason it cannot sit on a cycle. Do not add it just to
silence the check.

## If you see it again

1. `DEPLOY_BASE_PATH=/<repo>/ npm run build && npm run check:bundle` — this
   reproduces it locally in seconds. **Do not** try to reproduce in dev; it
   cannot happen there.
2. The reported binding name is minified. Find it with
   `grep -o "<name>" dist/assets/<chunk>.js` and read the surrounding context —
   the string it is interpolated into usually identifies it immediately.
3. Fix by deferring the read, not by rearranging `manualChunks`. Chunking is a
   performance decision; correctness should not depend on it.

## Chunking: what the split is for, and what is load-bearing

Chunking is a performance decision (the sentence above still holds — never fix a
correctness bug by rearranging it). The current split is deliberate, and two of
its rules exist to keep bytes out of the _eager_ graph rather than to tidy the
build output. Measured at the time of writing: **524.5 kB → 442.0 kB gzipped**
on first load. After the lazy-dialog and shared-chunk round (Dec 2026): **516 kB →
408 kB gzipped, 1682 kB → 1327 kB raw**, with the same eight preloaded chunks.

- **`core` — every `services/`, `utils/` and `hooks/` module the entry reaches
  through static imports, and every plain `.ts` module it reaches.** The rest of
  those folders go to one lazy `shared` chunk, so a dialog that imports a helper
  also used by the admin tools no longer pulls the admin tools in. Which modules
  the entry reaches is read from the import statements in `vite.config.ts`
  (`staticAppModules`), not from Rollup: `manualChunks` runs before the module
  graph is complete. Without the pin for the eager set, Rollup
  Rollup folds a shared module into whichever feature chunk imports it, and one
  eager importer then drags that whole chunk into the preload graph. That is
  exactly how `agreementService`, `errorHandler` and `quotaService` ended up
  inside `admin`, which kept 38 kB gzipped of admin-only UI in every student's
  first load even after all six admin modals went lazy.
- **`aiDirect` and `api/_lib/` are excluded from `core`.** They are reached only
  through the dynamic `import()` in `aiCore` (the direct-provider fallback) and
  they statically pull in the provider SDK. Folded into `core` they would drag
  272 kB of `@google/genai` back into first load.
- **`supabase` and `zod` have their own chunks** so a change to a question
  component cannot invalidate a cached copy of the client library.
- **`pdf-engine` holds jsPDF and the app's `pdf/` layout code.** Only
  `pdf/reportModel.ts` stays eager, because the settings code reads its option
  lists. Both exporters load their module on the first export, not on open.
- **Dialogs that open on demand use `lazyDialog`** (`components/lazyDialog.tsx`).
  It loads the dialog the first time `isOpen` turns true and then keeps it
  mounted, so its state survives a close. Use it for any `isOpen` dialog that is
  not on the first screen. A dialog loads on its first open, so tests that check
  it must wait for it (`findByRole`).
- A lazy module must not be pinned into a feature chunk that is eager
  (`workspace`, `prompts`). Those rules now apply only to eager modules. A
  lazy-only chunk such as `modals` or `admin` may be preloaded only by mistake,
  and `checkEagerChunks` is what catches it.

Two related rules live outside this file but belong to the same budget:

- The browser must never import `@google/genai`. It needs exactly two things
  from it — the `Type` schema enum and a response type — and both are declared
  in `services/aiResponseTypes.ts`. The real SDK is server-side only
  (`api/_lib/generate.ts`). A value import of the SDK anywhere in client code
  puts the whole 272 kB back.
- Admin and reviewer surfaces are `React.lazy`. Their render conditions are
  already role-gated, so lazy loading costs an admin one round trip on first
  open and saves every student the entire chunk.

`npm run check:build` prints the eager total (`checkEagerChunks.mjs`): the sum of
everything `dist/index.html` references, which is the code a student waits for
before the app paints. It does not fail on size, only on a lazy chunk rejoining
the first load.
