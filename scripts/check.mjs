#!/usr/bin/env node
// The full gate, for before a commit. Runs everything independent at once. On GitHub other machines
// do the browser test, so there it's `--without test:browser`.
// The last line is always `check: PASS` or `check: FAIL (<tasks>)`: read that line, because
// a pipe reports the exit code of its last stage, not of this script.
import {spawn} from 'node:child_process'
import {parseArgs} from 'node:util'

const {without = []} = parseArgs({options: {without: {type: 'string', multiple: true}}}).values

const run = name =>
  new Promise(resolve => {
    const started = performance.now()
    const child = spawn('pnpm', ['run', name], {stdio: ['ignore', 'pipe', 'pipe']})
    let output = ''
    child.stdout.on('data', chunk => (output += chunk))
    child.stderr.on('data', chunk => (output += chunk))
    child.on('close', code => {
      console.log(`[check] ${name} ${code === 0 ? 'passed' : 'FAILED'} (${((performance.now() - started) / 1000).toFixed(1)}s)`)
      if (code !== 0) console.log(output)
      resolve({name, ok: code === 0})
    })
  })

// These serve the built app, so they wait for the build and nothing else.
const DRIVEN = ['test:browser', 'test:push', 'test:claude'].filter(name => !without.includes(name))
const builtAndDriven = async () => {
  const build = await run('build')
  return build.ok ? [build, ...(await Promise.all(DRIVEN.map(run)))] : [build]
}

const results = (await Promise.all([run('typecheck'), run('lint'), run('test'), builtAndDriven()])).flat()
const failed = results.filter(result => !result.ok).map(result => result.name)
console.log(failed.length ? `check: FAIL (${failed.join(', ')})` : 'check: PASS')
process.exitCode = failed.length ? 1 : 0
