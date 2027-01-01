#!/usr/bin/env node
// The full gate, for before a pull request. Runs everything independent at once. On GitHub the browser test has machines of its own, and
// the others are spread over six: `--part 1/6`.
import {parseArgs} from 'node:util'
import {buildThen, run, sumUp} from './tasks.mjs'

const NEEDS_BUILD = ['test:browser', 'test:push', 'test:claude', 'test:merge']
export const ALL = [['typecheck'], ['lint'], ['test'], ['test:engine'], ...NEEDS_BUILD.map(name => [name])]
/** So that they take about equally long. The engine tests have three machines to themselves, because they keep all four processors busy. */
export const PARTS = {
  '1/6': [['test:engine', '--shard', '1/3']],
  '2/6': [['test:engine', '--shard', '2/3']],
  '3/6': [['test:engine', '--shard', '3/3']],
  '4/6': [['test', '--shard', '1/3'], ['test:push'], ['test:claude'], ['test:merge']],
  '5/6': [['test', '--shard', '2/3'], ['typecheck'], ['lint']],
  '6/6': [['test', '--shard', '3/3']],
}

if (import.meta.main) {
  const {part} = parseArgs({options: {part: {type: 'string'}}}).values
  const tasks = part === undefined ? ALL : PARTS[part]
  if (!tasks) throw new Error(`There is no part ${part}.`)
  const built = tasks.filter(([name]) => NEEDS_BUILD.includes(name))
  sumUp('check', (await Promise.all([
    ...tasks.filter(task => !built.includes(task)).map(task => run(...task)),
    buildThen(built),
  ])).flat())
}
