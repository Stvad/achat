#!/usr/bin/env node
// Writes scripts/browser/times.json, by which the browser scenarios are spread evenly over GitHub's machines
// (scripts/browser/parts.mjs), from finished runs there: node scripts/browser-times.mjs <run>...
// A few runs are better than one: the same scenario easily takes half as long again. Worth doing when the parts have become uneven.
// A scenario that isn't in these runs keeps its time, in the browsers that it still runs in.
import {execFile} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {promisify} from 'node:util'
import {jobsFor} from './browser/parts.mjs'
import {usualNames} from './browser/selection.mjs'
import before from './browser/times.json' with {type: 'json'}
import {median} from './numbers.mjs'

const runs = process.argv.slice(2)
if (!runs.length) throw new Error('Which runs? `gh run list --workflow check.yml` has their numbers.')
const logs = (await Promise.all(runs.map(run => promisify(execFile)('gh', ['run', 'view', run, '--log'], {maxBuffer: 2 ** 28})))).map(({stdout}) => stdout).join('\n')

const taken = {chromium: {}, webkit: {}}
for (const [, browserName, scenario, seconds] of logs.matchAll(/browser-test: (chromium|webkit) (\S+) passed \(([\d.]+)s\)/g))
  (taken[browserName][scenario] ??= []).push(Number(seconds))
const jobs = jobsFor(usualNames)
const times = Object.fromEntries(Object.entries(taken).map(([browserName, scenarios]) => {
  if (!Object.keys(scenarios).length) throw new Error(`No scenario passed in ${browserName} there.`)
  const now = Object.entries(scenarios).map(([scenario, all]) => [scenario, Math.round(median(all))])
  return [browserName, Object.fromEntries(Object.entries({...before[browserName], ...Object.fromEntries(now)})
    .filter(([scenario]) => jobs.some(job => job.browserName === browserName && job.scenario === scenario)).sort(([a], [b]) => (a < b ? -1 : 1)))]
}))
writeFileSync(new URL('browser/times.json', import.meta.url), `${JSON.stringify(times, null, 1)}\n`)
console.log(Object.entries(times).map(([browserName, scenarios]) => `${browserName}: ${Object.keys(scenarios).length} scenarios`).join(', '))
