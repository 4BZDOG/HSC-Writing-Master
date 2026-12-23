# Go live on Vercel, Supabase and Stripe

## Deployment status

- The [Vercel production URL](https://hsc-writing-master.vercel.app/) serves the app and its curriculum manifest. GitHub reports a Vercel Git integration deployment. The optional CLI workflow skips when its separate credentials are absent.
- Vercel's pricing endpoint returns HTTP 200 and the AI proxy responds with 401 to anonymous calls. [PR #593](https://github.com/4BZDOG/HSC-Writing-Master/pull/593) fixed the function startup failure. The price feed currently lists no Stripe offers.
- The Supabase connection check and schema apply have passed. The public course table responds, and requests for purchases and subject preferences require sign-in. The curriculum upload uses Node 24.
- GitHub Pages remains the demo with browser storage and simulated subject purchases.

This is the short, ordered version. The long guides are still the reference for every
setting: [`VERCEL_SETUP.md`](VERCEL_SETUP.md), [`SUPABASE_SETUP.md`](SUPABASE_SETUP.md),
[`../supabase/README.md`](../supabase/README.md), [`../docs/stripesetup.md`](../docs/stripesetup.md)
and [`../DEPLOYMENT.md`](../DEPLOYMENT.md).

## What each piece does

- **Vercel** hosts the app. It builds the site from GitHub every time `main` changes, and
  runs the small server programs in `api/` (marking, checkout, the Stripe webhook). Those
  server programs are where the secret keys live, so students' browsers never see them.
- **Supabase** is the database and the sign-in system. It holds accounts, saved work, marks,
  the question library and who has paid.
- **Stripe** takes payments. The app sends a buyer to Stripe's own checkout page, and Stripe
  tells the app afterwards what was bought.
- **GitHub** holds the code. A workflow in the Actions tab sets up the Supabase database for
  you.

Words you will meet:

- **Environment variable (env var):** a named setting, like `SUPABASE_URL`, that you type into
  Vercel or GitHub rather than into the code. Keys go here so they never end up in the repo.
  A name starting `VITE_` is built into the website and anyone can read it, so only public
  values get that prefix.
- **anon key:** Supabase's public key. It is safe in the website because the database's
  rules decide what each signed-in person can read.
- **RLS (row-level security):** those rules. Each table says which rows a person may see, for
  example "a student sees only their own work". The schema switches it on for every table.
- **service_role key:** Supabase's master key. It ignores RLS, so it lives only on the server
  (Vercel and GitHub secrets), never in a `VITE_` name.
- **Webhook:** a web address in the app that Stripe calls to say "this person paid" or "this
  subscription ended". The **webhook secret** lets the app check that a call really came
  from Stripe.
- **Test mode vs live mode:** Stripe keeps two separate worlds. In test mode nothing is
  charged, keys start `sk_test_`, and you pay with the test card `4242 4242 4242 4242`. Live
  mode takes real money and needs its own keys, prices and webhook.

**What stays off:** real charges (Stripe stays in test mode), course unlocks, single sign-on
and demo logins. Each needs a deliberate step later.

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

| Name                         | Value                  | Where to get it                                                                  |
| ---------------------------- | ---------------------- | -------------------------------------------------------------------------------- |
| `GEMINI_API_KEY`             | your Gemini key        | aistudio.google.com → **Get API key**                                            |
| `VITE_SUPABASE_URL`          | Project URL            | Supabase → **Project Settings → Data API** → Project URL                         |
| `SUPABASE_URL`               | the same Project URL   | as above                                                                         |
| `VITE_SUPABASE_ANON_KEY`     | anon key               | Supabase → **Project Settings → API Keys → Legacy API keys** → `anon` `public`   |
| `SUPABASE_ANON_KEY`          | the same anon key      | as above                                                                         |
| `SUPABASE_SERVICE_ROLE_KEY`  | service_role key       | same tab → `service_role` `secret` (Reveal). Server only: never a `VITE_` name   |
| `VITE_ALLOWED_EMAIL_DOMAINS` | `education.nsw.gov.au` | typed. Who may make an account; add a second domain with a comma if you need one |
| `VITE_OAUTH_PROVIDERS`       | `none`                 | typed. Hides the Microsoft, Google and GitHub buttons until one is set up        |

Use the **Legacy API keys** tab, not the newer publishable and secret keys: the app and
`npm run check:deploy` are written for the `anon` and `service_role` pair.

**Do not set** `VITE_ENABLE_DEMO_AUTH`, `VITE_STATIC_HOSTING`, `DEPLOY_BASE_PATH`,
`VITE_API_BASE_URL` or anything with `COURSE_UNLOCK` in it. The Stripe settings come in
step 5, once the site has an address.

Leave `MONETISATION_ENABLED` unset too. Unset means the free-tier limits and the upgrade
buttons are on, which is what you want for testing Stripe. (`false` on both it and
`VITE_MONETISATION_ENABLED` gives everything away free, and then nobody ever reaches
checkout.)

Then **Deploy**. Note the production address, e.g. `https://hsc-writing-master.vercel.app`.

Vercel's Git integration deploys every push to `main`. Preview deployments are **off** for this
project: on 23 Dec 2026 the Hobby plan's 10 GB of deployment storage filled up with a preview
for every branch and pull request. So pull requests get no preview URL, and production is
unaffected. To turn previews back on, set `previewDeploymentsDisabled` to `false` on the
project (Vercel project settings, or the API), and check that the storage limit has room.
Previews are kept for a short time under the project's Deployment Retention Policy (Settings,
Build and Deployment). Leave the `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` secrets
unset, or `vercel-deploy.yml` deploys a second time.

The Hobby plan is for non-commercial use. Test-mode payments are fine on it; move to Pro
before taking real money.

### 3. Supabase: point sign-in at the live address

Supabase → **Authentication → URL Configuration**:

- **Site URL:** the Vercel production address.
- **Redirect URLs:** add `https://<your-app>.vercel.app/**` and `http://localhost:3000/**`.

Without these, the confirmation email and password reset links fail.

Leave **email confirmation** on. Supabase's built-in email sender only sends a few emails an
hour, which is fine for testing; set up your own SMTP (Authentication → Emails) before a
whole class signs up. Then paste the two branded templates from `supabase/email-templates/`
into **Authentication → Emails → Templates** (steps in `projectDocs/SUPABASE_SETUP.md`, under
Email templates).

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

Use the full PostgreSQL URI in `SUPABASE_DB_URL`. Its shape is
`postgresql://postgres.PROJECT_REF:PASSWORD@POOLER_HOST:5432/postgres`.
Replace the password placeholder if Supabase shows one. If the URI already contains
your database password, paste it as shown. If the password includes special URI
characters such as `@` or `#`, percent-encode those characters in the password segment.
To check the connection by itself, run **Supabase setup** with **Apply schema**
and **Upload the course library** both unchecked, and leave the text fields blank.

### 5. Stripe: test mode

Do this after Vercel has given you the production address. Make sure the dashboard is in
**test mode** (the switch or banner at the top says Test mode or Sandbox) for every step
here.

1. **Products and prices.** Stripe → **Product catalogue → Add product**.
   - `Band 6 Plus`, with two **recurring** prices in AUD: one **monthly**, one **yearly**.
   - `Band 6 School licence`, with one **recurring yearly** price in AUD, **per seat**
     (checkout charges price × number of seats).
   - Open each price and copy its **price ID** (starts `price_`). Price IDs are not secret.
2. **Secret key.** Stripe → **Developers → API keys** → **Secret key** (starts `sk_test_`).
   Copy it straight into Vercel, below.
3. **Webhook.** Stripe → **Developers → Webhooks → Add endpoint** (newer dashboards say
   **Add destination**).
   - Endpoint URL: `https://<your-app>.vercel.app/api/stripe-webhook`
   - Events: `checkout.session.completed`, `customer.subscription.created`,
     `customer.subscription.updated`, `customer.subscription.deleted`,
     `invoice.payment_failed`, `invoice.payment_action_required`,
     `charge.dispute.created`, `charge.dispute.closed`, `charge.refunded`.
   - Save, then **Reveal** the **Signing secret** (starts `whsec_`).
4. **Vercel.** Project → **Settings → Environment Variables**, Production and Preview:

| Name                                | Value                       |
| ----------------------------------- | --------------------------- |
| `STRIPE_SECRET_KEY`                 | the `sk_test_` key          |
| `STRIPE_WEBHOOK_SECRET`             | the `whsec_` signing secret |
| `STRIPE_PLUS_MONTHLY_PRICE_ID`      | Plus monthly price ID       |
| `STRIPE_PLUS_YEARLY_PRICE_ID`       | Plus yearly price ID        |
| `STRIPE_SCHOOL_PRICE_ID`            | School seat price ID        |
| `VITE_STRIPE_PLUS_MONTHLY_PRICE_ID` | the same Plus monthly ID    |
| `VITE_STRIPE_PLUS_YEARLY_PRICE_ID`  | the same Plus yearly ID     |
| `VITE_STRIPE_SCHOOL_PRICE_ID`       | the same School ID          |

Then Vercel → **Deployments** → the latest one → **Redeploy**, so the site picks the
settings up. A `VITE_` setting only reaches the website at build time.

Leave `STRIPE_AUTOMATIC_TAX` unset until GST is set up in Stripe (see
`docs/stripesetup.md`, "Going live"). Course unlocks stay off; their one-off price
(`STRIPE_COURSE_UNLOCK_PRICE_ID`) and switches are a separate choice.

**Going live with real charges later** means repeating 1 to 4 in live mode (new `sk_live_`
key, new prices, new webhook and secret), moving Vercel to Pro, and working through the
"Going Live" list in `docs/stripesetup.md`.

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
   The domains and the daily cap do nothing until the hook is on. In Supabase, go to
   **Authentication → Hooks → Add hook → Before User Created**, choose **Postgres function**
   and select `public.hook_before_user_created`. Until then a sign-up on any email domain still
   succeeds, and the run summary's "present" line does not mean the hook is on.
   Keep **email confirmation** on too. Teacher and school requests need a confirmed address.
4. **Turn the sign-up hook on.** Supabase → **Authentication → Hooks → Add hook → Before
   User Created** → Postgres function → `public.hook_before_user_created`. Until this is on,
   the database stores the domain limit but does not apply it.

No access to Actions? The schema can also be pasted into Supabase → **SQL Editor** and run
(`supabase/schema.sql`, all of it), with the other steps as in `SUPABASE_SETUP.md`.

**Student subject choices:** apply the latest schema to create `student_subject_preferences` before testing a second-device sign-in. The picker saves only study preferences. Stripe test purchases still grant access through the webhook. For individual student registration, set up the allowed domains and test one permitted student account before inviting a class.

**After a change to `public/courseData/`:** run the workflow again with only
**seed_curriculum** ticked. The live app reads the library from the database once it is
seeded, so content changes reach the live site only after a re-seed. The seed adds and
updates; it does not delete questions removed from the JSON.

For an interrupted upload, enter the unfinished filenames in **seed_course_files**,
separated by commas. The workflow accepts course filenames from the manifest and
logs `Completed <filename>` after each file. Replay the interrupted file as well as
the files that have yet to start. Leave **Apply schema** unchecked for a curriculum-only retry.
The importer writes each level of a course in batches of up to 100 rows. On replay, existing
seed IDs are retained so assignment links and relationships continue to resolve.

---

## Part C — check it

- **Automatic:** **Check live deployment** reacts to Vercel's successful commit status for
  the current `main` commit. It checks the site's assets, bundled curriculum, public Stripe
  price feed, Stripe webhook and AI sign-in requirement. The webhook check uses an unsigned
  request to confirm that the deployed function requires a signature. Set the
  `VERCEL_PRODUCTION_URL` repository variable if the public address changes. To check another
  URL, run the workflow from the Actions tab.
- **By hand:** sign in, open a question, write a short answer and mark it. Then sign in as a
  second, student account and check that it cannot see the first account's work.
- **Locally:** `npm run check:deploy -- --url https://<your-app>.vercel.app`.
- **Subject onboarding:** sign in as a student, select two subjects and continue to writing. Sign in again and add another under **My subjects**. With test-mode subject unlocks enabled on both the client and server, set the one-off price, then purchase one subject and confirm a later purchase leaves the first intact. Test cancellation and check that the choices sync on a second device. Use the same default one-off price across pilot subjects until per-subject price display is verified.
- **Stripe:** on a student account, press an upgrade button, pay with `4242 4242 4242 4242`
  (any future date, any CVC) and check that the plan changes. Stripe → **Developers →
  Webhooks** → your endpoint should show the events delivered with a 200 answer.

---

### Hosted student pilot

Use a confirmed, dedicated student in the pilot environment. Provide the following
variables in your shell or a local environment file outside the repository.

- `PILOT_URL` for the deployed pilot site.
- `SUPABASE_URL` and `SUPABASE_ANON_KEY` for the same pilot project.
- `PILOT_STUDENT_EMAIL` and `PILOT_STUDENT_PASSWORD` for the test student.
- `STRIPE_SECRET_KEY` and `STRIPE_PLUS_MONTHLY_PRICE_ID` for the monthly sandbox offer.

Run `npm run check:pilot`, or `node --env-file=/path/to/pilot.env scripts/checkHostedPilot.mjs`.
The check verifies the confirmed student, access to their study preferences, the
matching public monthly offer, and the webhook's signature requirement. It reads
account and billing state without creating a Checkout session.

In the first browser, select subjects and type a response. Reload that browser
to confirm the unsubmitted draft reopens from device storage. In a second browser
signed in to the same account, verify the subject choices and any marked attempt
in the student's history. Cross-device sync for unsubmitted drafts is tracked in
[#619](https://github.com/4BZDOG/HSC-Writing-Master/issues/619).

Start checkout and cancel once. Start it again and verify the Stripe Checkout URL contains a
`cs_test_` session before using the sandbox card. On return, confirm the student's
entitlement and find the delivered sandbox event in the Stripe dashboard.

## Later, when you choose

- **Real charges and course unlocks:** `docs/stripesetup.md` and `course-unlocks.md`.
- **Microsoft sign-in for students:** needs an Entra app registration in the school's
  tenant; see `SUPABASE_SETUP.md`, "Add OAuth providers".
- **Your name on the Terms and Privacy Notice:** `VITE_LEGAL_ENTITY_NAME` and
  `VITE_LEGAL_CONTACT_EMAIL` on Vercel.
- **Search engines:** once the public address is settled, set `SITE_URL` on Vercel (and as a
  repository variable, so the Pages test copy points its canonical link at it), redeploy, then
  add the site in Google Search Console and submit `<address>/sitemap.xml`. Until `SITE_URL`
  is set, Vercel's production domain is used. See `utils/seo.ts`.
- **Backups:** the Free plan has none you can restore yourself. See
  `Plan-DeploymentReadiness.md`, item 9.

Note for developers: `api/` holds 12 functions (files starting `_` are not functions).
Vercel's Hobby plan has limited a deployment to 12, so a 13th route may need Pro or a merge
into an existing route.
