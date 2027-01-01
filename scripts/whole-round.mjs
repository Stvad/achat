#!/usr/bin/env node
// A whole round of the browser tests on one machine, for the session that does it every two hours (docs/browser-rounds.md):
//   node scripts/whole-round.mjs <folder outside of the repository> [--wait <minutes>] [--limit <minutes for each part>]
// The first time, this starts the round, which goes on by itself, because a command of a session may take ten minutes at most. Each time it waits
// until the round is over, nine minutes if nothing else is said, and says how far it is. Nothing here needs what `pnpm install` brings.
import {execFileSync, spawn} from 'node:child_process'
import {closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseArgs} from 'node:util'
import {asDetails, entryOf, findsOf, mergesBefore, readReport, show, sumUp} from './browser-round.mjs'
import {fetchRounds, writeDown} from './rounds.mjs'

const PREPARE = [['pnpm', 'install', '--frozen-lockfile'], ['pnpm', 'engine:fetch'], ['pnpm', 'build'], ['pnpm', 'exec', 'playwright', 'install', 'chromium', 'webkit']]
const TEST = ['node', 'scripts/browser-test.mjs'] // without pnpm, which gives what it runs a process group of its own, so that the limit wouldn't end it
/** Far longer than it takes, so that one that's stuck doesn't keep the others from running. */
const LIMIT_MINUTES = 60
const LOOK_MS = 250
/** While it lives, the round touches its state this often. Its number alone could be somebody else's by now. */
const BEAT_MS = 10_000
const STILL_MS = 90_000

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

const headOf = () => execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim()
/** Or somebody could read half of it. */
const writeState = (places, state) => {
  writeFileSync(`${places.state}.new`, JSON.stringify(state))
  renameSync(`${places.state}.new`, places.state)
}
/** The first time. Fails if there is one: two at once would write over each other's reports. */
const beginState = (places, state) => {
  const own = `${places.state}.${process.pid}`
  writeFileSync(own, JSON.stringify(state))
  try {
    linkSync(own, places.state)
  } finally {
    unlinkSync(own)
  }
}
const endOfLog = path => (existsSync(path) ? asDetails(readFileSync(path, 'utf8').trimEnd().slice(-MOST_OF_LOG)) : '')

/** Only what a cloud session does is written down for all (scripts/rounds.mjs). A round on somebody's own computer is theirs. */
const SESSION = process.env.CLAUDE_CODE_REMOTE_SESSION_ID?.replace(/^cse_/, 'session_')
/** None if GitHub doesn't answer: what failed matters more. */
const roundsBefore = () => {
  try {
    return fetchRounds()
  } catch {
    return []
  }
}

/** Writes down what came of it, as far as it got. */
const finish = (places, state, how) => {
  const round = sumUp(state.plan.map((_, i) => ({first: readReport(places.reportOf(i)), again: readReport(places.reportOf(i, '-again'))})), state.plan.length)
  const logs = state.plan.map((_, i) => (existsSync(places.logOf(`part-${i}`)) ? readFileSync(places.logOf(`part-${i}`), 'utf8') : ''))
  const why = state.failed ? `\`${state.failed}\` failed.` : how ? 'Something ended it.' : ''
  const before = round.failed.length ? roundsBefore() : []
  // Where it stopped, if it's no test's fault.
  const last = state.plan.findIndex((_, i) => !readReport(places.reportOf(i))?.isOver)
  const more = last < 0 ? [] : [why, `On ${state.commit}.`, endOfLog(places.logOf(state.failed ? 'prepare' : `part-${last}`))].filter(Boolean)
  const finds = findsOf(round, state.commit, {beforeOf: name => mergesBefore(state.commit, before, name), logOf: run => logs.map(log => logOf(log, run)).find(Boolean)})
    .map(find => (find.name === 'Browser round' ? {...find, text: [find.text, ...more].join('\n\n')} : find))
  writeFileSync(places.summary, `${[show(round), why].filter(Boolean).join('\n\n')}\n`)
  if (finds.length) {
    mkdirSync(places.finds, {recursive: true})
    writeFileSync(join(places.finds, 'finds.json'), JSON.stringify(finds))
  }
  writeState(places, {...state, now: null, entry: entryOf(round, state.commit, state.startedAt), ended: how ?? (finds.length ? 'FAIL' : 'PASS')})
}

/** In the background: does it all, and writes down how far it is. */
const goThrough = async (folder, limitMinutes) => {
  const places = placesIn(folder)
  const now = new Date()
  const state = {commit: headOf(), startedAt: now.toISOString(), pid: process.pid, plan: planFor(now)}
  beginState(places, state)
  const beat = setInterval(() => utimesSync(places.state, new Date(), new Date()), BEAT_MS)
  const note = more => writeState(places, Object.assign(state, more))
  /** Gives whether it went well. */
  const run = ([command, ...args], log, env = {}) => new Promise(resolve => {
    const output = openSync(log, 'a')
    // As on GitHub: with CI, the tests wait longer for what's slow.
    const child = spawn(command, args, {detached: true, stdio: ['ignore', output, output], env: {...process.env, CI: '1', LATE: '', ...env}})
    // With all that it started, and for good: Playwright takes a friendlier signal as a wish to close its browsers, and the test goes on.
    const limit = setTimeout(() => process.kill(-child.pid, 'SIGKILL'), limitMinutes * 60_000)
    const over = isGood => {
      clearTimeout(limit)
      closeSync(output)
      resolve(isGood)
    }
    child.on('error', () => over(false))
    child.on('close', code => over(code === 0))
  })

  for (const command of PREPARE) {
    note({now: command.join(' ')})
    if (!await run(command, places.logOf('prepare'))) {
      state.failed = command.join(' ')
      break
    }
  }
  if (!state.failed) for (const [i, {browserName, seed}] of state.plan.entries()) {
    note({now: i})
    const env = {BROWSER_REPORT: places.reportOf(i), ...(seed !== null && {LATE: String(seed)})}
    await run([...TEST, browserName], places.logOf(`part-${i}`), env)
    if (readReport(places.reportOf(i))?.runs.some(({failed}) => failed !== null))
      await run([...TEST, browserName, '--again', places.reportOf(i)], places.logOf(`part-${i}-again`), {...env, BROWSER_REPORT: places.reportOf(i, '-again')})
  }
  clearInterval(beat)
  finish(places, state)
}

const isAlive = ({pid}, places) => {
  try {
    return process.kill(pid, 0) && Date.now() - statSync(places.state).mtimeMs < STILL_MS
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

const ask = async (folder, minutes, limit) => {
  const places = placesIn(folder)
  if (!existsSync(places.state)) {
    mkdirSync(folder, {recursive: true})
    const output = openSync(places.logOf('round'), 'a')
    const child = spawn(process.execPath, [import.meta.filename, folder, '--go', '--limit', limit], {detached: true, stdio: ['ignore', output, output]})
    while (!existsSync(places.state)) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`It couldn’t begin: ${readFileSync(places.logOf('round'), 'utf8')}`)
      await sleep(20)
    }
    child.unref()
  }
  const read = () => JSON.parse(readFileSync(places.state, 'utf8'))
  if (read().commit !== headOf()) throw new Error(`${folder} has the round of another commit, ${read().commit}. Each needs a folder of its own.`)
  const until = Date.now() + minutes * 60_000
  while (!read().ended && isAlive(read(), places) && Date.now() < until) await sleep(LOOK_MS)
  if (!read().ended && !isAlive(read(), places)) finish(places, read(), 'BROKE OFF')
  const state = read()
  console.log(howFar(state, places))
  if (!state.ended) return console.log('round: STILL RUNNING. The same command again waits for more of it.')
  console.log(`\n${readFileSync(places.summary, 'utf8')}`)
  if (state.ended !== 'PASS') {
    console.log(`The logs are in ${folder}. This writes it into issues:\n  node scripts/test-issues.mjs ${places.finds} ${SESSION ? `https://claude.ai/code/${SESSION}` : '<address of your session>'} --browser\n`)
  }
  if (SESSION && !state.isWritten) try {
    writeDown(state.entry)
    writeState(places, {...state, isWritten: true})
  } catch (error) {
    console.log(`How it went couldn’t be written down. The same command again tries once more. ${error.message}\n`)
  }
  console.log(`round: ${state.ended}`)
}

if (import.meta.main) {
  const {values: {wait, limit, go}, positionals: [folder]} = parseArgs({allowPositionals: true, options: {wait: {type: 'string', default: '9'}, limit: {type: 'string', default: String(LIMIT_MINUTES)}, go: {type: 'boolean'}}})
  if (!folder) throw new Error('Which folder? It gets the reports and logs, and has to be outside of the repository.')
  await (go ? goThrough(folder, Number(limit)) : ask(folder, Number(wait), limit))
}
