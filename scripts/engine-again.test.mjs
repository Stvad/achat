// @vitest-environment node
import {expect, it} from 'vitest'
import {testsIn, timesIn} from './engine-again.mjs'

it('runs again the engine tests that changed, and nothing for what else did', () => {
  expect(testsIn(['engine-tests/pins.test.ts', 'engine-tests/achat.ts', 'src/chat/pins.test.ts', 'docs/engine-tests/old.test.ts', 'engine-tests/comparing-people.test.ts', ''])).toEqual(['pins.test.ts', 'comparing-people.test.ts'])
})

it('says how many times each test ran, also of one that never got its turn', () => {
  const ran = (...results) => ({assertionResults: results.map(([fullName, status]) => ({fullName, status}))})
  expect([...timesIn({testResults: [ran(['a', 'passed'], ['b', 'skipped'], ['c', 'pending']), ran(['b', 'failed'], ['a', 'passed'], ['c', 'skipped'])]})]).toEqual([['a', 2], ['b', 1], ['c', 0]])
})
