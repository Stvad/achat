import {statSync} from 'node:fs'
import {configDefaults, defineConfig, mergeConfig} from 'vitest/config'
import {BaseSequencer, type TestSpecification} from 'vitest/node'
import app from './vite.config.ts'

process.env.LC_ALL = 'en_US.UTF-8' // for dates in words, whatever this computer speaks

/** With `--shard`, the machines take turns, the largest file first. Vitest goes by a hash of the names, and then nearly all long ones were on one machine. */
export class BySize extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const {index, count} = this.ctx.config.shard!
    return files.map(file => ({file, size: statSync(file.moduleId).size}))
      .sort((a, b) => b.size - a.size || (a.file.moduleId < b.file.moduleId ? -1 : 1))
      .filter((_, i) => i % count === index - 1).map(({file}) => file)
  }
}

// Apart from what builds the app, so that a change to the tests isn't taken for one to what goes live.
export default mergeConfig(app, defineConfig({
  test: {
    environment: 'happy-dom',
    setupFiles: ['src/everyFile.testing.ts'],
    sequence: {sequencer: BySize},
    maxWorkers: process.env.CI ? '100%' : undefined, // one for each processor, and not one less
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
