# Band 6: HSC Writing Coach

Write an HSC answer, see the band it earns, and how to lift it.

Band 6 is a practice app for NSW HSC written responses. A student picks a question, writes an
answer, and gets a mark, a band and feedback from an AI marker working to the NESA band
descriptors. It is independent and is not affiliated with or endorsed by NESA. Its marks are
practice feedback, not official results.

## Where it is up to

- **Live for testing** at [hsc-writing-master.vercel.app](https://hsc-writing-master.vercel.app/).
  The aim is for a first school to use it with a class from the start of Term 1 2027.
- **Accounts** are open to any email address, for students, parents or guardians, teachers and
  schools. Teacher and school access is checked before it is granted. A guest session needs no
  account.
- **Payments are in Stripe test mode.** No real money is taken. The app says so beside each buy
  button, and stops saying it when live Stripe keys and prices are in place.
- **Course unlocks** are built and switched off.

## What it does

- **Questions:** more than 2,000 past HSC questions across over 20 courses, plus exam-style
  questions written from syllabus dot points. How many years each course covers varies.
- **Writing:** draft checks and a readiness bar while writing, or exam mode with a countdown and
  no live feedback. Handwritten answers can be photographed and transcribed (paid plans).
- **Marking:** a mark, a band and the reasoning, with what to change to reach the next band.
- **Plans:** a free plan with a daily marking allowance, Band 6 Plus for one student, and a
  School licence bought per seat. The app shows current prices and inclusions.
- **Teachers:** a Teacher hub with classes, coverage, common habits that cost marks and students
  who need help, filled from the work packs students hand in. Class Insights and Student
  Progress draw on signed-in work for classes an administrator has set up.
- **Parents:** a read-only progress summary for a linked child. Written answers are not shown.

## How it is built

- **Frontend:** React 19, TypeScript, Vite and Tailwind CSS.
- **Hosting:** Vercel, with server functions in `api/` for marking, payments and prices.
- **Accounts and data:** Supabase (Postgres with row-level security) in Sydney.
- **Marking:** Google's Gemini, called only from the server. An administrator can switch to
  another provider.
- **Payments:** Stripe Checkout and billing portal.
- **In the browser:** course content and drafts are kept in IndexedDB.

## 🚀 Getting Started

Requires **Node 20 or newer**.

1.  **Clone & install** (the flag is what CI and Vercel use, so it reproduces
    the lockfile exactly):
    ```bash
    git clone [repository-url]
    npm ci --legacy-peer-deps
    ```
2.  **Configure your AI key** (server-side only — never bundled):
    ```bash
    cp .env.example .env.local
    # then set GEMINI_API_KEY=... (aistudio.google.com/app/apikeys)
    ```
    That one line is all `npm run dev` needs. Every other variable in the
    template is commented out on purpose — the app treats any value that is
    _set_ as real, so an uncommented placeholder would have it trying to reach
    a Supabase project that does not exist.
3.  **Launch**:
    ```bash
    npm run dev
    ```
    Sign in with a demo account (`admin`/`admin`) or continue as guest.
4.  **Before deploying anywhere**, audit the configuration:
    ```bash
    npm run test:all      # lint, unit tests, type-check
    npm run check:deploy  # the combinations this app fails quietly on
    ```

## 🌐 Hosting

See [**DEPLOYMENT.md**](DEPLOYMENT.md) for the full guide — hosting options,
what every environment variable does, how to verify a deployment actually
works, and how to roll one back. Short version: **Vercel** (free tier) runs
everything including the AI proxy; **GitHub Pages** hosts the offline
experience via the included `deploy-pages.yml` workflow, and can gain working
AI by pointing it at a Vercel-hosted API.

Once deployed, `npm run check:deploy -- --url https://<your-app>` probes the
running site — including whether `/api/gemini` is actually refusing
unauthenticated callers.

## 📚 Documentation Suite

- [**Deployment Guide**](DEPLOYMENT.md): Hosting, verification, rollback, troubleshooting.
- [**Vercel Setup**](projectDocs/VERCEL_SETUP.md) / [**Supabase Setup**](projectDocs/SUPABASE_SETUP.md) / [**Stripe Setup**](docs/stripesetup.md): step-by-step walkthroughs.
- [**Design Specification**](projectDocs/DesignSpec.md): colour, type, components and interface writing.
- [**Go-live checklist**](projectDocs/GO-LIVE.md): what is set up and what is left.
- [**Gold Standard**](projectDocs/GoldStandard.md): The pedagogical rules for question generation.
- [**System Prompt**](projectDocs/systemPrompt.md): The prompt engineering logic behind the AI.
- [**Data Specs**](projectDocs/dataSpecifications.md): Zod schemas and storage models.

---

_Band 6 is a practice tool for the NSW HSC._
