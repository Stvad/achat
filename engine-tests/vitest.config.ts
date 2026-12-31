// achat's chat layer and worker with the real engine against a real homeserver, without a browser: `pnpm test:engine`.
import {defineConfig} from 'vitest/config'

export default defineConfig({test: {
  root: import.meta.dirname, environment: 'node', include: ['**/*.test.ts'], globalSetup: './setup.ts', setupFiles: './watched.ts', silent: 'passed-only',
  maxWorkers: 4, // they share a homeserver, which is one process: with more, it stops taking new connections for seconds
  testTimeout: 120_000, // longer than `soon` waits, because that says for what
}})
