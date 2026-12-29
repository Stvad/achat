#!/usr/bin/env node
// An issue for each random test that failed at night, or a comment on the one that's open for it. For
// .github/workflows/fuzz-nightly.yml, with the folder that has the reports of its parts:
//   node scripts/fuzz-issues.mjs <folder> <address of the run> [--dry-run]
import {execFileSync} from 'node:child_process'
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const LABEL = 'fuzz'
/** GitHub takes titles of up to 256 characters. */
const MAX_NAME = 200

/** People may word the rest of a title as they like. This part says which test it's about. */
const inTitle = name => `“${(name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name).replaceAll('“', '‘').replaceAll('”', '’')}”`

/** What to write where: a comment on the open issue with that `number`, or a new one without it. */
export const planIssues = (finds, open, run) =>
  [...Map.groupBy(finds, ({name}) => inTitle(name))].map(([part, same]) => ({
    number: open.find(({title}) => title.includes(part))?.number ?? null,
    title: `Random test fails: ${part}`,
    body: [`Found by [a nightly run](${run}), whose page also shows any part that was cancelled. What to do now: [docs/fuzzing.md](${run.replace(/\/actions\/.*/, '')}/blob/main/docs/fuzzing.md#when-one-fails).`, ...new Set(same.map(({text}) => text))].join('\n\n'),
  }))

const NO_NAME = 'Nightly fuzz'

/** What the parts of a run say, by the name of their report. */
export const readFinds = reports => {
  const finds = Object.entries(reports).flatMap(([file, text]) => {
    try {
      return JSON.parse(text)
    } catch {
      return [{name: NO_NAME, text: `The report “${file}” can’t be read. See the run’s page.`}]
    }
  })
  return finds.length ? finds : [{name: NO_NAME, text: 'It failed or ran into its time limit, and no part of it could say why. See the run’s page.'}]
}

/** Writes them all, also if GitHub refuses one, and gives back what went wrong. */
export const writeIssues = (finds, run, gh) => {
  const errors = []
  const attempt = (args, input) => {
    try {
      return gh(args, input)
    } catch (error) {
      errors.push(error)
    }
  }
  attempt(['label', 'create', LABEL, '--description', 'Found by the nightly random tests', '--force'])
  // Only those with the label, which strangers can't give. If they can't be read, a second issue is better than none.
  const open = JSON.parse(attempt(['issue', 'list', '--label', LABEL, '--state', 'open', '--limit', '500', '--json', 'number,title']) ?? '[]')
  for (const {number, title, body} of planIssues(finds, open, run))
    attempt(number ? ['issue', 'comment', String(number), '--body-file', '-'] : ['issue', 'create', '--title', title, '--label', LABEL, '--body-file', '-'], body)
  return errors
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, run, option] = process.argv.slice(2)
  const gh = (args, input) => {
    if (option === '--dry-run' && args[1] !== 'list') return console.log(`gh ${args.join(' ')}\n${input ?? ''}\n`)
    const answer = execFileSync('gh', args, {input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']})
    if (args[1] !== 'list') console.log(answer.trim())
    return answer
  }
  const files = existsSync(folder) ? readdirSync(folder).sort() : []
  const errors = writeIssues(readFinds(Object.fromEntries(files.map(file => [file, readFileSync(join(folder, file), 'utf8')]))), run, gh)
  errors.forEach(({message}) => console.error(message))
  if (errors.length) process.exitCode = 1
}
