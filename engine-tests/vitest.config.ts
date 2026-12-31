// achat's chat layer and worker with the real engine against a real homeserver, without a browser: `pnpm test:engine`.
import {defineConfig} from 'vitest/config'

export default defineConfig({test: {root: import.meta.dirname, environment: 'node', include: ['**/*.test.ts'], globalSetup: './setup.ts', setupFiles: './watched.ts',
  // Longer than `soon` waits, which can say for what.
  testTimeout: 120_000, silent: 'passed-only'}})
