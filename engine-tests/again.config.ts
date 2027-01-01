// Runs the files that AGAIN names many times, and begins no test after AGAIN_UNTIL (scripts/engine-again.mjs).
import {defineConfig} from 'vitest/config'
import usual from './vitest.config.ts'

const files = process.env.AGAIN!.split(' ')
/** With many files, each gets fewer. */
const TIMES = Math.max(2, Math.min(20, Math.floor(120 / files.length)))
const {environment, globalSetup, isolate, root, setupFiles, silent, testTimeout} = usual.test!

export default defineConfig({test: {
  root, globalSetup, silent, sequence: {shuffle: true},
  maxWorkers: 10, // more than GitHub's machines have processors: what fails only now and then mostly does so in a crowd
  projects: Array.from({length: TIMES}, (_, time) => ({test: {environment, isolate, testTimeout, name: `${time + 1}`, include: files, sequence: {shuffle: true}, runner: './inAnyOrder.ts', setupFiles: [setupFiles as string, './untilTimeIsUp.ts']}})),
}})
