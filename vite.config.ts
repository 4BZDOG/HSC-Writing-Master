import path from 'path';
import { existsSync, readFileSync, statSync } from 'fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { removeThirdPartyFigures, stripPastHsc } from './scripts/stripPastHsc.mjs';
import { isIndexable, resolveSiteUrl, robotsTxt, seoHeadTags, sitemapXml } from './utils/seo';

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as {
  version: string;
};

/**
 * One id per build, shared by the bundle (`__BUILD_ID__`) and the
 * `version.json` file published next to it. The running app compares the two
 * to notice that a newer deploy exists (see hooks/useUpdateAvailable.ts).
 * CI supplies the commit SHA; a local build falls back to a timestamp.
 */
const BUILD_ID = (
  process.env.GITHUB_SHA ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  `t${Date.now().toString(36)}`
).slice(0, 12);

function buildVersionFile(): Plugin {
  return {
    name: 'build-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ build: BUILD_ID }),
      });
    },
  };
}

/**
 * Search and link-preview tags that need the site's public address, plus
 * robots.txt and sitemap.xml. The address comes from `SITE_URL`, or on Vercel
 * from the project's production domain; see utils/seo.ts. Preview builds and
 * the GitHub Pages copy (`SEARCH_INDEXING=off`) get a noindex tag instead.
 */
function seoPlugin(env: Record<string, string>): Plugin {
  const siteUrl = resolveSiteUrl(env);
  const indexable = isIndexable(env);
  return {
    name: 'seo-meta',
    apply: 'build',
    transformIndexHtml() {
      return seoHeadTags(siteUrl, indexable).map((t) => ({
        tag: t.tag,
        attrs: t.attrs,
        children: t.children,
        injectTo: 'head' as const,
      }));
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: robotsTxt(siteUrl, indexable),
      });
      const sitemap = sitemapXml(siteUrl, indexable);
      if (sitemap) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
    },
  };
}

/** Keeps past HSC questions out of the published files unless they are switched on. */
function pastHscPlugin(env: Record<string, string>): Plugin {
  let outDir = 'dist';
  return {
    name: 'past-hsc-switch',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const courseData = path.join(outDir, 'courseData');
      if (env.VITE_SHOW_PAST_HSC !== 'true') stripPastHsc(courseData);
      else if (existsSync(courseData)) {
        const listed = readFileSync(path.resolve(__dirname, 'data/thirdPartyFigures.json'), 'utf8');
        removeThirdPartyFigures(courseData, JSON.parse(listed) as string[]);
      }
    },
  };
}

type DevHandler = (
  req: import('http').IncomingMessage,
  res: import('http').ServerResponse
) => Promise<void>;

/**
 * Runs an async dev-server handler so that a failure answers 500 instead of
 * killing the server. Connect does not catch a rejected promise, so a handler
 * that throws becomes an unhandled rejection, and Node exits on one. The usual
 * cause is a client that goes away mid-request: a page closed while its POST is
 * still uploading makes `for await (const chunk of req)` throw `aborted`
 * (ECONNRESET). That is how an e2e test that timed out took the dev server down
 * with it, and every test after it failed with "Connection refused". A request
 * whose client has gone needs no answer at all.
 */
export const guardDevHandler =
  (label: string, handler: DevHandler) =>
  (req: import('http').IncomingMessage, res: import('http').ServerResponse) => {
    handler(req, res).catch((e: NodeJS.ErrnoException) => {
      const clientGone = req.destroyed || e?.code === 'ECONNRESET' || e?.message === 'aborted';
      if (clientGone) return;
      console.error(`[dev-proxy] ${label}:`, e);
      if (res.headersSent || res.writableEnded) {
        res.end();
        return;
      }
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Dev proxy error.' }));
    });
  };

// Dev-only middleware that mirrors the Vercel serverless proxy (api/gemini.ts)
// so `npm run dev` can call /api/gemini without running `vercel dev`. The key
// is read server-side from the environment and never exposed to the client.
function fetchUrlDevProxy(): Plugin {
  return {
    name: 'fetch-url-dev-proxy',
    configureServer(server) {
      server.middlewares.use(
        '/api/fetch-url',
        guardDevHandler('/fetch-url', async (req, res) => {
          if (req.method === 'OPTIONS') {
            res.statusCode = 204;
            res.end();
            return;
          }
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }));
            return;
          }

          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);

          let body: { url?: string };
          try {
            body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid JSON body.' }));
            return;
          }

          const handler = (await import('./api/fetch-url')).default;
          const resAdapter: any = {
            status: (code: number) => {
              res.statusCode = code;
              return resAdapter;
            },
            json: (data: unknown) => {
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify(data));
            },
            setHeader: (name: string, value: string) => res.setHeader(name, value),
            end: () => res.end(),
          };
          await handler(
            { method: 'POST', body, headers: req.headers as Record<string, string> },
            resAdapter
          );
        })
      );
    },
  };
}

function geminiDevProxy(env: Record<string, string>): Plugin {
  return {
    name: 'gemini-dev-proxy',
    configureServer(server) {
      server.middlewares.use(
        '/api/gemini',
        guardDevHandler('/gemini', async (req, res) => {
          // Mirror the production handler's opt-in CORS (api/_lib/cors.ts) so
          // split hosting (frontend on another origin) is testable locally.
          const { corsHeadersFor } = await import('./api/_lib/cors');
          const cors = corsHeadersFor(
            req.headers.origin,
            env.ALLOWED_ORIGIN || process.env.ALLOWED_ORIGIN
          );
          if (cors) {
            for (const [name, value] of Object.entries(cors)) res.setHeader(name, value);
          }
          if (req.method === 'OPTIONS') {
            res.statusCode = cors ? 204 : 403;
            res.end();
            return;
          }

          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }));
            return;
          }

          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(chunk as Buffer);
          }

          let body: unknown;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid JSON body.' }));
            return;
          }

          const { runAiProxy } = await import('./api/_lib/providers');
          // Prefer .env files (loadEnv), but fall back to a real injected
          // process env var (e.g. AI Studio's API_KEY).
          const keys = {
            gemini:
              env.GEMINI_API_KEY ||
              env.API_KEY ||
              process.env.GEMINI_API_KEY ||
              process.env.API_KEY,
            anthropic: env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY,
            openrouter: env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY,
            groq: env.GROQ_API_KEY || process.env.GROQ_API_KEY,
            kimi: env.KIMI_API_KEY || process.env.KIMI_API_KEY,
          };
          const result = await runAiProxy(body, keys);

          res.statusCode = result.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(result.body));
        })
      );
    },
  };
}

/**
 * Serves the plain POST-JSON serverless routes under `npm run dev`, so the app
 * behaves the same locally as it does on Vercel without running `vercel dev`.
 * Each handler is imported and driven through the same minimal req/res shapes
 * it sees in production.
 */
function apiDevProxy(): Plugin {
  return {
    name: 'api-dev-proxy',
    configureServer(server) {
      const proxyRoute = async (
        route: string,
        req: import('http').IncomingMessage,
        res: import('http').ServerResponse
      ) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }));
          return;
        }

        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        let body: unknown;
        try {
          const raw = Buffer.concat(chunks).toString();
          body = raw ? JSON.parse(raw) : {};
        } catch {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Invalid JSON body.' }));
          return;
        }

        const handler = (await import(`./api/${route}`)).default;
        const resAdapter: any = {
          status: (code: number) => {
            res.statusCode = code;
            return resAdapter;
          },
          json: (data: unknown) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(data));
          },
          setHeader: (name: string, value: string) => res.setHeader(name, value),
          end: () => res.end(),
        };
        await handler(
          {
            method: 'POST',
            body,
            rawBody: Buffer.concat(chunks).toString(),
            headers: req.headers as Record<string, string>,
          },
          resAdapter
        );
      };

      for (const route of [
        'create-checkout',
        'customer-portal',
        'prepare-account-deletion',
        'stripe-webhook',
        'sync-checkout',
        // The contribution pre-screen. Without it, `npm run dev` 404s the call
        // and every local contribution arrives unscored — which is the correct
        // fail-open behaviour, and exactly the wrong thing to develop against.
        'screen-contribution',
      ]) {
        server.middlewares.use(
          `/api/${route}`,
          guardDevHandler(`/${route}`, (req, res) => proxyRoute(route, req, res))
        );
      }
    },
  };
}

/**
 * Every app module the entry reaches through STATIC imports, found by reading
 * the import statements at config time rather than asking Rollup.
 *
 * Rollup's `manualChunks` runs while modules are still loading, before the
 * module graph is complete, so it cannot tell which modules the first load
 * needs. A dynamic `import()` does not count, because that is how lazy code is
 * reached. A type-only import is erased, so it does not count either.
 * Over-counting is harmless here (a module is only pinned to `core`), and
 * `checkChunkInitOrder` catches any cycle a wrong answer would create.
 */
const STATIC_IMPORT =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g;

const staticAppModules = (entry: string): Set<string> => {
  const reached = new Set<string>();
  const resolveSpecifier = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
    else if (spec.startsWith('@/')) base = path.resolve(__dirname, spec.slice(2));
    else return null;
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}/index.ts`,
      `${base}/index.tsx`,
    ]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
    return null;
  };
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop() as string;
    if (reached.has(file)) continue;
    reached.add(file);
    if (!/\.(?:ts|tsx)$/.test(file)) continue;
    for (const match of readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
      const next = resolveSpecifier(file, match[1]);
      if (next) stack.push(next);
    }
  }
  return reached;
};

let eagerAppModules: Set<string> | null = null;

export default defineConfig(({ mode }) => {
  // Load all env vars (including non-VITE_ server-side keys) for the dev proxy.
  const env = loadEnv(mode, process.cwd(), '');

  return {
    // Sub-path hosting (e.g. GitHub Pages serves at /<repo>/). Leave unset for
    // root hosting (Vercel, custom domain). Must start and end with '/'.
    base: env.DEPLOY_BASE_PATH || '/',
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
    plugins: [
      react(),
      buildVersionFile(),
      seoPlugin(env),
      pastHscPlugin(env),
      fetchUrlDevProxy(),
      geminiDevProxy(env),
      apiDevProxy(),
    ],
    define: {
      // Only expose VITE_* variables (Vite's secure env approach).
      // API keys must never be in the bundle — they go through /api/gemini.
      // The package.json version, so UI surfaces (login footer) never show a
      // stale hard-coded number.
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_ID__: JSON.stringify(mode === 'production' ? BUILD_ID : 'dev'),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      // Production ships NO source maps by default.
      //
      // 'hidden' is not the fix it looks like. It drops the
      // //# sourceMappingURL comment, so devtools stops fetching the map on
      // its own — but it still WRITES dist/assets/*.js.map, and both deploy
      // paths publish dist/ wholesale. The map sits next to its bundle at a
      // name derived from the bundle's own filename, so
      // `curl https://<site>/assets/prompts-<hash>.js.map` returns 200 and
      // ~8.8 MB of `sourcesContent` — the original commented TypeScript,
      // reconstructible in full. Hiding the pointer never stopped the file
      // being served.
      //
      // Nothing consumes these today: no workflow uploads them to Sentry or
      // anywhere else, so the only thing they did was publish the source. Set
      // BUILD_SOURCEMAPS=true to emit them again for an error-tracker upload —
      // and if you do, delete dist/assets/*.map after the upload and before the
      // deploy, or this comes straight back.
      sourcemap:
        mode === 'production' ? (process.env.BUILD_SOURCEMAPS === 'true' ? 'hidden' : false) : true,
      minify: 'esbuild',
      rollupOptions: {
        output: {
          manualChunks(id, api) {
            // Whether a module is in the entry's STATIC import graph, which is the
            // only code a student downloads before the app is interactive. A
            // feature chunk that also holds lazy code is preloaded whole, so lazy
            // modules must not be pinned into one of the eager feature chunks below.
            if (!eagerAppModules)
              eagerAppModules = staticAppModules(path.resolve(__dirname, 'index.tsx'));
            const eager = eagerAppModules.has(id);
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'vendor';
            }

            if (id.includes('@google/genai')) {
              return 'gemini';
            }

            // Keep the (large, lazily imported) PDF engine in its own chunk so
            // it never rides along with the eager vendor bundle.
            if (id.includes('node_modules/jspdf')) {
              return 'pdf-engine';
            }

            // The app's own PDF layout code (pdf/*.ts) goes into the same lazy
            // chunk. Without a home of its own, Rollup folded it into `modals`
            // once the marking screen stopped importing it statically, and the
            // entry then had to preload that whole chunk. `reportModel` is the
            // exception: the settings code reads its option lists on the first
            // load, so it stays in the eager graph.
            if (/\/pdf\/(?!reportModel\.ts$)[^/]+\.ts$/.test(id)) {
              return 'pdf-engine';
            }

            if (id.includes('lucide-react')) {
              return 'ui';
            }

            // Supabase and zod were riding inside whichever feature chunk
            // happened to import them first — measured, 600 kB of Supabase and
            // 120 kB of zod sat inside `prompts`. Their own chunks mean a
            // change to a question component no longer invalidates a cached
            // copy of the client library, and the chunk map stops lying about
            // what a feature actually weighs.
            if (id.includes('node_modules/@supabase')) {
              return 'supabase';
            }

            if (id.includes('node_modules/zod')) {
              return 'zod';
            }

            if (id.includes('/data/commandTerms')) {
              return 'commandTerms';
            }

            // Shared chrome, pinned OUT of the feature chunks for the same
            // reason the services rule below exists. `MeshOverlay` is imported
            // by App, AppHeader and CommandVerbHierarchy — all eager — and also
            // by ContentAuditModal. No rule claimed it, so Rollup folded it
            // into `admin`, and the entry then had to import that whole chunk
            // to get one 27-line overlay: 195 kB of admin tooling in every
            // student's first load, for a background pattern.
            if (id.includes('/components/MeshOverlay')) {
              return 'core';
            }

            // The band ladder mark is eager (AppHeader, AuthBrand, BootSplash),
            // and DataLoading now imports it too, from inside the admin tooling.
            // Without a home of its own Rollup folded it into `admin`, and the
            // entry had to import that whole chunk to draw the header tile.
            if (id.includes('/components/BandLadderMark')) {
              return 'core';
            }

            if (id.includes('/components/admin/')) {
              return 'admin';
            }

            // The Teacher hub and the analysis only it uses. Without this rule
            // the utils below would ride in the eager `core` chunk: every
            // student would download class analytics, moderation and report
            // builders they can never open. Nothing eager may import these
            // modules (a student's work pack shares only utils/questionIndex).
            if (
              id.includes('/components/teacher/') ||
              /\/utils\/(?:classRecords|moderation|assignments|revisionPlan|classReport|demoClass)\.ts$/.test(
                id
              )
            ) {
              return 'teacher';
            }

            // aiDirect is reached ONLY through a dynamic import in aiCore (the
            // direct-provider fallback) and it statically pulls in the provider
            // SDK. Folded into the eager `core` chunk below it would drag 272 kB
            // of SDK back into first load, so it is left for Rollup to place in
            // its own async chunk.
            if (id.includes('/services/aiDirect') || id.includes('/api/_lib/')) {
              return undefined;
            }

            // Shared app code, in one chunk of its own. Without this Rollup
            // folds a module used by exactly one feature chunk INTO that
            // chunk — which is how `agreementService`, `errorHandler` and
            // `quotaService` ended up inside `admin`, and why the whole
            // admin bundle stayed in every student's eager preload graph
            // even after its components went lazy.
            if (id.includes('/services/') || id.includes('/utils/') || id.includes('/hooks/')) {
              // Only what the entry reaches. Pinning all of it here put ~370 kB of
              // lazily used services and utils (the demo cohort, billing overview,
              // data rights, class analytics) into the first load. The rest goes to
              // one lazy `shared` chunk, so a dialog that imports a helper also used
              // by the admin tools does not drag the admin tools in with it.
              return eager ? 'core' : 'shared';
            }

            if (id.includes('/components/dataManager/')) {
              return 'dataManager';
            }

            if (id.includes('/components/Workspace') || id.includes('/components/Evaluation')) {
              return eager ? 'workspace' : undefined;
            }

            if (
              id.includes('/components/Prompt') ||
              id.includes('/components/SampleAnswer') ||
              // The sharing line on a student's own sample answer, and the question it asks.
              // `workspace` uses the question too; left to Rollup it landed there, and
              // `prompts` then imported `workspace` back, which is a chunk cycle.
              id.includes('/components/OwnAnswerSharing') ||
              id.includes('/components/StudentSharingQuestion') ||
              id.includes('/components/ReferenceMaterials')
            ) {
              return eager ? 'prompts' : undefined;
            }

            // The dialogs AppModals opens on demand, in one chunk of their own.
            // AppModals itself is NOT in it: it is eager, and a 'modals' chunk
            // that held it would be preloaded by every student. The dialogs are
            // reached only through React.lazy, so this chunk loads on first open.
            if (
              /\/components\/(?:CourseCreatorModal|SubTopicCreatorModal|ManualPromptModal|OutcomesEditorModal|DataManagerModal|RenameModal|TopicSyllabusImportModal|DotPointGeneratorModal|SyllabusImportModal|StarterQuestionsModal|TopicImportModal|QualityCheckModal|UserProfileModal|ManifestImportModal|ProgressReportModal)\.tsx$/.test(
                id
              )
            ) {
              return 'modals';
            }

            // Plain-TypeScript modules the entry reaches statically (a rewrite helper,
            // a legal text constant) go into `core` with the other shared code. Left
            // to Rollup, such a leaf lands in whichever feature chunk imports it
            // first, and then `core` and that chunk import each other, the cycle
            // `checkChunkInitOrder` exists to catch. Components stay where Rollup
            // puts them: the entry imports the feature chunks, so pinning a component
            // to `core` would make `core` import them back.
            if (eager && id.endsWith('.ts')) return 'core';
          },
        },
      },
    },
  };
});
