#!/usr/bin/env node
// A whole round of the browser tests on one machine, for the session that does it every two hours (docs/browser-rounds.md):
//   node scripts/whole-round.mjs <folder outside of the repository> [--wait <minutes>]
// The first time, this starts the round, which goes on by itself, because a command of a session may take ten minutes at most. Each time it waits
// until the round is over, nine minutes if nothing else is said, and says how far it is. Nothing here needs what `pnpm install` brings.
import {execFileSync, spawn} from 'node:child_process'
import {closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseArgs} from 'node:util'
import {findsOf, readReport, show, sumUp} from './browser-round.mjs'

const PREPARE = [['pnpm', 'install', '--frozen-lockfile'], ['pnpm', 'engine:fetch'], ['pnpm', 'build']]
const TEST = ['node', 'scripts/browser-test.mjs'] // without pnpm, which gives what it runs a process group of its own, so that the limit wouldn't end it
/** Far longer than it takes, so that one that's stuck doesn't keep the others from running. */
const LIMIT_MS = 60 * 60_000
const LOOK_MS = 250

/** As they are in both browsers, and in one of them also with answers held back: in turns, and in another way each time. */
export const planFor = now => {
  const isEven = Math.floor(now.getTime() / 2 / 3_600_000) % 2 === 0
  const [month, day, hour] = [now.getUTCMonth() + 1, now.getUTCDate(), now.getUTCHours()]
  return [{browserName: 'chromium', seed: null}, {browserName: 'webkit', seed: null}, {browserName: isEven ? 'chromium' : 'webkit', seed: (month * 100 + day) * 100 + hour}]
}

/** GitHub takes issues of up to 65536 characters, and the end says the most. */
const MOST_OF_LOG = 7000
/** What a part's log says of a run that failed, or null. */
export const logOf = (log, {browserName, scenario, seed}) => {
  const begins = `\n[${browserName}] ${scenario}${seed === null ? '' : ` with LATE=${seed}`}`
  const from = Math.max(...['FAILED', 'could not start'].map(how => `\n${log}`.indexOf(`${begins} ${how}`)))
  if (from < 0) return null
  const [text] = log.slice(from).split(/\n(?=\[(?:chromium|webkit)\] |browser-test: )/, 1)
  return text.length > MOST_OF_LOG ? `…${text.trimEnd().slice(-MOST_OF_LOG)}` : text.trimEnd()
}

const placesIn = folder => ({
  state: join(folder, 'round.json'), finds: join(folder, 'finds'), summary: join(folder, 'summary.md'),
  reportOf: (i, again = '') => join(folder, `part-${i}${again}.json`), logOf: name => join(folder, `${name}.log`),
})

/** In the background: does it all, and writes down how far it is. */
const goThrough = async folder => {
  const places = placesIn(folder)
  const now = new Date()
  const state = {commit: execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim(), startedAt: now.toISOString(), pid: process.pid, plan: planFor(now)}
  writeFileSync(places.state, JSON.stringify(state), {flag: 'wx'}) // fails if there is one: two at once would write over each other's reports
  const note = more => {
    Object.assign(state, more)
    writeFileSync(`${places.state}.new`, JSON.stringify(state))
    renameSync(`${places.state}.new`, places.state) // or somebody could read half of it
  }
  /** Gives whether it went well. */
  const run = ([command, ...args], log, env = {}) => new Promise(resolve => {
    const output = openSync(log, 'a')
    const child = spawn(command, args, {detached: true, stdio: ['ignore', output, output], env: {...process.env, LATE: '', ...env}})
    const limit = setTimeout(() => process.kill(-child.pid), LIMIT_MS) // with all that it started
    child.on('error', () => resolve(false))
    child.on('close', code => {
      clearTimeout(limit)
      closeSync(output)
      resolve(code === 0)
    })
  })
  const end = (text, finds) => {
    writeFileSync(places.summary, `${text}\n`)
    if (finds.length) {
      mkdirSync(places.finds)
      writeFileSync(join(places.finds, 'finds.json'), JSON.stringify(finds))
    }
    note({now: null, ended: finds.length ? 'FAIL' : 'PASS'})
  }

  for (const command of PREPARE) {
    note({now: command.join(' ')})
    if (await run(command, places.logOf('prepare'))) continue
    const text = `Nothing was tested: \`${command.join(' ')}\` failed on ${state.commit}.`
    return end(text, [{name: 'Browser round', text}])
  }
  for (const [i, {browserName, seed}] of state.plan.entries()) {
    note({now: i})
    const env = {BROWSER_REPORT: places.reportOf(i), ...(seed !== null && {LATE: String(seed)})}
    await run([...TEST, browserName], places.logOf(`part-${i}`), env)
    if (readReport(places.reportOf(i))?.runs.some(({failed}) => failed !== null))
      await run([...TEST, browserName, '--again', places.reportOf(i)], places.logOf(`part-${i}-again`), {...env, BROWSER_REPORT: places.reportOf(i, '-again')})
  }
  const round = sumUp(state.plan.map((_, i) => ({first: readReport(places.reportOf(i)), again: readReport(places.reportOf(i, '-again'))})), state.plan.length)
  const logs = state.plan.map((_, i) => readFileSync(places.logOf(`part-${i}`), 'utf8'))
  end(show(round), findsOf(round, state.commit, run => logs.map(log => logOf(log, run)).find(Boolean)))
}

const isAlive = pid => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
const nameOf = ({browserName, seed}) => `${browserName}${seed === null ? '' : ` with LATE=${seed}`}`
const countTests = () => readdirSync(new URL('browser/', import.meta.url)).filter(file => file.endsWith('.scenario.mjs') && file !== 'stored-login.scenario.mjs').length
const howFar = (state, places) => [
  `On ${state.commit}, since ${state.startedAt}.`,
  ...(typeof state.now === 'string' ? [`${state.now}: going on`] : []),
  ...state.plan.flatMap((part, i) => {
    const report = readReport(places.reportOf(i))
    if (!report) return state.now === i ? [`${nameOf(part)}: has begun`] : []
    const failed = report.runs.filter(run => run.failed !== null).map(({scenario}) => scenario)
    return [`${nameOf(part)}: ${report.runs.length} of ${countTests()} tests done, ${failed.length ? `failed: ${failed.join(', ')}` : 'none failed'}${report.isOver && state.now === i ? '. Now those again' : ''}`]
  }),
].join('\n')

const ask = async (folder, minutes) => {
  const places = placesIn(folder)
  if (!existsSync(places.state)) {
    mkdirSync(folder, {recursive: true})
    const output = openSync(places.logOf('round'), 'a')
    const child = spawn(process.execPath, [import.meta.filename, folder, '--go'], {detached: true, stdio: ['ignore', output, output]})
    while (!existsSync(places.state)) {
      if (child.exitCode !== null) throw new Error(`It couldn’t begin: ${readFileSync(places.logOf('round'), 'utf8')}`)
      await sleep(20)
    }
    child.unref()
  }
  const until = Date.now() + minutes * 60_000
  const read = () => JSON.parse(readFileSync(places.state, 'utf8'))
  while (!read().ended && isAlive(read().pid) && Date.now() < until) await sleep(LOOK_MS)
  const state = read()
  if (!state.ended) {
    console.log(howFar(state, places))
    if (isAlive(state.pid)) return console.log(`round: STILL RUNNING. The same command again waits for more of it.`)
    console.log(`round: BROKE OFF. Its logs are in ${folder}. Another folder starts a new one.`)
    process.exitCode = 1
    return
  }
  console.log(readFileSync(places.summary, 'utf8'))
  if (state.ended === 'FAIL') {
    const id = process.env.CLAUDE_CODE_REMOTE_SESSION_ID?.replace(/^cse_/, 'session_')
    console.log(`The logs are in ${folder}. This writes it into issues:\n  node scripts/test-issues.mjs ${places.finds} ${id ? `https://claude.ai/code/${id}` : '<address of your session>'} --browser\n`)
  }
  console.log(`round: ${state.ended}`)
}

if (import.meta.main) {
  const {values: {wait, go}, positionals: [folder]} = parseArgs({allowPositionals: true, options: {wait: {type: 'string', default: '9'}, go: {type: 'boolean'}}})
  if (!folder) throw new Error('Which folder? It gets the reports and logs, and has to be outside of the repository.')
  await (go ? goThrough(folder) : ask(folder, Number(wait)))
}
