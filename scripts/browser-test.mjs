#!/usr/bin/env node
// Drives the built app in real browsers against a throwaway Matrix server, with another
// Matrix client on the far end, so encryption is tested for real rather than mocked.
//   node scripts/browser-test.mjs [chromium|webkit]... [--only <scenario>]... [--part 1/2] [--times <n>] [--since <commit>] [--again <report>] [--shots <dir>]
// A scenario is a file scripts/browser/<name>.scenario.mjs that exports `run`, and `prepare` if it
// has to change the browser before the page opens. Each gets its own people, room and page. With `channel`
// it gets another kind of Chromium: the usual one refuses all notifications, for example. With `browsers` it runs only in those. With `settings` it gets a
// Matrix server of its own that has these, too. `failsLate` is the issue about a fault of achat that makes it fail with
// LATE: then it's left out there, unless it's named with `--only`. `everyFewHours` says why it's enough that it runs in each round on `main`: with
// `--since`, a commit that was checked, it's left out unless what changed since then may touch what it's about (scripts/browser/selection.mjs).
// With LATE=<seed> requests and answers are held back by chance, the same way for the same seed. `--times` goes on from there.
// With TOUCHED, which code of achat's each one ran in Chromium is written into that folder (scripts/browser-touched.mjs).
// With BROWSER_REPORT, how each run went is written to that file, and whether that's all of them. `--again` runs those three more times that failed in such a report (scripts/browser-round.mjs).
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseArgs} from 'node:util'
import * as playwright from 'playwright'
import {runCrowd} from './crowd.mjs'
import {startHomeserver} from './homeserver.mjs'
import {PATIENCE, setUp} from './browser/fixture.mjs'
import {withLateness} from './browser/lateness.mjs'
import {browsersOf, partOf} from './browser/parts.mjs'
import {readChanges, usedBy, whyRare, whyRun} from './browser/selection.mjs'
import tookBefore from './browser/times.json' with {type: 'json'}
import {startTimeline} from './browser/timeline.mjs'
import touched from './browser/touched.json' with {type: 'json'}
import {RECORDED_WITH, startRecording} from './browser/touched.mjs'

const {values: {only, part, times, since, again, shots}, positionals} = parseArgs({allowPositionals: true, options: {
  only: {type: 'string', multiple: true}, part: {type: 'string', default: '1/1'}, times: {type: 'string', default: '1'}, since: {type: 'string'}, again: {type: 'string'}, shots: {type: 'string'},
}})
const browserNames = positionals.length ? positionals : ['chromium', 'webkit']
const all = readdirSync(new URL('browser/', import.meta.url)).flatMap(file => /^(.+)\.scenario\.mjs$/.exec(file)?.[1] ?? [])
/** Only for `pnpm test:stored-login`, which builds achat with two engines first. */
const APART = ['stored-login']
const unknown = only?.find(name => !all.includes(name))
if (unknown) throw new Error(`There is no scenario called ${unknown}.`)
if (process.env.LATE && !/^\d+$/.test(process.env.LATE)) throw new Error('LATE is a number.')

/** Fails if there's no such commit here: other machines may have it, and each has to choose the same. */
const git = (...args) => execFileSync('git', args, {encoding: 'utf8', maxBuffer: 2 ** 28})
const neededSince = (commit, names) => {
  const read = path => (statSync(path, {throwIfNoEntry: false})?.isFile() ? readFileSync(path, 'utf8') : null)
  const rare = names.filter(name => whyRare(read(`scripts/browser/${name}.scenario.mjs`)))
  const usedByScenario = new Map(rare.map(name => [name, usedBy(`scripts/browser/${name}.scenario.mjs`, read)]))
  const everywhere = new Set(['scripts/browser-test.mjs', 'vite.config.ts'].flatMap(file => [...usedBy(file, read)]))
  const why = whyRun({
    rare, everywhere, uses: name => usedByScenario.get(name), touched,
    changed: readChanges(git('diff', '--name-status', '--no-renames', '-z', commit, 'HEAD')),
    now: Number(git('log', '-1', '--format=%ct', 'HEAD')) * 1000,
  })
  for (const [name, reason] of why) console.log(`browser-test: ${name} runs for this change: ${reason}`)
  const left = rare.filter(name => !why.has(name))
  if (left.length) console.log(`browser-test: left to the next round on main, because this change doesn’t touch what they’re about: ${left.join(', ')}`)
  return names.filter(name => !left.includes(name))
}
const usualNames = all.filter(name => !APART.includes(name))
const chosen = only ?? (since ? neededSince(since, usualNames) : usualNames)

const browsersFor = scenario => browsersOf(readFileSync(new URL(`browser/${scenario}.scenario.mjs`, import.meta.url), 'utf8'))
const usual = () => partOf(chosen
  .flatMap(scenario => browserNames.filter(name => browsersFor(scenario).includes(name)).map(browserName => ({browserName, scenario})))
  .flatMap(which => Array.from({length: Number(times)}, (_, time) => ({...which, seed: process.env.LATE ? Number(process.env.LATE) + time : null}))), part, tookBefore)
/** None if there's no report: then that run hasn't got as far. */
const failedIn = report => (existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')).runs : []).filter(({failed}) => failed !== null)
  .flatMap(({browserName, scenario, seed}) => Array.from({length: 3}, () => ({browserName, scenario, seed})))
const wanted = again ? failedIn(again) : usual()
if (!wanted.length) throw new Error('That’s nothing to test.')

// The SDK also logs through a global logger that ignores the one it's given.
for (const method of ['log', 'debug', 'info', 'warn', 'trace']) {
  const original = console[method]
  console[method] = (...args) => typeof args[0] === 'string' && /^(\[(chromium|webkit)\]|browser-test:)/.test(args[0]) && original(...args)
}

// A homeserver is one process that uses one processor, which a few scenarios keep busy.
const PER_HOMESERVER = 3
const homeservers = new Set()
/** A scenario's people have the same names each time, so it gets each server only once. */
const withHomeserver = async (what, settings, use) => {
  let homeserver = [...homeservers].find(each => each.settings === settings && each.users < PER_HOMESERVER && !each.had.has(what))
  if (!homeserver) {
    homeservers.add(homeserver = {settings, users: 0, had: new Set(), started: startHomeserver(settings)})
    homeserver.started.catch(() => homeservers.delete(homeserver)) // or all others would get it too
  }
  homeserver.users++
  homeserver.had.add(what)
  try {
    return await use(await homeserver.started)
  } finally {
    homeserver.users--
    if ((times > 1 || again) && !homeserver.users && homeservers.delete(homeserver)) await homeserver.started.then(({stop}) => stop(), () => {})
  }
}

// A browser for each scenario: when WebKit's storage fails, it fails for every page of that browser.
// WebKit gets a profile on disk, as the installed app has. Without one it's a private window, which has
// no file storage, so that nobody would see whether the search index gets erased.
const contexts = new Set()
const openBrowser = (browserName, profile, channel) => async options => {
  const context = browserName === 'webkit' ? await playwright.webkit.launchPersistentContext(profile, options)
    : await (await playwright[browserName].launch({channel: process.env.REAL_SPEECH ? browserName : channel, ...(process.env.TOUCHED && {args: RECORDED_WITH})})).newContext(options) // the usual one has no graphics chip
  contexts.add(context)
  return context
}
const closeBrowser = async context => {
  await context.close()
  await context.browser()?.close()
  contexts.delete(context)
}
const stop = async () => {
  await Promise.all([...contexts].map(closeBrowser))
  await Promise.allSettled([...homeservers].map(async ({started}) => (await started).stop()))
}

// For each scenario and not for all, or it would have to grow with every new one.
const LIMIT_S = 240
const inTime = (work, seconds = LIMIT_S) => Promise.race([work, sleep(seconds * 1000).then(() => { throw new Error(`It took over ${seconds}s.`) })])

/** More than the longest that a test usually waits for something. */
const SHOWN_MS = 15_000 * PATIENCE + 10_000
const seeded = seed => seed === null ? '' : ` with LATE=${seed}`
const messageOf = error => String(error?.message ?? error)
/** Gives what failed, or null. */
const attempt = async ({browserName, scenario, seed}, homeserver, timeline) => {
  const started = performance.now()
  const {run, prepare, channel} = await import(`./browser/${scenario}.scenario.mjs`)
  const profile = mkdtempSync(join(tmpdir(), 'achat-profile-'))
  const recording = process.env.TOUCHED && browserName === 'chromium' ? startRecording() : null
  const world = await setUp({openBrowser: openBrowser(browserName, profile, channel), browserName, scenario, homeserver: homeserver.url, shots,
    prepare: async context => { recording?.watch(context); await prepare?.(context, {browserName}) }})
  try {
    await inTime(run(world))
    assert.deepEqual(world.problems, [], `The page had problems: ${world.problems.join('; ')}`)
    if (recording) {
      const {ran, problem} = await recording.read()
      if (problem) console.log(`browser-test: ${scenario} isn’t recorded, so it will always run: ${problem}`)
      else writeFileSync(join(process.env.TOUCHED, `${scenario}.json`), JSON.stringify(ran))
    }
    console.log(`browser-test: ${browserName} ${scenario}${seeded(seed)} passed (${((performance.now() - started) / 1000).toFixed(1)}s)`)
    return null
  } catch (error) {
    timeline.note('test', `failed: ${messageOf(error)}`)
    console.error(`[${browserName}] ${scenario}${seeded(seed)} FAILED`, error, `\nThe page said:\n${await world.describe()}\nWhat happened, by seconds:\n${timeline.read(SHOWN_MS)}`)
    await world.shot('failure')?.catch(() => {})
    return messageOf(error)
  } finally {
    await world.finish()
    await closeBrowser(world.context)
    rmSync(profile, {recursive: true, force: true})
  }
}

const tryOne = async which => {
  const timeline = startTimeline()
  const {browserName, scenario, seed} = which
  const late = work => seed === null ? work() : withLateness(`${seed} ${browserName} ${scenario}`, timeline.note, work)
  try {
    const {settings} = await import(`./browser/${scenario}.scenario.mjs`)
    return await withHomeserver(`${browserName} ${scenario}`, settings, homeserver => inTime(timeline.during(() => late(() => attempt(which, homeserver, timeline))), LIMIT_S + 60))
  } catch (error) {
    console.error(`[${browserName}] ${scenario}${seeded(seed)} could not start`, error, `\nWhat happened, by seconds:\n${timeline.read(SHOWN_MS)}`)
    return messageOf(error)
  }
}
/** Whoever names a scenario wants to see it, also if it's known to fail. */
const whyLeftOut = async ({scenario, seed}) => (seed === null || only ? undefined : (await import(`./browser/${scenario}.scenario.mjs`).catch(() => ({}))).failsLate) // one that can't be loaded fails when it's tried
const goThrough = async which => {
  const leftOut = await whyLeftOut(which)
  if (!leftOut) return {...which, failed: await tryOne(which)}
  console.log(`browser-test: ${which.browserName} ${which.scenario} is left out with LATE, because of ${leftOut}`)
  return {...which, failed: null, leftOut}
}
const runs = []
/** After each one, because whoever ended this from outside would lose them all otherwise. */
const report = isOver => process.env.BROWSER_REPORT && writeFileSync(process.env.BROWSER_REPORT, JSON.stringify({isOver, runs}))
const results = await runCrowd(wanted.map(which => async () => {
  const run = await goThrough(which)
  runs.push(run)
  report(false)
  return run
}))
report(true)
await inTime(stop(), 10).catch(console.error) // a browser that doesn't close ends with us
const passed = results.length === wanted.length && results.every(({failed}) => failed === null)
console.log(passed ? 'browser-test: PASS' : 'browser-test: FAIL')
process.exit(passed ? 0 : 1)
