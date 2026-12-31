#!/usr/bin/env node
// The full gate, for before a pull request. Runs everything independent at once. On GitHub other
// machines do the browser test, so there it's `--without test:browser`.
import {parseArgs} from 'node:util'
import {buildThen, run, sumUp} from './tasks.mjs'

const {without} = parseArgs({options: {without: {type: 'string'}}}).values
const driven = ['test:browser', 'test:push', 'test:claude', 'test:merge'].filter(name => name !== without)

sumUp('check', (await Promise.all([run('typecheck'), run('lint'), run('test'), run('test:engine'), buildThen(driven.map(name => [name]))])).flat())
