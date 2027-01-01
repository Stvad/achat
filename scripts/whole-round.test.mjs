// @vitest-environment node
import {execFileSync, spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {readRounds, showRounds} from './rounds.mjs'
import {logOf, planFor} from './whole-round.mjs'

/** In the place of pnpm and node. Notes each call, and writes the report that `reports` has for it, by what comes after the script's name. */
const STAND_IN = `#!${process.execPath}
const {appendFileSync, readFileSync, writeFileSync} = require('node:fs')
const {basename} = require('node:path')
const [args, here] = [[basename(process.argv[1]), ...process.argv.slice(2)].join(' '), __dirname]
appendFileSync(here + '/calls', args.replace(/\\S+(?=\\/part-)/, '') + (process.env.LATE ? ' LATE' : '') + (process.env.CI ? '' : ' without CI') + '\\n')
const {reports, hangs, fails} = JSON.parse(readFileSync(here + '/plan.json', 'utf8'))
if (args === hangs && !process.env.LATE) process.on('SIGTERM', () => {}) && setTimeout(() => {}, 20_000)
else if (args === fails) {
  console.log('no space left')
  process.exit(1)
}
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
/** In the place of gh: one issue, whose text is in a file, or that refuses everything. */
const GH_STAND_IN = `#!${process.execPath}
const {existsSync, readFileSync, writeFileSync} = require('node:fs')
if (existsSync(__dirname + '/refuses')) process.exit(1)
if (process.argv.includes('PATCH')) writeFileSync(__dirname + '/record', readFileSync(0))
else if (existsSync(__dirname + '/record')) process.stdout.write(readFileSync(__dirname + '/record'))
`
/** Has a file be empty for a moment before what's written is in it, as it can be for whoever looks just then. */
const SLOW_WRITES = `import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
const {writeFileSync} = fs
fs.writeFileSync = (path, text, options) => {
  if (!String(path).includes('round.json')) return writeFileSync(path, text, options)
  writeFileSync(path, '', options)
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
  writeFileSync(path, text)
}
syncBuiltinESMExports()
`
const prepare = (plan, env = {}) => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-whole-round-'))
  onTestFinished(() => rmSync(folder, {recursive: true, force: true}))
  const bin = join(folder, 'bin')
  mkdirSync(bin)
  for (const name of ['pnpm', 'node']) writeFileSync(join(bin, name), STAND_IN, {mode: 0o755})
  writeFileSync(join(bin, 'gh'), GH_STAND_IN, {mode: 0o755})
  writeFileSync(join(bin, 'plan.json'), JSON.stringify({reports: {}, ...plan}))
  const round = join(folder, 'round')
  // Never without the stand-ins: that would be a real round.
  const call = (...args) => spawnSync(process.execPath, ['scripts/whole-round.mjs', round, ...args], {encoding: 'utf8', env: {...process.env, PATH: `${bin}:${process.env.PATH}`, CI: '', LATE: '3', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_1', ...env}})
  return {
    bin, round, call,
    written: () => readRounds(readFileSync(join(bin, 'record'), 'utf8')),
    ask: (wait, ...more) => {
      const {status, stdout, stderr} = call('--wait', String(wait), ...more)
      if (status !== 0) throw new Error(`It ended with ${status}, and said:\n${stdout}\n${stderr}`)
      return {status, says: stdout.trim(), last: stdout.trim().split('\n').at(-1)}
    },
    calls: () => readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n'),
  }
}
const PREPARES = ['pnpm install --frozen-lockfile', 'pnpm engine:fetch', 'pnpm build', 'pnpm exec playwright install chromium webkit']
const TEST = 'node scripts/browser-test.mjs'

it('does both browsers and one with answers held back, and says that all is well', () => {
  const {ask, calls} = prepare()
  expect(ask(1)).toMatchObject({status: 0, last: 'round: PASS', says: expect.stringContaining('All 3 runs passed.')})
  expect(calls()).toEqual([...PREPARES, `${TEST} chromium`, `${TEST} webkit`, expect.stringMatching(/^node scripts\/browser-test\.mjs (chromium|webkit) LATE$/)])
})

it('tries what failed again, and leaves what the issues are to say, with the log, for who sees only them', () => {
  const {ask, calls, round, written} = prepare({reports: {webkit: [['core', null], ['pins', 'no news']], 'webkit again': [['pins', 'no'], ['pins', null], ['pins', null]]}})
  const {status, last, says} = ask(1)
  expect([status, last]).toEqual([0, 'round: FAIL'])
  expect(says).toContain(`node scripts/test-issues.mjs ${round}/finds https://claude.ai/code/session_1 --browser`)
  expect(calls()).toContain(`${TEST} webkit --again /part-1.json`)
  const finds = JSON.parse(readFileSync(join(round, 'finds', 'finds.json'), 'utf8'))
  expect(finds.map(({name}) => name)).toEqual(['pins'])
  expect(written()).toMatchObject([{isWhole: true, failed: ['pins']}])
  for (const words of ['Failed 1 of 3 times again', '0.4 s the page asked', /On [0-9a-f]{40}\./]) expect(finds[0].text).toMatch(words)
})

it('begins also where somebody looks while the first file is being written', () => {
  const {ask} = prepare({}, {NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(SLOW_WRITES)}`})
  expect(ask(1).last).toBe('round: PASS')
})

it('writes down how it went, once, also if all is well, and tries again if GitHub refused', () => {
  const {ask, bin, written} = prepare()
  writeFileSync(join(bin, 'refuses'), '')
  expect(ask(1)).toMatchObject({status: 0, last: 'round: PASS', says: expect.stringContaining('couldn’t be written down')})
  rmSync(join(bin, 'refuses'))
  for (let i = 0; i < 2; i++) expect(ask(0).says).not.toContain('couldn’t')
  expect(written()).toEqual([{commit: expect.stringMatching(/^[0-9a-f]{40}$/), at: expect.any(String), isWhole: true, failed: []}])
})

it('says what came since the last round in which a test didn’t fail', () => {
  const {ask, bin, round} = prepare({reports: {webkit: [['pins', 'no news']]}})
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim()
  writeFileSync(join(bin, 'record'), showRounds([{commit, at: '2027-01-02T10:00:00Z', isWhole: true, failed: []}]))
  expect(ask(1).last).toBe('round: FAIL')
  expect(JSON.parse(readFileSync(join(round, 'finds', 'finds.json'), 'utf8'))[0].text).toContain(`since the last round in which it didn’t fail, on ${commit}`)
})

it('leaves a round on somebody’s own computer out of it', () => {
  const {ask, bin} = prepare({}, {CLAUDE_CODE_REMOTE_SESSION_ID: ''})
  expect(ask(1).last).toBe('round: PASS')
  expect(existsSync(join(bin, 'record'))).toBe(false)
})

it('goes on by itself, says how far it is each time that it’s asked, and what it had found if something ends it', () => {
  const {ask, call, calls, round} = prepare({hangs: `${TEST} webkit`, reports: {chromium: [['pins', 'no news']]}})
  expect(ask(0.02).last).toMatch(/^round: STILL RUNNING/)
  for (let i = 0; i < 50 && !calls().includes(`${TEST} webkit`); i++) ask(0.002)
  expect(ask(0)).toMatchObject({status: 0, says: expect.stringMatching(/chromium: 1 of \d+ tests done, failed: pins\n/)})
  const again = call('--go')
  expect([again.status, again.stderr], 'never twice in one folder').toEqual([1, expect.stringContaining('EEXIST')])
  process.kill(JSON.parse(readFileSync(join(round, 'round.json'), 'utf8')).pid, 'SIGKILL')
  expect(ask(1)).toMatchObject({status: 0, last: 'round: BROKE OFF', says: expect.stringContaining('test-issues.mjs')})
  expect(JSON.parse(readFileSync(join(round, 'finds', 'finds.json'), 'utf8')).map(({name}) => name)).toEqual(['pins', 'Browser round'])
  expect(calls()).toEqual([...PREPARES, `${TEST} chromium`, `${TEST} chromium --again /part-0.json`, `${TEST} webkit`])
})

it('ends a part that takes too long, whatever it does about that, and goes on with the next', () => {
  const {ask, calls, round} = prepare({hangs: `${TEST} webkit`})
  // Three seconds, by when the others have to be through, on a busy computer too.
  expect(ask(0.3, '--limit', '0.05'), 'before it would have ended by itself').toMatchObject({last: 'round: FAIL', says: expect.stringContaining('Parts that ended before they were through: 1.')})
  expect(calls().at(-1)).toMatch(/LATE$/)
  expect(JSON.parse(readFileSync(join(round, 'finds', 'finds.json'), 'utf8'))).toMatchObject([{name: 'Browser round'}])
})

it('says so in an issue if nothing could be tested, with the log', () => {
  const {ask, calls, round} = prepare({fails: 'pnpm build'})
  expect(ask(1)).toMatchObject({status: 0, last: 'round: FAIL'})
  expect(calls()).toEqual(PREPARES.slice(0, 3))
  const [{name, text}, ...others] = JSON.parse(readFileSync(join(round, 'finds', 'finds.json'), 'utf8'))
  expect([name, others]).toEqual(['Browser round', []])
  for (const words of ['`pnpm build` failed', 'no space left', /On [0-9a-f]{40}\./]) expect(text).toMatch(words)
})

it('doesn’t take the round of another commit for this one', () => {
  const {call, round} = prepare()
  mkdirSync(round)
  writeFileSync(join(round, 'round.json'), JSON.stringify({commit: 'another', ended: 'PASS', plan: []}))
  expect(call()).toMatchObject({status: 1, stdout: '', stderr: expect.stringContaining('the round of another commit')})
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
