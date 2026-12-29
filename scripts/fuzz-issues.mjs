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
const inTitle = name => `“${name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name}”`

/** What to write where: a comment on the open issue with that `number`, or a new one without it. */
export const planIssues = (finds, open, run) =>
  [...Map.groupBy(finds, ({name}) => inTitle(name))].map(([part, same]) => ({
    number: open.find(({title}) => title.includes(part))?.number ?? null,
    title: `Random test fails: ${part}`,
    body: [`Found by [a nightly run](${run}), whose page also shows any part that was cancelled. What to do now: [docs/fuzzing.md](${run.replace(/\/actions\/.*/, '')}/blob/main/docs/fuzzing.md#when-one-fails).`, ...same.map(({text}) => text)].join('\n\n'),
  }))

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, run, option] = process.argv.slice(2)
  const isTrial = option === '--dry-run'
  const gh = (args, input) => execFileSync('gh', args, {input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']})
  const files = existsSync(folder) ? readdirSync(folder).sort() : []
  const finds = files.flatMap(file => JSON.parse(readFileSync(join(folder, file), 'utf8')))
  if (!finds.length) finds.push({name: 'Nightly fuzz', text: 'It failed or ran into its time limit, and no part of it could say why. See the run’s page.'})
  // Only those with the label, which strangers can't give.
  const open = JSON.parse(gh(['issue', 'list', '--label', LABEL, '--state', 'open', '--limit', '500', '--json', 'number,title']))
  if (!isTrial) gh(['label', 'create', LABEL, '--description', 'Found by the nightly random tests', '--force'])
  for (const {number, title, body} of planIssues(finds, open, run)) {
    if (isTrial) console.log(`${number ? `A comment on ${number}` : 'A new issue'}: ${title}\n\n${body}\n`)
    else console.log(gh(number ? ['issue', 'comment', String(number), '--body-file', '-'] : ['issue', 'create', '--title', title, '--label', LABEL, '--body-file', '-'], body).trim())
  }
}
