#!/usr/bin/env node
// The full gate, for before a pull request. Runs everything independent at once. On GitHub other
// machines do the unit tests and the browser test, so there it's `--without test --without test:browser`.
import {parseArgs} from 'node:util'
import {buildThen, run, sumUp} from './tasks.mjs'

const {without} = parseArgs({options: {without: {type: 'string', multiple: true, default: []}}}).values
const wanted = names => names.filter(name => !without.includes(name))

sumUp('check', (await Promise.all([
  ...wanted(['typecheck', 'lint', 'test', 'test:engine']).map(name => run(name)),
  buildThen(wanted(['test:browser', 'test:push', 'test:claude', 'test:merge']).map(name => [name])),
])).flat())
