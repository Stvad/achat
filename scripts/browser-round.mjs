#!/usr/bin/env node
// What a round of the browser tests found (.github/workflows/browser-round.yml), for the page of its run. Each part leaves `<part>.json` with how each scenario went,
// and `<part>-again.json` with three more tries of those that failed, on the same commit.
//   node scripts/browser-round.mjs <folder with the reports> <how many parts there are> <how the parts ended, as GitHub calls it> <file for what to write into issues, if anything failed>
import {execFileSync} from 'node:child_process'
import {existsSync, readdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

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
  : failedAgain === tries ? `**Failed each time again.** ${seed === null ? 'Something on `main` since the round before broke it.' : 'Either something on `main` since the round before broke it, or it’s older and only shows when answers are held back in this way. Try it on the commit of that round, too.'}`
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
/** What came onto `main` in the hours before `commit`, the newest first. None if Git can't say: what failed matters more. */
export const mergesBefore = (commit, cwd = process.cwd()) => {
  const git = (...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
  try {
    const from = Number(git('log', '-1', '--format=%ct', commit)) - HOURS_BEFORE * 3600
    return git('log', '--first-parent', `--since=@${from}`, '--format=%h %s', commit).split('\n')
  } catch {
    return []
  }
}
const suspectsIn = merges => (merges.length ? [`What came onto \`main\` in the ${HOURS_BEFORE} hours before. If the round before was good, it’s most likely one of these:\n\n${merges.map(line => `- ${line.split(' ', 1)[0]} \`${inOneLine(line.slice(line.indexOf(' ') + 1))}\``).join('\n')}`] : [])

const textOf = (run, {commit, merges = []}, logOf) => [sectionOf(run), ...[logOf(run)].filter(Boolean).map(asDetails), `On ${commit}.`, ...suspectsIn(merges)].join('\n\n')

/** One change hardly breaks more. Then something is wrong with the machine, or with all of achat, and an issue for each would only bury that. */
const MANY = 15

/** For scripts/test-issues.mjs: one for each scenario. What fails only with answers held back has an issue apart, or it could hide that the same begins to
 *  fail without. `at` is the `commit` and the `merges` before it. `logOf` is for where nobody else can see the log. */
export const findsOf = (round, at, logOf = () => null) => {
  const names = [...new Set(round.failed.map(({scenario}) => scenario))]
  if (names.length > MANY) return [{name: 'Browser round', text: `${round.failed.length} of ${round.runs} runs failed, so this has no issue for each: ${names.map(name => `\`${name}\``).join(', ')}. The first of them:\n\n${textOf(round.failed[0], at, logOf)}`}]
  return [
    ...round.failed.map(run => ({
      name: round.failed.some(({scenario, seed}) => scenario === run.scenario && seed === null) ? run.scenario : `${run.scenario} with answers held back`, text: textOf(run, at, logOf),
    })),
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
  if (!round.isGood) writeFileSync(forIssues, JSON.stringify(findsOf(round, {commit: process.env.GITHUB_SHA, merges: mergesBefore(process.env.GITHUB_SHA)})))
  if (troubleOf(round)) process.exitCode = 1 // not for tests that failed: those have their issues
}
