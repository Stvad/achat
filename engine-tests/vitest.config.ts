// achat's chat layer and worker with the real engine against a real homeserver, without a browser: `pnpm test:engine`.
import {defineConfig} from 'vitest/config'
import {Spread} from './spread.ts'

export default defineConfig({test: {
  root: import.meta.dirname, environment: 'node', include: ['**/*.test.ts'], globalSetup: './setup.ts', setupFiles: './watched.ts', silent: 'passed-only',
  maxWorkers: process.env.CI ? 8 : 4, // GitHub's machines have four processors, but these wait, too. Here each can take a gigabyte beside everything else
  isolate: false, // a process goes on with the next file. A new one would have to compile the engine and achat again
  sequence: {sequencer: Spread},
  testTimeout: 120_000, // longer than `soon` waits, because that says for what
}})
