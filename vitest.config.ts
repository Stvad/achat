import {configDefaults, defineConfig, mergeConfig} from 'vitest/config'
import app from './vite.config.ts'

process.env.LC_ALL = 'en_US.UTF-8' // for dates in words, whatever this computer speaks

// Apart from what builds the app, because the owner's ✅ is enough for a change to the tests (docs/decisions/0008-deploying.md).
export default mergeConfig(app, defineConfig({
  test: {
    environment: 'happy-dom',
    testTimeout: 30_000, // only for what hangs: with other checks running, starting a process can take seconds
    // One per line, so that two added at once don't collide.
    include: [
      'extensions',
      'merge',
      'scripts',
      'shared',
      'src',
      'worker',
    ].map(folder => `${folder}/**/*.test.{ts,tsx,mjs}`),
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, '**/.github/**'], // read by tests, not imported
    // Only what's written here: the facets are Knowledge Medium's, the generated part the engine's.
    coverage: {include: ['{src,shared,worker,merge}/**/*.{ts,tsx}'], exclude: ['src/facets/**', 'src/engine/generated/**', '**/*.test.{ts,tsx,mjs}', '**/*.testing.{ts,tsx}']},
  },
}))
