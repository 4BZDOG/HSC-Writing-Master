# Go live on Vercel and Supabase

**Status (18 Dec 2026):** the repo is ready. Nothing is deployed to Vercel yet and no
Supabase project is connected. The GitHub Pages test site carries on unchanged as the
demo build (browser storage, demo logins, no AI).

This is the short, ordered version. The long guides are still the reference for every
setting: [`VERCEL_SETUP.md`](VERCEL_SETUP.md), [`SUPABASE_SETUP.md`](SUPABASE_SETUP.md),
[`../supabase/README.md`](../supabase/README.md) and [`../DEPLOYMENT.md`](../DEPLOYMENT.md).

**What stays off:** Stripe payments, course unlocks, single sign-on and demo logins. None
of their variables is set below, so the live site has none of them until you choose to.

**Never paste a key into a chat, an issue or a file in the repo.** Every value below goes
straight from one dashboard into another.

---

## Part A — the owner's steps

### 1. Supabase: make the project

Supabase dashboard → **New project**.

- **Region: Sydney (ap-southeast-2).** It cannot be changed later, and student work should
  stay in Australia.
- Choose a database password and keep it in your password manager. You need it once, for
  `SUPABASE_DB_URL` below.
- The Free plan is enough for testing. It pauses a project after a week with no use; the
  dashboard has a Restore button. Move to a paid plan before a class relies on it.

### 2. Vercel: import the repo

Vercel dashboard → **Add New → Project** → import `4BZDOG/HSC-Writing-Master`. Vercel reads
`vercel.json` (Vite, `npm run build`, `dist`, functions in Sydney). Leave the build settings
as they are.

Before pressing **Deploy**, open **Environment Variables** and add these. Tick **Production**
and **Preview** for each.

| Name                         | Value                  | Where to get it                                                                   |
| ---------------------------- | ---------------------- | --------------------------------------------------------------------------------- |
| `GEMINI_API_KEY`             | your Gemini key        | aistudio.google.com → **Get API key**                                             |
| `VITE_SUPABASE_URL`          | Project URL            | Supabase → **Project Settings → Data API** → Project URL                          |
| `SUPABASE_URL`               | the same Project URL   | as above                                                                          |
| `VITE_SUPABASE_ANON_KEY`     | anon key               | Supabase → **Project Settings → API Keys → Legacy API keys** → `anon` `public`    |
| `SUPABASE_ANON_KEY`          | the same anon key      | as above                                                                          |
| `SUPABASE_SERVICE_ROLE_KEY`  | service_role key       | same tab → `service_role` `secret` (Reveal). Server only: never a `VITE_` name    |
| `VITE_ALLOWED_EMAIL_DOMAINS` | `education.nsw.gov.au` | typed. Who may make an account; add a second domain with a comma if you need one  |
| `VITE_OAUTH_PROVIDERS`       | `none`                 | typed. Hides the Microsoft, Google and GitHub buttons until one is set up         |
| `VITE_MONETISATION_ENABLED`  | `false`                | typed, optional. Turns the free-tier limits and upgrade prompts off while testing |
| `MONETISATION_ENABLED`       | `false`                | typed, optional. The server copy of the line above; set both or neither           |

Use the **Legacy API keys** tab, not the newer publishable and secret keys: the app and
`npm run check:deploy` are written for the `anon` and `service_role` pair.

**Do not set** `VITE_ENABLE_DEMO_AUTH`, `VITE_STATIC_HOSTING`, `DEPLOY_BASE_PATH`,
`VITE_API_BASE_URL`, anything starting `STRIPE_`, or anything with `COURSE_UNLOCK` in it.

Then **Deploy**. Note the production address, e.g. `https://hsc-writing-master.vercel.app`.

Vercel's Git integration now deploys every push to `main` and makes a preview for every pull
request. Leave the `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` secrets unset, or
`vercel-deploy.yml` deploys a second time.

The Hobby plan is for non-commercial use. Move to Pro before charging anyone.

### 3. Supabase: point sign-in at the live address

Supabase → **Authentication → URL Configuration**:

- **Site URL:** the Vercel production address.
- **Redirect URLs:** add `https://<your-app>.vercel.app/**` and `http://localhost:3000/**`.

Without these, the confirmation email and password reset links fail.

Leave **email confirmation** on. Supabase's built-in email sender only sends a few emails an
hour, which is fine for testing; set up your own SMTP (Authentication → Emails) before a
whole class signs up.

### 4. GitHub: three secrets for the setup workflow

GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**.

| Secret                      | Value                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `SUPABASE_DB_URL`           | Supabase → **Connect** (top bar) → **Session pooler** → URI, with your database password in |
| `SUPABASE_URL`              | the Project URL again                                                                       |
| `SUPABASE_SERVICE_ROLE_KEY` | the `service_role` key again                                                                |

Use the **Session pooler** string (host ends `pooler.supabase.com`), not **Direct
connection**: the direct host is IPv6-only and GitHub's runners cannot reach it. The
workflow refuses a direct-connection string with a message saying so.

---

## Part B — run the database setup

Actions → **Supabase setup** → **Run workflow**. Each run is safe to repeat.

1. **Schema.** Run with only **Apply supabase/schema.sql** ticked. The run summary lists
   the tables and the sign-up hook.
2. **Your account.** Sign up in the live app with your school email and confirm it from the
   email.
3. **Admin, library and sign-up limit.** Run again with **admin_email** set to that email,
   **seed_curriculum** ticked and **signup_domains** `education.nsw.gov.au`. Sign out and in
   again to pick up the admin role.
4. **Turn the sign-up hook on.** Supabase → **Authentication → Hooks → Add hook → Before
   User Created** → Postgres function → `public.hook_before_user_created`. Until this is on,
   the database stores the domain limit but does not apply it.

No access to Actions? The schema can also be pasted into Supabase → **SQL Editor** and run
(`supabase/schema.sql`, all of it), with the other steps as in `SUPABASE_SETUP.md`.

**After a change to `public/courseData/`:** run the workflow again with only
**seed_curriculum** ticked. The live app reads the library from the database once it is
seeded, so content changes reach the live site only after a re-seed. The seed adds and
updates; it does not delete questions removed from the JSON.

---

## Part C — check it

- **Automatic:** each production deployment runs **Check live deployment**, which loads the
  site, its assets and the course library, and checks that the AI proxy turns away a caller
  with no sign-in. Run it by hand from the Actions tab with any URL.
- **By hand:** sign in, open a question, write a short answer and mark it. Then sign in as a
  second, student account and check that it cannot see the first account's work.
- **Locally:** `npm run check:deploy -- --url https://<your-app>.vercel.app`.

---

## Later, when you choose

- **Payments and course unlocks:** `docs/stripesetup.md` and `course-unlocks.md`.
- **Microsoft sign-in for students:** needs an Entra app registration in the school's
  tenant; see `SUPABASE_SETUP.md`, "Add OAuth providers".
- **Your name on the Terms and Privacy Notice:** `VITE_LEGAL_ENTITY_NAME` and
  `VITE_LEGAL_CONTACT_EMAIL` on Vercel.
- **Backups:** the Free plan has none you can restore yourself. See
  `Plan-DeploymentReadiness.md`, item 9.

Note for developers: `api/` holds 12 functions (files starting `_` are not functions).
Vercel's Hobby plan has limited a deployment to 12, so a 13th route may need Pro or a merge
into an existing route.
