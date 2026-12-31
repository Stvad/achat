#!/usr/bin/env node
// After the nightly runs of the browser tests (.github/workflows/browser-nightly.yml): how often they failed, in one comment that's updated, and which
// ones, in a new comment, because only that tells anybody.
//   node scripts/browser-nights.mjs <issue> <folder with the reports> <how many reports there should be> <address of the run> [--dry-run]
import {execFileSync} from 'node:child_process'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

const REPOSITORY = 'Stvad/achat'
const BOT = 'github-actions[bot]'
const START = '<!-- browser-nights: '
const KEPT = 30
/** What the owner asked for in #808. */
const GOAL = 100

/** `reports` has a list of runs from each part. A whole run is one of every scenario in both browsers, with nothing held back. `inARow` counts them up to
 *  the newest, with those of the nights before. */
export const countNight = ({day, run, reports, expected, before}) => {
  const runs = reports.flat()
  const [usual, late] = [runs.filter(({seed}) => seed === null), runs.filter(({seed}) => seed !== null)]
  const failedIn = some => some.filter(({failed}) => failed !== null)
  const whole = new Set(usual.map(({time}) => time)).size
  const bad = failedIn(usual).map(({time}) => time)
  const isComplete = reports.length === expected
  // Without a part nobody knows how that would have gone.
  const inARow = !isComplete ? 0 : bad.length ? whole - 1 - Math.max(...bad) : (before?.inARow ?? 0) + whole
  return {day, run, isComplete, usual: usual.length, usualFailed: failedIn(usual).length, late: late.length, lateFailed: failedIn(late).length, inARow}
}

const firstLine = text => text.split('\n', 1)[0].replaceAll('`', '’').slice(0, 200)
/** What to write about the ones that failed, or null. */
export const sayFailed = (reports, {isComplete, run}) => {
  const failed = Map.groupBy(reports.flat().filter(each => each.failed !== null), ({browserName, scenario}) => `\`${scenario}\` in ${browserName === 'webkit' ? 'WebKit' : 'Chromium'}`)
  if (!failed.size && isComplete) return null
  const lines = [...failed].map(([which, all]) => `- ${which}, ${all.length}×: ${[...Map.groupBy(all, ({failed}) => firstLine(failed))].map(([error, same]) =>
    `\`${error}\` (${same.map(({seed}) => (seed === null ? 'nothing held back' : `LATE=${seed}`)).join(', ')})`).join('; ')}`)
  return `Failed in [this night’s runs](${run}):\n\n${lines.join('\n')}${isComplete ? '' : '\n- A part of it ended before it could say how it went. See the run’s page.'}\n\nEach log ends with what happened, by seconds. \`LATE=<number> node scripts/browser-test.mjs <browser> --only <scenario>\` holds the same requests and answers back.\n`
}

export const show = nights => `${START}${JSON.stringify(nights)} -->
**How often browser tests fail by themselves.** Every night on \`main\`, in both browsers. The goal is ${GOAL} whole runs in a row without a failure (#808): **${nights.at(-1).inARow} so far.**

| Night | Failed | Failed with requests and answers held back |
|---|---|---|
${nights.toReversed().map(({day, run, isComplete, usual, usualFailed, late, lateFailed}) => `| [${day}](${run}) | ${usualFailed} of ${usual} | ${lateFailed} of ${late}${isComplete ? '' : ', and a part is missing'} |`).join('\n')}
`

const isNight = night => typeof night?.day === 'string' && Number.isInteger(night.inARow)
/** Null if it's another comment. Throws if it's ours and unreadable, or the count would begin anew unnoticed. */
export const readNights = text => {
  if (!text.startsWith(START)) return null
  const nights = JSON.parse(text.slice(START.length, text.indexOf(' -->\n')))
  if (!Array.isArray(nights) || !nights.every(isNight)) throw new Error('The nights in the comment can’t be read.')
  return nights
}

if (import.meta.main) {
  const [issue, folder, expected, run, flag] = process.argv.slice(2)
  const gh = (args, input) => execFileSync('gh', args, {input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'inherit']})
  const comments = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${REPOSITORY}/issues/${issue}/comments?per_page=100`])).flat()
  const comment = comments.filter(({user, body}) => user?.login === BOT && readNights(body)).at(-1) // anyone can write one that looks like it
  const before = (comment ? readNights(comment.body) : []).filter(night => night.run !== run) // this one again
  const reports = readdirSync(folder).map(file => JSON.parse(readFileSync(join(folder, file), 'utf8')))
  const night = countNight({day: new Date().toISOString().slice(0, 10), run, reports, expected: Number(expected), before: before.at(-1)})
  const [text, failed] = [show([...before, night].slice(-KEPT)), sayFailed(reports, night)]
  console.log(text, failed ?? 'Nothing failed.')
  if (flag !== '--dry-run') {
    const write = (args, body) => gh(['api', ...args, '--input', '-'], JSON.stringify({body}))
    if (failed) write([`repos/${REPOSITORY}/issues/${issue}/comments`], failed)
    if (comment) write(['-X', 'PATCH', `repos/${REPOSITORY}/issues/comments/${comment.id}`], text)
    else write([`repos/${REPOSITORY}/issues/${issue}/comments`], text)
  }
}
