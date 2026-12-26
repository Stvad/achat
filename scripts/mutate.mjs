#!/usr/bin/env node
// Breaks a file on purpose and says whether a test notices, then puts the file back:
//   pnpm mutate <file> <text to find> <text instead> <test file> [vitest options…]
// The last line is NOTICED, NOT NOTICED or NO ANSWER. Exit code 0, 1 or 2.
import {spawnSync} from 'node:child_process'
import {readFileSync, writeFileSync} from 'node:fs'

const [file, find, instead, ...test] = process.argv.slice(2)

const answer = (text, code) => {
  console.log(text)
  process.exit(code)
}
if (!test.length) answer('usage: pnpm mutate <file> <text to find> <text instead> <test file> [vitest options…]\nNO ANSWER', 2)

const original = readFileSync(file)
const parts = original.toString('utf8').split(find)
if (parts.length !== 2) answer(`The text is in ${file} ${parts.length - 1} times, not once.\nNO ANSWER`, 2)

const passes = () => {
  const {status, stdout, stderr} = spawnSync('pnpm', ['vitest', 'run', ...test], {encoding: 'utf8', env: {...process.env, NO_COLOR: '1'}})
  return {ok: status === 0, output: `${stdout}\n${stderr}`}
}
const before = passes()
if (!before.ok) answer(`${before.output}\nIt already fails without the change.\nNO ANSWER`, 2)

// Synchronous from here on, so that an interrupted run still gets to `finally`.
let after
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {})
try {
  writeFileSync(file, parts.join(instead))
  after = passes()
} finally {
  writeFileSync(file, original)
}
if (after.ok) answer('NOT NOTICED', 1)
if (!/Tests .*\d failed/.test(after.output)) answer(`${after.output}\nNo test failed, but they couldn’t run. Is it still valid code?\nNO ANSWER`, 2)
const failed = after.output.split('\n').filter(line => /^\s*(FAIL|\w*Error:|Counterexample:)/.test(line))
answer(`${[...new Set(failed)].slice(0, 12).join('\n')}\nNOTICED`, 0)
