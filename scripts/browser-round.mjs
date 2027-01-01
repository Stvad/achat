#!/usr/bin/env node
// What a round of the browser tests found (.github/workflows/browser-round.yml), for the page of its run. Each part leaves `<part>.json` with how each scenario went,
// and `<part>-again.json` with three more tries of those that failed, on the same commit.
//   node scripts/browser-round.mjs <folder with the reports> <how many parts there are> <how the parts ended, as GitHub calls it> <file for what to write into issues, if anything failed>
import {execFileSync} from 'node:child_process'
import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {isPartOf} from './rounds.mjs'

const nameOf = ({browserName, scenario, seed}) => `\`${scenario}\` in ${browserName === 'webkit' ? 'WebKit' : 'Chromium'}${seed === null ? '' : ` with \`LATE=${seed}\``}`
const commandFor = ({browserName, scenario, seed}) => `${seed === null ? '' : `LATE=${seed} `}node scripts/browser-test.mjs ${browserName} --only ${scenario}`
const inOneLine = text => text.split(/[\r\n]/, 1)[0].replaceAll('`', '’').slice(0, 300)

/** As code, because it can quote names with an @, and GitHub would tell whoever is called that. */
const sectionOf = run => `${nameOf(run)}\n\n${saysOf(run)}\n\n> \`${inOneLine(run.failed)}\`\n\n\`\`\`bash\n${commandFor(run)}\n\`\`\``

/** `parts` are the reports of scripts/browser-test.mjs: the first run, and the tries after that. Null for what isn't there. */
export const sumUp = (parts, expected, ended = 'success') => {
  const [all, again] = [parts.flatMap(({first}) => first?.runs ?? []), parts.flatMap(({again}) => again?.runs ?? [])]
  const [went, leftOut] = [all.filter(run => !run.leftOut), all.filter(run => run.leftOut)]
  const failed = went.filter(run => run.failed !== null).map(run => {
    const tries = again.filter(one => nameOf(one) === nameOf(run))
    return {...run, tries: tries.length, failedAgain: tries.filter(one => one.failed !== null).length}
  })
  const missing = expected - parts.filter(({first}) => first?.isOver).length
  return {runs: went.length, leftOut, failed, missing, isAlsoWrong: !missing && ended !== 'success', isGood: !failed.length && !missing && ended === 'success'}
}

/** Each time means the change is at fault, and not each time that the test or achat isn't steady. */
const saysOf = ({seed, tries, failedAgain}) => (!tries ? 'It wasn’t tried again.'
  : failedAgain === tries ? `**Failed each time again.** ${seed === null ? 'So it isn’t by chance.' : 'Either a change broke it, or it’s older and only shows when answers are held back in this way. Try it on an older commit, too.'}`
  : `**Failed ${failedAgain} of ${tries} times again.** It isn’t steady: the test, or achat itself.`)

/** What no scenario can be blamed for, or null. */
const troubleOf = ({missing, isAlsoWrong}) => (missing ? `Parts that ended before they were through: ${missing}.` : isAlsoWrong ? 'A part of the round went wrong apart from its tests. Its log says what.' : null)

export const show = ({runs, leftOut, failed, ...others}) => [
  failed.length ? `${failed.length} of ${runs} runs failed.` : runs ? `All ${runs} runs passed.` : 'Nothing ran.',
  troubleOf({failed, ...others}) ?? [],
  ...failed.map(run => `### ${sectionOf(run)}`),
  ...(leftOut.length ? [`Left out, because it’s known to fail:\n\n${leftOut.map(run => `- ${nameOf(run)}: ${run.leftOut}`).join('\n')}`] : []),
  ...(failed.length ? ['The log of its part ends with what happened, by seconds. What to do now: `docs/browser-rounds.md`.'] : []),
].flat().join('\n\n')

/** As code too. */
export const asDetails = log => `<details><summary>What happened, by seconds</summary>\n\n~~~~text\n${log.replaceAll(/~{4,}/g, '~~~')}\n~~~~\n\n</details>`

/** A round is done every two hours, but one can be late. */
const HOURS_BEFORE = 4
const MOST_MERGES = 30
const HELD_BACK = ' with answers held back'
/** What came onto `main` before `commit`, the newest first: since the last of `rounds` in which `name` didn't fail, or if none is known, in the
 *  hours before. So it is with answers held back: each round does that in another way. None if Git can't say: what failed matters more. */
export const mergesBefore = (commit, rounds = [], name = '', cwd = process.cwd()) => {
  const git = (...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
  const list = (...which) => git('log', '--first-parent', '--format=%h %s', ...which).split('\n').filter(Boolean)
  const good = rounds.find(({commit: good, isWhole, failed}) => isWhole && !failed.includes(name) && !name.endsWith(HELD_BACK) && isPartOf(good, commit, cwd))
  try {
    if (good) return {since: `since the last round in which it didn’t fail, on ${good.commit}`, merges: list(`${good.commit}..${commit}`)}
    return {since: `in the ${HOURS_BEFORE} hours before`, merges: list(`--since=@${Number(git('log', '-1', '--format=%ct', commit)) - HOURS_BEFORE * 3600}`, commit)}
  } catch {
    return null
  }
}
const suspectsIn = ({since, merges}) => (!merges.length ? `Nothing came onto \`main\` ${since}. So no change broke it.`
  : `What came onto \`main\` ${since}. If a change broke it, it’s most likely one of these:\n\n${merges.slice(0, MOST_MERGES).map(line => `- ${line.split(' ', 1)[0]} \`${inOneLine(line.slice(line.indexOf(' ') + 1))}\``).join('\n')}${merges.length > MOST_MERGES ? `\n- and ${merges.length - MOST_MERGES} before those` : ''}`)

const textOf = (run, before, commit, logOf) => [sectionOf(run), ...[logOf(run)].filter(Boolean).map(asDetails), `On ${commit}.`, ...(before ? [suspectsIn(before)] : [])].join('\n\n')

/** What fails only with answers held back has an issue apart, or it could hide that the same begins to fail without. */
const issueOf = ({failed}, run) => (failed.some(({scenario, seed}) => scenario === run.scenario && seed === null) ? run.scenario : run.scenario + HELD_BACK)
/** For scripts/rounds.mjs. */
export const entryOf = (round, commit, at) => ({commit, at, isWhole: !round.missing && round.runs > 0, failed: [...new Set(round.failed.map(run => issueOf(round, run)))]})

/** One change hardly breaks more. Then something is wrong with the machine, or with all of achat, and an issue for each would only bury that. */
const MANY = 15

/** For scripts/test-issues.mjs: one for each scenario. `beforeOf` says what came before, by the name of the issue, and `logOf` is for where nobody
 *  else can see the log. */
export const findsOf = (round, commit, {beforeOf = () => null, logOf = () => null} = {}) => {
  const names = [...new Set(round.failed.map(({scenario}) => scenario))]
  const write = run => textOf(run, beforeOf(issueOf(round, run)), commit, logOf)
  if (names.length > MANY) return [{name: 'Browser round', text: `${round.failed.length} of ${round.runs} runs failed, so this has no issue for each: ${names.map(name => `\`${name}\``).join(', ')}. The first of them:\n\n${write(round.failed[0])}`}]
  return [
    ...round.failed.map(run => ({name: issueOf(round, run), text: write(run)})),
    ...[troubleOf(round)].flatMap(text => (text ? [{name: 'Browser round', text}] : [])),
  ]
}

/** Null if there's none, or it was cut off. Then the others still count. */
export const readReport = path => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

if (import.meta.main) {
  const [folder, expected, ended, forIssues] = process.argv.slice(2)
  const names = existsSync(folder) ? readdirSync(folder).filter(file => file.endsWith('.json') && !file.endsWith('-again.json')) : []
  const round = sumUp(names.map(file => ({first: readReport(join(folder, file)), again: readReport(join(folder, file.replace('.json', '-again.json')))})), Number(expected), ended)
  console.log(show(round))
  if (!round.isGood) writeFileSync(forIssues, JSON.stringify(findsOf(round, process.env.GITHUB_SHA, {beforeOf: () => mergesBefore(process.env.GITHUB_SHA)})))
  if (troubleOf(round)) process.exitCode = 1 // not for tests that failed: those have their issues
}
