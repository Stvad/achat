#!/usr/bin/env node
// The full gate, for before a pull request. Runs everything independent at once. On GitHub other
// machines do the browser test, so there it's `--without test:browser`.
import {parseArgs} from 'node:util'
import {run, sumUp} from './tasks.mjs'

const {without = []} = parseArgs({options: {without: {type: 'string', multiple: true}}}).values

// These serve the built app, so they wait for the build and nothing else.
const DRIVEN = ['test:browser', 'test:push', 'test:claude'].filter(name => !without.includes(name))
const builtAndDriven = async () => {
  const build = await run('build')
  return build.ok ? [build, ...(await Promise.all(DRIVEN.map(name => run(name))))] : [build]
}

sumUp('check', (await Promise.all([run('typecheck'), run('lint'), run('test'), builtAndDriven()])).flat())
