#!/usr/bin/env node
// For after each edit: types, lint, the unit tests of what this branch changes, and the browser
// scenarios named, in Chromium: `pnpm quick reading replies`. It remembers what it found in files
// that didn't change, so `pnpm check` has the last word.
import {buildThen, run, sumUp} from './tasks.mjs'

const scenarios = process.argv.slice(2).flatMap(name => ['--only', name])

sumUp('quick', (await Promise.all([
  run('typecheck', '--incremental', '--tsBuildInfoFile', '.local/quick/types.json'),
  run('lint', '--cache', '--cache-strategy', 'content', '--cache-location', '.local/quick/lint'),
  run('test', '--changed', 'origin/main'),
  scenarios.length ? buildThen([['test:browser', 'chromium', ...scenarios]]) : [],
])).flat())
