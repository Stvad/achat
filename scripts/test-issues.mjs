#!/usr/bin/env node
// An issue for each random test that failed at night, or a comment on the one that's open for it. For
// .github/workflows/fuzz-nightly.yml, with the folder that has the reports of its parts:
//   node scripts/test-issues.mjs <folder> <address of the run> [--browser] [--dry-run]
// With --browser the same for the rounds of all browser tests (docs/browser-rounds.md), also with the address of the session that did it.
import {execFileSync} from 'node:child_process'
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

/** `noName` is for what no test can be blamed for. */
export const KINDS = {
  fuzz: {label: 'fuzz', title: 'Random test fails', by: 'a nightly run', whatToDo: 'docs/fuzzing.md#when-one-fails', noName: 'Nightly fuzz'},
  browser: {label: 'browser round', title: 'Browser test fails', by: 'a round of all browser tests', whatToDo: 'docs/browser-rounds.md#when-it-found-something', noName: 'Browser round'},
}
/** GitHub takes titles of up to 256 characters. */
const MAX_NAME = 200
const REPOSITORY = 'Stvad/achat'

/** People may word the rest of a title as they like. This part says which test it's about. */
const inTitle = name => `“${(name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name).replaceAll('“', '‘').replaceAll('”', '’')}”`

/** What to write where: a comment on the open issue with that `number`, or a new one without it. */
export const planIssues = (finds, open, run, {title, by, whatToDo} = KINDS.fuzz) =>
  [...Map.groupBy(finds, ({name}) => inTitle(name))].map(([part, same]) => ({
    number: open.find(one => one.title.includes(part))?.number ?? null,
    title: `${title}: ${part}`,
    body: [`Found by [${by}](${run})${/\/actions\//.test(run) ? ', whose page also shows any part that was cancelled' : ''}. What to do now: [${whatToDo.replace(/#.*/, '')}](https://github.com/${REPOSITORY}/blob/main/${whatToDo}).`, ...new Set(same.map(({text}) => text))].join('\n\n'),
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

/** Writes them all, also if GitHub refuses one, and gives back what went wrong. `gh` calls GitHub with these options, and with a text for what it writes. */
export const writeIssues = (finds, run, gh, kind = KINDS.fuzz) => {
  const errors = []
  const attempt = (args, input) => {
    try {
      return gh(args, input)
    } catch (error) {
      errors.push(error)
    }
  }
  const issues = `repos/${REPOSITORY}/issues`
  // Only those with the label, which strangers can't give. If they can't be read, a second issue is better than none.
  const open = (attempt([`${issues}?labels=${encodeURIComponent(kind.label)}&state=open&per_page=100`, '--paginate', '--jq', '.[] | {number, title}']) ?? '').split('\n').filter(Boolean).map(line => JSON.parse(line))
  for (const {number, title, body} of planIssues(finds, open, run, kind)) attempt(number ? [`${issues}/${number}/comments`] : [issues, '-f', `title=${title}`, '-f', `labels[]=${kind.label}`], body)
  return errors
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, run, ...options] = process.argv.slice(2)
  const kind = options.includes('--browser') ? KINDS.browser : KINDS.fuzz
  const gh = (args, input) => {
    if (input === undefined) return execFileSync('gh', ['api', ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']})
    if (options.includes('--dry-run')) return console.log(`gh api ${args.join(' ')}\n${input}\n`)
    // In a cloud session, `gh` can do nothing but `gh api`.
    console.log(execFileSync('gh', ['api', ...args, '--jq', '.html_url', '-F', 'body=@-'], {input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']}).trim())
  }
  const files = existsSync(folder) ? readdirSync(folder).sort() : []
  const errors = writeIssues(readFinds(Object.fromEntries(files.map(file => [file, readFileSync(join(folder, file), 'utf8')])), kind), run, gh, kind)
  errors.forEach(({message}) => console.error(message))
  if (errors.length) process.exitCode = 1
}
