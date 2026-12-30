import { defineConfig } from 'vitest/config'

// Standalone config on purpose: reusing vite.config.ts would boot the
// market-API middleware plugin (and load its disk cache) for every test run.
// Tests cover pure functions only, so a plain node environment suffices.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
  },
})
