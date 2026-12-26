#!/usr/bin/env node
// Drives the built app in real browsers against a throwaway Matrix server, with another
// Matrix client on the far end, so encryption is tested for real rather than mocked.
//   node scripts/browser-test.mjs [chromium|webkit]... [--only <scenario>]... [--part 1/2] [--shots <dir>] [--second-try]
// A scenario is a file scripts/browser/<name>.scenario.mjs that exports `run`, and `prepare` if it
// has to change the browser before the page opens. Each gets its own people, room and page.
// `--second-try` is for GitHub, where a test that fails by chance costs a round of all checks: one scenario may
// fail once, and then GitHub shows a warning. Here a failure stays one, so that somebody looks for its cause.
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseArgs} from 'node:util'
import * as playwright from 'playwright'
import {runCrowd, withSecondTry} from './crowd.mjs'
import {startHomeserver} from './homeserver.mjs'
import {setUp} from './browser/fixture.mjs'

const {values: {only, part, shots, 'second-try': mayTryAgain}, positionals} = parseArgs({allowPositionals: true, options: {
  only: {type: 'string', multiple: true}, part: {type: 'string', default: '1/1'}, shots: {type: 'string'}, 'second-try': {type: 'boolean'},
}})
const browserNames = positionals.length ? positionals : ['chromium', 'webkit']
const all = readdirSync(new URL('browser/', import.meta.url)).flatMap(file => /^(.+)\.scenario\.mjs$/.exec(file)?.[1] ?? [])
const unknown = only?.find(name => !all.includes(name))
if (unknown) throw new Error(`There is no scenario called ${unknown}.`)
const [nth, parts] = part.split('/').map(Number)

// The longest first, so they aren't left for the end, nor all in one part.
const LONGEST = ['recovery-unfinished', 'replies', 'message-actions', 'reading', 'core', 'search']
const wanted = (only ?? all).sort((a, b) => LONGEST.indexOf(b) - LONGEST.indexOf(a))
  .flatMap(scenario => browserNames.map(browserName => ({browserName, scenario})))
  .filter((_, i) => i % parts === nth - 1)
if (!wanted.length) throw new Error('That’s nothing to test.')

// The SDK also logs through a global logger that ignores the one it's given.
for (const method of ['log', 'debug', 'info', 'warn', 'trace']) {
  const original = console[method]
  console[method] = (...args) => typeof args[0] === 'string' && /^(\[(chromium|webkit)\]|browser-test:)/.test(args[0]) && original(...args)
}

// A homeserver is one process that uses one processor, which a few scenarios keep busy.
const PER_HOMESERVER = 3
const homeservers = new Set()
const withHomeserver = async (use, {isAgain = false} = {}) => {
  // On the one from the first try, its people are there already.
  let homeserver = isAgain ? null : [...homeservers].find(({users}) => users < PER_HOMESERVER)
  if (!homeserver) {
    homeservers.add(homeserver = {users: 0, started: startHomeserver()})
    homeserver.started.catch(() => homeservers.delete(homeserver)) // or all others would get it too
  }
  homeserver.users++
  try {
    return await use(await homeserver.started)
  } finally {
    homeserver.users--
  }
}

// A browser for each scenario: when WebKit's storage fails, it fails for every page of that browser.
// WebKit gets a profile on disk, as the installed app has. Without one it's a private window, which has
// no file storage, so that nobody would see whether the search index gets erased.
const contexts = new Set()
const openBrowser = (browserName, profile) => async options => {
  const context = browserName === 'webkit' ? await playwright.webkit.launchPersistentContext(profile, options)
    : await (await playwright[browserName].launch(process.env.REAL_SPEECH ? {channel: browserName} : {})).newContext(options) // the usual one has no graphics chip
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

const attempt = async ({browserName, scenario}, homeserver) => {
  const started = performance.now()
  const {run, prepare} = await import(`./browser/${scenario}.scenario.mjs`)
  const profile = mkdtempSync(join(tmpdir(), 'achat-profile-'))
  const world = await setUp({openBrowser: openBrowser(browserName, profile), browserName, scenario, homeserver: homeserver.url, shots,
    prepare: context => prepare?.(context, {browserName})})
  try {
    await inTime(run(world))
    assert.deepEqual(world.problems, [])
    console.log(`browser-test: ${browserName} ${scenario} passed (${((performance.now() - started) / 1000).toFixed(1)}s)`)
    return true
  } catch (error) {
    console.error(`[${browserName}] ${scenario} FAILED`, error, `\nThe page said:\n${await world.describe()}`)
    await world.shot('failure')?.catch(() => {})
    return false
  } finally {
    await world.finish()
    await closeBrowser(world.context)
    rmSync(profile, {recursive: true, force: true})
  }
}

const test = (which, options) => withHomeserver(homeserver => inTime(attempt(which, homeserver), LIMIT_S + 60), options).catch(error => {
  console.error('browser-test: a scenario could not start', error)
  return false
})
const warn = ({browserName, scenario}) => process.stdout.write(`::warning title=Passed only on a second try::${browserName} ${scenario}. The log of this job says how it failed first.\n`)
const testAll = mayTryAgain ? withSecondTry(test, warn) : test
const results = await runCrowd(wanted.map(which => () => testAll(which)))
await inTime(stop(), 10).catch(console.error) // a browser that doesn't close ends with us
const passed = results.length === wanted.length && results.every(Boolean)
console.log(passed ? 'browser-test: PASS' : 'browser-test: FAIL')
process.exit(passed ? 0 : 1)
