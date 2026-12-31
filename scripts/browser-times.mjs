#!/usr/bin/env node
// Writes scripts/browser/times.json, by which the browser scenarios are spread evenly over GitHub's machines
// (scripts/browser/parts.mjs), from finished runs there: node scripts/browser-times.mjs <run>...
// A few runs are better than one: the same scenario easily takes half as long again. Worth doing when the parts have become uneven.
import {execFile} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {promisify} from 'node:util'

const runs = process.argv.slice(2)
if (!runs.length) throw new Error('Which runs? `gh run list --workflow check.yml` has their numbers.')
const ask = async path => (await promisify(execFile)('gh', ['api', '--allow-escape-sequences', `repos/{owner}/{repo}/actions/${path}`], {maxBuffer: 2 ** 28})).stdout
const jobs = (await Promise.all(runs.map(async run => JSON.parse(await ask(`runs/${run}/jobs?per_page=100`)).jobs))).flat()
const logs = await Promise.all(jobs.filter(({name}) => /chromium|webkit/.test(name)).map(({id}) => ask(`jobs/${id}/logs`)))

const taken = {chromium: {}, webkit: {}}
for (const [, browserName, scenario, seconds] of logs.join('\n').matchAll(/browser-test: (chromium|webkit) (\S+) passed \(([\d.]+)s\)/g))
  (taken[browserName][scenario] ??= []).push(Number(seconds))
const middle = all => all.sort((a, b) => a - b)[Math.floor(all.length / 2)]
const times = Object.fromEntries(Object.entries(taken).map(([browserName, scenarios]) =>
  [browserName, Object.fromEntries(Object.entries(scenarios).sort(([a], [b]) => (a < b ? -1 : 1)).map(([scenario, all]) => [scenario, Math.round(middle(all))]))]))
writeFileSync(new URL('browser/times.json', import.meta.url), `${JSON.stringify(times, null, 1)}\n`)
console.log(Object.entries(times).map(([browserName, scenarios]) => `${browserName}: ${Object.keys(scenarios).length} scenarios`).join(', '))
