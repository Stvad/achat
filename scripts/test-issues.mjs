#!/usr/bin/env node
// An issue for each random test that failed at night, or a comment on the one that's open for it. For
// .github/workflows/fuzz-nightly.yml, with the folder that has the reports of its parts:
//   node scripts/test-issues.mjs <folder> <address of the run> [--browser] [--dry-run]
// With --browser the same for the rounds of all browser tests (.github/workflows/browser-round.yml).
import {execFileSync} from 'node:child_process'
import {appendFileSync, existsSync, readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

/** `noName` is for what no test can be blamed for. */
export const KINDS = {
  fuzz: {label: 'fuzz', means: 'Found by the nightly random tests', title: 'Random test fails', by: 'a nightly run', whatToDo: 'docs/fuzzing.md#when-one-fails', noName: 'Nightly fuzz'},
  browser: {label: 'browser round', means: 'Found by a round of all browser tests on main', title: 'Browser test fails', by: 'a round of all browser tests', whatToDo: 'docs/browser-rounds.md#when-it-found-something', noName: 'Browser round'},
}
/** GitHub takes titles of up to 256 characters. */
const MAX_NAME = 200

/** People may word the rest of a title as they like. This part says which test it's about. */
const inTitle = name => `“${(name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name).replaceAll('“', '‘').replaceAll('”', '’')}”`

/** What to write where: a comment on the open issue with that `number`, or a new one without it. */
export const planIssues = (finds, open, run, {title, by, whatToDo} = KINDS.fuzz) =>
  [...Map.groupBy(finds, ({name}) => inTitle(name))].map(([part, same]) => ({
    number: open.find(one => one.title.includes(part))?.number ?? null,
    title: `${title}: ${part}`,
    mayWait: same.every(({mayWait}) => mayWait),
    body: [`Found by [${by}](${run}), whose page also shows any part that was cancelled. What to do now: [${whatToDo.replace(/#.*/, '')}](${run.replace(/\/actions\/.*/, '')}/blob/main/${whatToDo}).`, ...new Set(same.map(({text}) => text))].join('\n\n'),
  }))

/** What the parts of a run say, by the name of their report. */
export const readFinds = (reports, {noName} = KINDS.fuzz) => {
  const finds = Object.entries(reports).flatMap(([file, text]) => {
    try {
      return JSON.parse(text)
    } catch {
      return [{name: noName, text: `The report “${file}” can’t be read. See the run’s page.`}]
    }
  })
  return finds.length ? finds : [{name: noName, text: 'It failed or ran into its time limit, and no part of it could say why. See the run’s page.'}]
}

/** Writes them all, also if GitHub refuses one, and gives back what went wrong. `onNew` hears of a new one that somebody should look into right away. */
export const writeIssues = (finds, run, gh, kind = KINDS.fuzz, onNew = () => {}) => {
  const errors = []
  const attempt = (args, input) => {
    try {
      return gh(args, input)
    } catch (error) {
      errors.push(error)
    }
  }
  attempt(['label', 'create', kind.label, '--description', kind.means, '--force'])
  // Only those with the label, which strangers can't give. If they can't be read, a second issue is better than none.
  const open = JSON.parse(attempt(['issue', 'list', '--label', kind.label, '--state', 'open', '--limit', '500', '--json', 'number,title']) ?? '[]')
  for (const {number, title, body, mayWait} of planIssues(finds, open, run, kind)) {
    const before = errors.length
    attempt(number ? ['issue', 'comment', String(number), '--body-file', '-'] : ['issue', 'create', '--title', title, '--label', kind.label, '--body-file', '-'], body)
    if (!number && !mayWait && errors.length === before) onNew()
  }
  return errors
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, run, ...options] = process.argv.slice(2)
  const kind = options.includes('--browser') ? KINDS.browser : KINDS.fuzz
  const gh = (args, input) => {
    if (options.includes('--dry-run') && args[1] !== 'list') return console.log(`gh ${args.join(' ')}\n${input ?? ''}\n`)
    const answer = execFileSync('gh', args, {input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']})
    if (args[1] !== 'list') console.log(answer.trim())
    return answer
  }
  const files = existsSync(folder) ? readdirSync(folder).sort() : []
  const errors = writeIssues(readFinds(Object.fromEntries(files.map(file => [file, readFileSync(join(folder, file), 'utf8')])), kind), run, gh, kind, () => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, 'new=yes\n')) // for the workflow
  errors.forEach(({message}) => console.error(message))
  if (errors.length) process.exitCode = 1
}
