# Course unlocks: a one-off fee per course, on top of a plan

Status: built, **off by default** on any deployment with Supabase. Nothing changes for anyone there until
`COURSE_UNLOCKS_ENABLED=true` (server) and `VITE_COURSE_UNLOCKS_ENABLED=true` (client) are set. The GitHub Pages
test site runs it on, with test checkouts only (see "Test site").

## The model

A plan (Free, Plus, School) still governs **how much** a student can do: evaluations a day, AI quota, premium
features. A course unlock governs **which courses** they can be marked in. The two stack: a Plus subscriber can still
need to unlock Chemistry, unless their plan is one that includes every course.

A student can always browse a locked course (the syllabus, dot points and questions are visible). What a locked course
withholds is **marking**: an evaluation request for it is refused with `402 { code: 'course_locked' }`.

A course is **open** to a caller when any of these holds, checked in this order:

1. Unlocks are switched off (the default).
2. The caller is staff (teacher or admin).
3. The caller's plan is in the included-plans list (default: `school`).
4. The course does not require an unlock (the free-courses list, or `unlock_required = false` in the catalogue).
5. The caller holds an active unlock for it: not revoked, and not past `expires_at` when one is set.

Otherwise it is **locked**.

## Tuning knobs

| Knob | Where | Default | Effect |
| --- | --- | --- | --- |
| `COURSE_UNLOCKS_ENABLED` / `VITE_COURSE_UNLOCKS_ENABLED` | env | `false` | Master switch, on the server and the client. |
| `COURSE_UNLOCK_INCLUDED_PLANS` / `VITE_…` | env, comma list | `school` | Plans that include every course. Set it to `plus,school` to make Plus all-inclusive, or leave it empty so everyone pays. |
| `COURSE_UNLOCK_FREE_COURSES` / `VITE_…` | env, comma list of course ids | empty | Courses that never need an unlock, for example `course-hsc-english-standard`. |
| `course_catalogue.unlock_required` | database, admin | `true` | Per-course override, which needs no redeploy. A course with no catalogue row requires an unlock. |
| `STRIPE_COURSE_UNLOCK_PRICE_ID` | env | none | The default one-off Stripe price. If it is not set, checkout answers 503. |
| `course_catalogue.stripe_price_id` | database, admin | null | A per-course price that replaces the default. |
| `COURSE_UNLOCK_DURATION_DAYS` | env | empty | How long an unlock lasts. Empty means it never expires; `365` means a year. |
| `grant_course_unlock` / `revoke_course_unlock` | admin RPCs | n/a | Hand out or take back an unlock without payment, for example a scholarship or a mistaken purchase. |

The server copy of each knob is the one that enforces. The `VITE_` copies only shape the UI, as with
`api/_lib/planPolicy.ts` and `services/planPolicy.ts`.

## Database (schema §34)

- **`course_catalogue`**
  - **Columns:** `course_id text primary key`, `unlock_required boolean not null default true`,
    `stripe_price_id text`, `active boolean not null default true`, `updated_at timestamptz`.
  - **Access:** RLS on. Any signed-in user can read it; only admins can write.
- **`course_unlocks`**
  - **Columns:**
    - `id uuid primary key`
    - `user_id uuid not null references profiles(id) on delete cascade`
    - `course_id text not null`
    - `source text not null check (source in ('purchase','grant'))`
    - `stripe_checkout_session_id text unique`
    - `stripe_payment_intent_id text`
    - `granted_at timestamptz not null default now()`
    - `expires_at timestamptz`
    - `revoked_at timestamptz`
  - **Index:** `(user_id, course_id)`.
  - **Access:** RLS on. Users read their own rows and admins read all. Nobody writes from the client: rows come only
    from the service role (the webhook) or the admin RPCs.
- **`my_course_unlocks()`:** returns `setof text`, the caller's active course ids (security definer, scoped to
  `auth.uid()`).
- **`grant_course_unlock(p_user uuid, p_course text, p_expires_at timestamptz default null)`** and
  **`revoke_course_unlock(p_user uuid, p_course text)`:** admin-only.

## Server

- **`api/_lib/courseAccess.ts`:** the policy above, as pure functions that read the env lazily, plus
  `resolveCourseAccess(token, courseId)` → `{ open: boolean, reason }`. The lookup fails open, like
  `resolveCallerPlan`: a broken lookup never takes marking down.
- **`POST /api/course-unlock-checkout`** takes `{ courseId, returnUrl? }`.
  - **Who can buy:** auth is required. If unlocks are off, it answers 404 with code `course_unlocks_disabled`.
  - **Refusals (409):** `course_included` when the course is already open by plan, staff role or a free course;
    `course_already_unlocked` when the caller already holds an active unlock.
  - **The session:** a Stripe Checkout Session with mode `payment`, `client_reference_id` set to the user, and
    `metadata { kind: 'course_unlock', course_id, supabase_user_id }`. The price comes from the catalogue, or the
    env default.
  - **Return URLs:** go through `resolveReturnBase`: success to `#/course-unlocked?course=<id>`, cancel back to the
    app.
  - **Without Stripe:** it returns a mock URL, as `create-checkout` does.
- **`stripe-webhook`**
  - **`checkout.session.completed`:** when `metadata.kind === 'course_unlock'` and `payment_status === 'paid'`, it
    inserts into `course_unlocks`. This is idempotent on the session id, and sets `expires_at` from
    `COURSE_UNLOCK_DURATION_DAYS`.
  - **`checkout.session.async_payment_succeeded`:** a course-unlock session paid by a delayed method is recorded
    here, through the same idempotent insert. The checkout is card-only, so this is a guard for later; subscription
    sessions ignore the event. Subscribe to it in Stripe only if a delayed method is ever added.
  - **`charge.refunded`:** a full refund of a course-unlock payment sets `revoked_at`. The row is found by its
    payment intent.
  - **Before this change:** every completed checkout was treated as a subscription link. A `course_unlock` session
    must not be treated that way.
- **`api/gemini.ts`:** when unlocks are on and the request carries `__courseId` on an evaluation, a locked course
  answers `402 { code: 'course_locked', courseId, upgradeRequired: true }` before any quota is spent.
  `api/_lib/providers.ts` strips `__courseId`, as it already strips `__feature`.
- **`api/prices.ts`:** adds a `courseUnlock` entry, the default price's amount and currency, when the env price is
  set.

## Client

- **`services/courseAccess.ts`:** mirrors the policy from the `VITE_` env.
  - **Queries:** `courseUnlocksEnabled()`, `isCourseIncluded(courseId, user)`,
    `isCourseLocked(courseId, user, owned: Set<string>)`.
  - **Loading:** `loadOwnedCourseUnlocks()`, which calls the RPC and caches the result. Without Supabase it returns
    an empty set. `loadCourseCatalogue()` reads the courses the catalogue marks `unlock_required = false`, for
    everyone, guests included, so a course the server treats as free is never shown with a lock. That rule sits
    after the free courses list, as on the server (reason `catalogue-free`).
  - **Buying:** `startCourseUnlockCheckout(courseId, user)`.
- **Marking requests** send `__courseId` alongside `__feature`.
- **Course picker:** a locked course shows a small lock and the price ("Unlock · $X") next to its name. It stays
  selectable, so the course can still be browsed.
- **Evaluate on a locked course:** opens `CourseUnlockModal`. It names the course, says what unlocking gives
  ("Marking and feedback for every question in <Course>"), shows the one-off price, and has an **Unlock** button
  that starts checkout. The same modal opens on a server `402 course_locked`. It also says that reading, writing
  and saving stay free. A guest is told an unlock belongs to an account, with a **Sign in or create an account**
  button that goes to the sign-in screen.
- **Workspace notice:** in a locked course, `CourseLockNotice` sits above the answer box. It says marking needs a
  one-off unlock, that writing and saving still work, and has an **Unlock** button that opens the same modal. A
  student learns about the lock before writing, not at Evaluate.
- **After checkout:** the `#/course-unlocked` return refreshes the owned set and shows a toast. The server's mock
  return when Stripe is not set up, `#/course-unlock-test`, says it was a test checkout and that nothing was charged.
  It used to be read as a real payment, and ended in a "Payment received" toast for an unlock that never came.
- **Admin panel:** Tools → Billing → Course unlocks (`components/CourseUnlocksPanel.tsx`). For each course, why it
  is open or locked; the newest 200 unlocks with Revoke; a Grant form (username, course, length) using
  `grant_course_unlock`; and the catalogue's "Needs an unlock" switch, which writes `course_catalogue` with no
  redeploy. The env knobs are shown, not changed. Revoke asks once more before it takes the unlock back. On a phone
  each unlock shows as a card in place of the seven-column table. The tabs follow the ARIA tabs pattern, so the
  arrow keys, Home and End move between them.

## Test site

The GitHub Pages build has no server and no Supabase, so it sets `VITE_COURSE_UNLOCKS_ENABLED=true` and
`VITE_COURSE_UNLOCKS_DEMO=true` (`deploy-pages.yml`, and the Pages rebuild in `build.yml`). The demo flag does
nothing on a build with Supabase.

- **The store:** `services/courseUnlockDemo.ts` keeps the knobs, the catalogue and the unlock rows in this
  browser's localStorage. `services/courseAccess.ts` reads its settings in place of the `VITE_` lists.
- **Test checkout:** the unlock dialog answers as the server would (disabled, already unlocked, included) and
  otherwise shows a test checkout step with the item, the price, GST and the length. Completing it records a
  purchase and goes through the normal `#/course-unlocked` return. Nothing is charged, and no Stripe page opens.
- **The panel:** a flask button in the header opens the same Course unlocks panel for every demo account, with:
  - **Who can mark what:** view the courses as the student, teacher, admin, parent or a guest, and set the plan
    used for the check. Each course says which rule opens or locks it. A locked course can be tried from the
    signed-in account's own seat.
  - **Unlocks:** grant, revoke, refund a test purchase, or expire an unlock now.
  - **Catalogue:** the "Needs an unlock" switch and the free courses list.
  - **Settings:** the master switch, the plans that include every course, how long an unlock lasts, the test price,
    and a reset.
- **Defaults:** on, School plan included, an unlock that never expires, A$19. The demo `admin` (School) and `teacher` (staff)
  logins stay open; the `user` and `parent` logins and guests meet the lock. Switch it off in Settings to test
  anything else without the lock.

## Decided (2026-12-17)

David settled the three questions that were left open. None of them changes how the live code behaves.

- **Bundles:** none for now. A student unlocks one course at a time. Look again if students often buy three or
  more courses; a bundle would then need a `bundle` column in the catalogue and a checkout that takes a list of
  course ids.
- **Carrying over to the next HSC year:** an unlock never expires. Leave `COURSE_UNLOCK_DURATION_DAYS` empty. A
  year (`365`) was ruled out because an unlock bought in Term 4 of Year 11 would run out before the HSC exams. The
  test site's default is now never expires too.
- **What a School licence includes:** every course, as today (`COURSE_UNLOCK_INCLUDED_PLANS=school`). Limit it to
  a school's chosen courses only if a school asks; that would need a per-school course list and a screen for it.
