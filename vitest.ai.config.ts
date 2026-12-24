import { defineConfig } from 'vitest/config';

/** Runs against the real model, and costs money: `npm run compare:marking`, never `npm test`. */
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify('0.0.0-test'),
    __BUILD_ID__: JSON.stringify('test-build'),
  },
  test: { environment: 'node', include: ['tests/ai/**/*.test.ts'] },
});
