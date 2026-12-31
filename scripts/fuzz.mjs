#!/usr/bin/env node
// Runs the random tests (`*.fuzz.test.ts`), or the files you name, for a while with new cases:
//   pnpm fuzz [files or vitest options…]
// FUZZ_TIME_MS is the time for each property. docs/fuzzing.md says how to repeat a failure.
// With FUZZ_REPORT it also writes what failed to that file, for the nightly issues (scripts/test-issues.mjs).
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, relative} from 'node:path'
import {fileURLToPath} from 'node:url'

const MAX_MESSAGE = 4000
const DIED = 'Its process may have ended before it could say why, as when there’s no memory left. The run’s log says more.'

/** As code, also if there are backticks in it. */
const block = (text, language = '') => {
  const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map(({length}) => length + 1)))
  return `${fence}${language}\n${text}\n${fence}`
}

/** From vitest's JSON report: the name of each test that failed, or of a file that did, and in Markdown what it said and the
 *  command that repeats it. */
export const describeFailures = ({testResults = []}, root) =>
  testResults.filter(({status}) => status === 'failed').flatMap(({name, message, assertionResults}) => {
    const file = relative(root, name)
    const failed = assertionResults.filter(({status}) => status === 'failed')
    const ofFile = text => ({name: file, text: block(text)})
    if (!failed.length) return [ofFile(message.slice(0, MAX_MESSAGE) || DIED)]
    const isCutOff = assertionResults.some(({status}) => status === 'pending')
    return [...failed.map(({fullName, title, failureMessages}) => {
      const text = failureMessages.join('\n')
      const [, seed, path] = /\bseed: (-?\d+)(?:, path: "([^"]*)")?/.exec(text) ?? []
      const repeat = seed ? `${block(`FUZZ_SEED=${seed} ${path === undefined ? '' : `FUZZ_PATH="${path}" `}pnpm vitest run ${file} -t ${JSON.stringify(title)}`, 'bash')}\n\n` : ''
      return {name: fullName, text: `In \`${file}\`.\n\n${repeat}${block(text.slice(0, MAX_MESSAGE))}`}
    }), ...(isCutOff ? [ofFile(DIED)] : [])]
  })

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const given = process.argv.slice(2)
  const files = given.some(argument => !argument.startsWith('-')) ? given : [...given, '.fuzz.test.']
  const folder = mkdtempSync(join(tmpdir(), 'achat-fuzz-'))
  const report = join(folder, 'report.json')
  // Two at a time, because this computer is shared by other sessions.
  const options = ['--maxWorkers=2', '--reporter=default', '--reporter=json', `--outputFile=${report}`]
  const {status} = spawnSync('pnpm', ['vitest', 'run', ...options, ...files], {
    stdio: 'inherit', env: {FUZZ_TIME_MS: '15000', ...process.env},
  })
  if (status !== 0 && process.env.FUZZ_REPORT) {
    let failures = []
    try {
      failures = describeFailures(JSON.parse(readFileSync(report, 'utf8')), process.cwd())
    } catch {
      // It ended before it could say anything.
    }
    writeFileSync(process.env.FUZZ_REPORT, JSON.stringify(failures.length ? failures : [{name: ['pnpm fuzz', ...given].join(' '), text: 'No test says why. See the run’s log.'}]))
  }
  rmSync(folder, {recursive: true})
  process.exitCode = status ?? 1
}
