// @vitest-environment node
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {logOf, planFor} from './whole-round.mjs'

/** In the place of pnpm and node. Notes each call, and writes the report that `reports` has for it, by what comes after the script's name. */
const STAND_IN = `#!${process.execPath}
const {appendFileSync, readFileSync, writeFileSync} = require('node:fs')
const {basename} = require('node:path')
const [args, here] = [[basename(process.argv[1]), ...process.argv.slice(2)].join(' '), __dirname]
appendFileSync(here + '/calls', args.replace(/\\S+(?=\\/part-)/, '') + (process.env.LATE ? ' LATE' : '') + '\\n')
const {reports, hangs, fails} = JSON.parse(readFileSync(here + '/plan.json', 'utf8'))
if (args === hangs) setTimeout(() => {}, 4000)
else if (args === fails) process.exit(1)
else if (process.env.BROWSER_REPORT) {
  const browserName = args.split(' ')[2]
  const seed = process.env.LATE ? Number(process.env.LATE) : null
  const key = browserName + (args.includes('--again') ? ' again' : '') + (seed === null ? '' : ' late')
  const runs = (reports[key] ?? [['core', null]]).map(([scenario, failed]) => ({browserName, scenario, seed, failed}))
  for (const {scenario, failed} of runs) console.log(failed ? '[' + browserName + '] ' + scenario + ' FAILED Error: ' + failed + '\\n  0.4 s the page asked' : 'browser-test: ' + browserName + ' ' + scenario + ' passed (1s)')
  writeFileSync(process.env.BROWSER_REPORT, JSON.stringify({isOver: true, runs}))
  process.exit(runs.some(({failed}) => failed) ? 1 : 0)
}
`
const prepare = plan => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-whole-round-'))
  onTestFinished(() => rmSync(folder, {recursive: true, force: true}))
  const bin = join(folder, 'bin')
  mkdirSync(bin)
  for (const name of ['pnpm', 'node']) writeFileSync(join(bin, name), STAND_IN, {mode: 0o755})
  writeFileSync(join(bin, 'plan.json'), JSON.stringify({reports: {}, ...plan}))
  const round = join(folder, 'round')
  // Never without the stand-ins: that would be a real round.
  const call = (...args) => spawnSync(process.execPath, ['scripts/whole-round.mjs', round, ...args], {encoding: 'utf8', env: {...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_1'}})
  return {
    round, call,
    ask: wait => {
      const {status, stdout} = call('--wait', String(wait))
      return {status, says: stdout.trim(), last: stdout.trim().split('\n').at(-1)}
    },
    calls: () => readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n'),
  }
}
const PREPARES = ['pnpm install --frozen-lockfile', 'pnpm engine:fetch', 'pnpm build']
const TEST = 'node scripts/browser-test.mjs'

it('does both browsers and one with answers held back, and says that all is well', () => {
  const {ask, calls} = prepare()
  expect(ask(1)).toMatchObject({status: 0, last: 'round: PASS', says: expect.stringContaining('All 3 runs passed.')})
  expect(calls()).toEqual([...PREPARES, `${TEST} chromium`, `${TEST} webkit`, expect.stringMatching(/^node scripts\/browser-test\.mjs (chromium|webkit) LATE$/)])
})

it('tries what failed again, and leaves what the issues are to say, with the log, for who sees only them', () => {
  const {ask, calls, round} = prepare({reports: {webkit: [['core', null], ['pins', 'no news']], 'webkit again': [['pins', 'no'], ['pins', null], ['pins', null]]}})
  const {status, last, says} = ask(1)
  expect([status, last]).toEqual([0, 'round: FAIL'])
  expect(says).toContain(`node scripts/test-issues.mjs ${round}/finds https://claude.ai/code/session_1 --browser`)
  expect(calls()).toContain(`${TEST} webkit --again /part-1.json`)
  const finds = JSON.parse(readFileSync(join(round, 'finds', 'finds.json'), 'utf8'))
  expect(finds.map(({name}) => name)).toEqual(['pins'])
  for (const words of ['Failed 1 of 3 times again', '0.4 s the page asked', /On [0-9a-f]{40}\./]) expect(finds[0].text).toMatch(words)
})

it('goes on by itself, and says how far it is each time that it’s asked', () => {
  const {ask, call, calls, round} = prepare({hangs: `${TEST} webkit`})
  expect(ask(0.02).last).toMatch(/^round: STILL RUNNING/)
  while (!calls().includes(`${TEST} webkit`)) ask(0.002)
  expect(ask(0)).toMatchObject({status: 0, says: expect.stringMatching(/chromium: 1 of \d+ tests done, none failed\n/)})
  process.kill(JSON.parse(readFileSync(join(round, 'round.json'), 'utf8')).pid, 'SIGKILL')
  expect(ask(1)).toMatchObject({status: 1, last: expect.stringMatching(/^round: BROKE OFF/)})
  const again = call('--go')
  expect([again.status, again.stderr], 'never twice in one folder').toEqual([1, expect.stringContaining('EEXIST')])
  expect(calls()).toEqual([...PREPARES, `${TEST} chromium`, `${TEST} webkit`])
})

it('says so in an issue if nothing could be tested', () => {
  const {ask, calls, round} = prepare({fails: 'pnpm build'})
  expect(ask(1)).toMatchObject({status: 0, last: 'round: FAIL'})
  expect(calls()).toEqual(PREPARES)
  expect(JSON.parse(readFileSync(join(round, 'finds', 'finds.json'), 'utf8'))).toEqual([{name: 'Browser round', text: expect.stringContaining('`pnpm build` failed')}])
})

it('holds answers back in the other browser two hours later, and in another way each time', () => {
  const at = time => planFor(new Date(time)).at(-1)
  expect([at('2027-01-02T04:20:00Z'), at('2027-01-02T06:21:00Z')].map(({browserName}) => browserName).sort()).toEqual(['chromium', 'webkit'])
  expect(at('2027-01-02T04:20:00Z').seed).toBe(10204)
  expect(planFor(new Date()).slice(0, 2)).toEqual([{browserName: 'chromium', seed: null}, {browserName: 'webkit', seed: null}])
})

it('finds in a log what is about one run that failed, and nothing of the others', () => {
  const log = '[webkit] pins: a step\n[webkit] pins FAILED Error: no\n  at x\nWhat happened, by seconds:\n 1 s y\n[webkit] pins with LATE=7 FAILED Error: late\n z\nbrowser-test: webkit core passed (1s)\n'
  expect(logOf(log, {browserName: 'webkit', scenario: 'pins', seed: null})).toBe('[webkit] pins FAILED Error: no\n  at x\nWhat happened, by seconds:\n 1 s y')
  expect(logOf(log, {browserName: 'webkit', scenario: 'pins', seed: 7})).toBe('[webkit] pins with LATE=7 FAILED Error: late\n z')
  expect(logOf(log, {browserName: 'chromium', scenario: 'pins', seed: null})).toBeNull()
  expect(logOf('[webkit] pins could not start Error: no\n at x\n', {browserName: 'webkit', scenario: 'pins', seed: null})).toBe('[webkit] pins could not start Error: no\n at x')
  expect(logOf(`[webkit] pins FAILED ${'x'.repeat(20_000)}the end`, {browserName: 'webkit', scenario: 'pins', seed: null})).toMatch(/^….{5000,8000}the end$/)
})
