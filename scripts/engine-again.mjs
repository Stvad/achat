#!/usr/bin/env node
// Runs the engine tests that were added or changed since a commit many times, for about a minute, so that one that isn't steady fails before it's on main:
//   pnpm test:engine:again [commit]
// Without a commit it does nothing, as for a deploy. On GitHub each of the three machines of `check.yml` does this for a pull request, after its usual tests.
import {execFileSync, spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

/** So that it's a minute in all: the last tests still have to end. */
const ENOUGH_MS = 50_000

/** Only the files themselves, not what they share: nearly all would have to run again then. */
export const testsIn = changed => changed.flatMap(path => /^engine-tests\/(.+\.test\.ts)$/.exec(path)?.[1] ?? [])

/** How many times each test ran, by its name, in Vitest's report of all copies. */
export const timesIn = ({testResults}) => {
  const times = new Map()
  for (const {assertionResults} of testResults) for (const {fullName, status} of assertionResults) times.set(fullName, (times.get(fullName) ?? 0) + (['passed', 'failed'].includes(status) ? 1 : 0))
  return times
}

if (import.meta.main) {
  const since = process.argv[2]
  const files = since ? testsIn(execFileSync('git', ['diff', '--merge-base', '--name-only', '--diff-filter=d', '-z', since, 'HEAD'], {encoding: 'utf8'}).split('\0')) : []
  console.log(files.length ? `engine-again: ${files.join(', ')}` : 'engine-again: no engine test was added or changed')
  if (files.length) {
    const folder = mkdtempSync(join(tmpdir(), 'achat-again-'))
    const report = join(folder, 'report.json')
    try {
      const {status} = spawnSync('pnpm', ['exec', 'vitest', 'run', '--config', 'engine-tests/again.config.ts', '--reporter=default', '--reporter=json', `--outputFile.json=${report}`], {stdio: 'inherit', env: {...process.env, AGAIN: files.join(' '), AGAIN_UNTIL: `${Date.now() + ENOUGH_MS}`}})
      const times = [...timesIn(JSON.parse(readFileSync(report, 'utf8')))].sort(([, a], [, b]) => a - b)
      console.log(`engine-again: how many times each ran:\n${times.map(([name, count]) => `${String(count).padStart(4)}  ${name}`).join('\n')}`)
      process.exitCode = status || (times.some(([, count]) => count) ? 0 : 1)
    } finally {
      rmSync(folder, {recursive: true, force: true})
    }
  }
}
