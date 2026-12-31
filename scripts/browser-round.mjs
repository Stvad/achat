#!/usr/bin/env node
// What a round of the browser tests found (.github/workflows/browser-round.yml), for the page of its run. Each part leaves `<part>.json` with how each scenario went,
// and `<part>-again.json` with three more tries of those that failed, on the same commit.
//   node scripts/browser-round.mjs <folder with the reports> <how many parts there are>
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

const nameOf = ({browserName, scenario, seed}) => `\`${scenario}\` in ${browserName === 'webkit' ? 'WebKit' : 'Chromium'}${seed === null ? '' : ` with \`LATE=${seed}\``}`
const commandFor = ({browserName, scenario, seed}) => `${seed === null ? '' : `LATE=${seed} `}node scripts/browser-test.mjs ${browserName} --only ${scenario}`
const inOneLine = text => text.split('\n', 1)[0].replaceAll('`', '’').slice(0, 300)

/** `parts` by name: how it went, and the tries after that. Null for what a part couldn't say. */
export const sumUp = (parts, expected) => {
  const [went, again] = [parts.flatMap(({went}) => went ?? []), parts.flatMap(({again}) => again ?? [])]
  const failed = went.filter(run => run.failed !== null).map(run => {
    const tries = again.filter(one => nameOf(one) === nameOf(run))
    return {...run, tries: tries.length, failedAgain: tries.filter(one => one.failed !== null).length}
  })
  const missing = expected - parts.filter(({went}) => went).length
  return {runs: went.length, failed, missing, isGood: !failed.length && !missing}
}

/** Each time means the change is at fault, and not each time that the test or achat isn't steady. */
const saysOf = ({tries, failedAgain}) => (!tries ? 'It wasn’t tried again.' : failedAgain === tries ? '**Failed each time again.** Something on `main` since the last good round broke it.'
  : `**Failed ${failedAgain} of ${tries} times again.** It isn’t steady: the test, or achat itself.`)

export const show = ({runs, failed, missing, isGood}) => [
  isGood ? `All ${runs} runs passed.` : `${failed.length} of ${runs} runs failed.${missing ? ` ${missing} parts ended before they could say how it went.` : ''}`,
  ...failed.map(run => `### ${nameOf(run)}\n\n${saysOf(run)}\n\n> ${inOneLine(run.failed)}\n\n\`\`\`bash\n${commandFor(run)}\n\`\`\``),
  ...(failed.length ? ['The log of its part ends with what happened, by seconds. What to do now: `docs/browser-rounds.md`.'] : []),
].join('\n\n')

if (import.meta.main) {
  const [folder, expected] = process.argv.slice(2)
  const read = file => (existsSync(join(folder, file)) ? JSON.parse(readFileSync(join(folder, file), 'utf8')) : null)
  const names = existsSync(folder) ? readdirSync(folder).filter(file => file.endsWith('.json') && !file.endsWith('-again.json')) : []
  const round = sumUp(names.map(file => ({went: read(file), again: read(file.replace('.json', '-again.json'))})), Number(expected))
  console.log(show(round))
  if (!round.isGood) process.exitCode = 1
}
