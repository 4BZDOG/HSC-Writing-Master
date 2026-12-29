import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  define: {
    // Mirror vite.config.ts so components reading the app version don't hit a
    // bare identifier in the jsdom environment.
    __APP_VERSION__: JSON.stringify('0.0.0-test'),
    __BUILD_ID__: JSON.stringify('test-build'),
  },
  test: {
    globals: true,
    environment: 'jsdom',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      exclude: ['node_modules/', 'dist/', 'tests/', '**/*.d.ts', '**/index.ts', '**/index.tsx'],
      // Regression floor, not an aspiration: set just below measured coverage
      // so CI fails when coverage DROPS, instead of failing every run because
      // the project has never met 70%. Ratchet these up as coverage grows —
      // left at the old 55/50/50/55 they had drifted ~6 points below the real
      // figure, which is enough slack for a whole feature to land untested
      // without the gate noticing.
      // Measured at the time of setting: 65.0 lines / 61.3 functions /
      // 58.5 branches / 63.4 statements — after covering the storage
      // migrations and the import path, which took storageUtils from 18% to
      // 45% and dataManagerUtils from 46% to 79%.
      thresholds: {
        lines: 63,
        functions: 59,
        branches: 57,
        statements: 62,
      },
    },
    // CI runs the whole suite in parallel on a shared runner, and a render-heavy
    // test can take several times its idle time there. Under that load several
    // tests pass alone but hit the 5s default, so the budget is raised here
    // rather than per test. Assertions are unchanged.
    testTimeout: 15_000,
    hookTimeout: 30_000,
    // Each test file runs in its own worker. Node's default heap on CI (about
    // 2 GB) is not enough for the coverage run once the shipped course files
    // grew (Modern History is now 8.4 MB, Ancient History 6.7 MB): a worker
    // ran out of memory and the shard failed with "Worker exited unexpectedly".
    // Raising the limit fixes the crash without skipping or changing any test.
    execArgv: ['--max-old-space-size=6144'],
    include: ['tests/unit/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['node_modules/', 'dist/', '.idea', '.git', '.cache', 'tests/e2e/**'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
