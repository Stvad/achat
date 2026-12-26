#!/usr/bin/env node
// For after each edit: types, lint, the unit tests of what this branch changes, and the browser
// scenarios named, in Chromium: `pnpm quick reading replies`. It remembers what it found in files
// that didn't change, so `pnpm check` has the last word.
import {run, sumUp} from './tasks.mjs'

const scenarios = process.argv.slice(2)
const drive = async () => {
  if (!scenarios.length) return []
  const build = await run('build')
  return build.ok ? [build, await run('test:browser', 'chromium', ...scenarios.flatMap(name => ['--only', name]))] : [build]
}

sumUp('quick', (await Promise.all([
  run('typecheck', '--incremental', '--tsBuildInfoFile', '.local/quick/types.json'),
  run('lint', '--cache', '--cache-strategy', 'content', '--cache-location', '.local/quick/lint'),
  run('test', '--changed', 'origin/main'),
  drive(),
])).flat())
