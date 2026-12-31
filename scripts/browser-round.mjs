#!/usr/bin/env node
// What a round of the browser tests found (.github/workflows/browser-round.yml), for the page of its run. Each part leaves `<part>.json` with how each scenario went,
// and `<part>-again.json` with three more tries of those that failed, on the same commit.
//   node scripts/browser-round.mjs <folder with the reports> <how many parts there are> <how the parts ended, as GitHub calls it>
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

const nameOf = ({browserName, scenario, seed}) => `\`${scenario}\` in ${browserName === 'webkit' ? 'WebKit' : 'Chromium'}${seed === null ? '' : ` with \`LATE=${seed}\``}`
const commandFor = ({browserName, scenario, seed}) => `${seed === null ? '' : `LATE=${seed} `}node scripts/browser-test.mjs ${browserName} --only ${scenario}`
const inOneLine = text => text.split('\n', 1)[0].replaceAll('`', '’').slice(0, 300)

/** `parts` by name: how it went, and the tries after that. Null for what a part couldn't say. */
export const sumUp = (parts, expected, ended = 'success') => {
  const [all, again] = [parts.flatMap(({went}) => went ?? []), parts.flatMap(({again}) => again ?? [])]
  const [went, leftOut] = [all.filter(run => !run.leftOut), all.filter(run => run.leftOut)]
  const failed = went.filter(run => run.failed !== null).map(run => {
    const tries = again.filter(one => nameOf(one) === nameOf(run))
    return {...run, tries: tries.length, failedAgain: tries.filter(one => one.failed !== null).length}
  })
  const missing = expected - parts.filter(({went}) => went).length
  return {runs: went.length, leftOut, failed, missing, isGood: !failed.length && !missing && ended === 'success'}
}

/** Each time means the change is at fault, and not each time that the test or achat isn't steady. */
const saysOf = ({seed, tries, failedAgain}) => (!tries ? 'It wasn’t tried again.'
  : failedAgain === tries ? `**Failed each time again.** ${seed === null ? 'Something on `main` since the last good round broke it.' : 'Either something on `main` since the last good round broke it, or it’s older and only shows when answers are held back in this way. Try it on the commit of that round, too.'}`
  : `**Failed ${failedAgain} of ${tries} times again.** It isn’t steady: the test, or achat itself.`)

export const show = ({runs, leftOut, failed, missing, isGood}) => [
  isGood ? `All ${runs} runs passed.` : `${failed.length} of ${runs} runs failed.${missing ? ` ${missing} parts ended before they could say how it went.` : ''}`,
  ...(!isGood && !failed.length && !missing ? ['But a part of the round went wrong apart from its tests. Its log says what.'] : []),
  ...failed.map(run => `### ${nameOf(run)}\n\n${saysOf(run)}\n\n> ${inOneLine(run.failed)}\n\n\`\`\`bash\n${commandFor(run)}\n\`\`\``),
  ...(leftOut.length ? [`Left out, because it’s known to fail:\n\n${leftOut.map(run => `- ${nameOf(run)}: ${run.leftOut}`).join('\n')}`] : []),
  ...(failed.length ? ['The log of its part ends with what happened, by seconds. What to do now: `docs/browser-rounds.md`.'] : []),
].join('\n\n')

if (import.meta.main) {
  const [folder, expected, ended] = process.argv.slice(2)
  const read = file => (existsSync(join(folder, file)) ? JSON.parse(readFileSync(join(folder, file), 'utf8')) : null)
  const names = existsSync(folder) ? readdirSync(folder).filter(file => file.endsWith('.json') && !file.endsWith('-again.json')) : []
  const round = sumUp(names.map(file => ({went: read(file), again: read(file.replace('.json', '-again.json'))})), Number(expected), ended)
  console.log(show(round))
  if (!round.isGood) process.exitCode = 1
}
