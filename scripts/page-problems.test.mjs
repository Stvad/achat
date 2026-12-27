// @vitest-environment node
import {EventEmitter} from 'node:events'
import {expect, it} from 'vitest'
import {notePageErrors} from './browser/problems.mjs'

const problemsAfter = (name, message) => {
  const [page, problems] = [new EventEmitter(), []]
  notePageErrors(page, problems)
  page.emit('pageerror', Object.assign(new Error(message), {name}))
  return problems
}

it.each(['Context is stopped', 'Internal error'])('what WebKit says about its cache is no fault of the page: %s', message => {
  expect(problemsAfter('Cache API operation failed', message)).toEqual([])
})

it('the same is one when nobody handled it', () => {
  expect(problemsAfter('Unhandled Promise Rejection', 'InvalidStateError: Context is stopped')).toEqual(['page error: InvalidStateError: Context is stopped'])
})
