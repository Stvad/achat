#!/usr/bin/env node
// Drives the built app in real browsers against a throwaway Matrix server, with another
// Matrix client on the far end, so encryption is tested for real rather than mocked.
//   node scripts/browser-test.mjs [chromium|webkit]... [--only <scenario>] [--shots <dir>]
// A scenario is a file scripts/browser/<name>.scenario.mjs that exports `run`, and `prepare` if it
// has to change the browser before the page opens. Each gets its own people, room and page.
import assert from 'node:assert/strict'
import {readdirSync} from 'node:fs'
import {parseArgs} from 'node:util'
import * as playwright from 'playwright'
import {startHomeserver} from './homeserver.mjs'
import {setUp} from './browser/fixture.mjs'

const [AT_ONCE, LIMIT_S] = process.env.CI ? [2, 480] : [4, 150]
const {values: {only, shots}, positionals} = parseArgs({allowPositionals: true, options: {shots: {type: 'string'}, only: {type: 'string'}}})
const browserNames = positionals.length ? positionals : ['chromium', 'webkit']
const scenarios = readdirSync(new URL('browser/', import.meta.url)).flatMap(file => /^(.+)\.scenario\.mjs$/.exec(file)?.[1] ?? [])
  .filter(name => !only || name === only)
if (!scenarios.length) throw new Error(`There is no scenario called ${only}.`)

// The SDK also logs through a global logger that ignores the one it's given.
for (const method of ['log', 'debug', 'info', 'warn', 'trace']) {
  const original = console[method]
  console[method] = (...args) => typeof args[0] === 'string' && /^(\[(chromium|webkit)\]|browser-test:)/.test(args[0]) && original(...args)
}

const homeserver = await startHomeserver()
// A browser for each scenario: when WebKit's storage fails, it fails for every page of that browser.
const browsers = new Set()
const stop = async () => {
  await Promise.all([...browsers].map(browser => browser.close()))
  homeserver.stop()
}
setTimeout(() => {
  console.log(`browser-test: FAIL (took over ${LIMIT_S}s)`)
  void stop().finally(() => process.exit(1))
}, LIMIT_S * 1000).unref()

const attempt = async ({browserName, scenario}) => {
  const {run, prepare} = await import(`./browser/${scenario}.scenario.mjs`)
  const browser = await playwright[browserName].launch(process.env.REAL_SPEECH ? {channel: browserName} : {}) // the usual one has no graphics chip
  browsers.add(browser)
  const world = await setUp({browser, browserName, scenario, homeserver: homeserver.url, shots,
    prepare: context => prepare?.(context, {browserName})})
  try {
    await run(world)
    assert.deepEqual(world.problems, [])
    return true
  } catch (error) {
    console.error(`[${browserName}] ${scenario} FAILED`, error, `\nThe page said:\n${await world.describe()}`)
    await world.shot('failure')?.catch(() => {})
    return false
  } finally {
    await world.finish()
    browsers.delete(browser)
    await browser.close()
  }
}

// The longest first, so they aren't left for the end.
const LONGEST = ['replies', 'reading', 'core']
const queue = scenarios.sort((a, b) => LONGEST.indexOf(b) - LONGEST.indexOf(a)).flatMap(scenario => browserNames.map(browserName => ({browserName, scenario})))
const results = []
await Promise.all(Array.from({length: AT_ONCE}, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    results.push(await attempt(next).catch(error => {
      console.error('browser-test: a scenario could not start', error)
      return false
    }))
  }
}))
await stop()
const passed = results.every(Boolean)
console.log(passed ? 'browser-test: PASS' : 'browser-test: FAIL')
process.exit(passed ? 0 : 1)
