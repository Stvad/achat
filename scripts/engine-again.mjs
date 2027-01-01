#!/usr/bin/env node
// Runs the engine tests that were added or changed since a commit many times, for about a minute, so that one that isn't steady fails before it's on main:
//   pnpm test:engine:again [commit]
// Without a commit it does nothing, as for a deploy. On GitHub each of the three machines of `check.yml` does this for a pull request, after its usual tests.
import {execFileSync, spawnSync} from 'node:child_process'

/** So that it's a minute in all: the last tests still have to end. */
const ENOUGH_MS = 50_000

/** Only the files themselves, not what they share: nearly all would have to run again then. */
export const testsIn = changed => changed.flatMap(path => /^engine-tests\/(.+\.test\.ts)$/.exec(path)?.[1] ?? [])

if (import.meta.main) {
  const since = process.argv[2]
  const files = since ? testsIn(execFileSync('git', ['diff', '--name-only', '--diff-filter=d', '-z', since, 'HEAD'], {encoding: 'utf8'}).split('\0')) : []
  console.log(files.length ? `engine-again: ${files.join(', ')}` : 'engine-again: no engine test was added or changed')
  if (files.length) {
    const {status} = spawnSync('pnpm', ['exec', 'vitest', 'run', '--config', 'engine-tests/again.config.ts'], {stdio: 'inherit', env: {...process.env, AGAIN: files.join(' '), AGAIN_UNTIL: `${Date.now() + ENOUGH_MS}`}})
    process.exitCode = status ?? 1
  }
}
