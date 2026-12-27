import fc from 'fast-check'
import {expect, it} from 'vitest'
import '../src/fuzz.testing'
import {describeFailures} from './fuzz.mjs'

const failed = (title, message) => ({status: 'failed', title, fullName: `group ${title}`, failureMessages: [message]})

it('says how to repeat each failure, and nothing about what passed', () => {
  const report = {testResults: [
    {name: '/repo/src/good.fuzz.test.ts', status: 'passed', assertionResults: [{status: 'passed', title: 'fine'}]},
    {name: '/repo/src/a.fuzz.test.ts', status: 'failed', message: '', assertionResults: [
      {status: 'passed', title: 'fine'},
      failed('keeps "all" of it', 'Error: Property failed after 3 tests\n{ seed: -12, path: "2:0:1", endOnFailure: true }\nCounterexample: [0]'),
    ]},
    {name: '/repo/src/c.fuzz.test.ts', status: 'failed', message: '', assertionResults: [failed('hangs', 'Error: Property interrupted after 1 tests\n{ seed: 7 }')]},
    {name: '/repo/src/d.fuzz.test.ts', status: 'failed', message: '', assertionResults: [failed('goes wrong first', 'Error: { seed: 5 }'), {status: 'pending', title: 'fine'}]},
    {name: '/repo/src/e.fuzz.test.ts', status: 'failed', message: '', assertionResults: []},
    {name: '/repo/src/b.fuzz.test.ts', status: 'failed', message: 'It didn’t even load.', assertionResults: []},
  ]}
  const text = describeFailures(report, '/repo')
  expect(text).toContain('FUZZ_SEED=-12 FUZZ_PATH="2:0:1" pnpm vitest run src/a.fuzz.test.ts -t "keeps \\"all\\" of it"')
  expect(text).toContain('Counterexample: [0]')
  expect(text).toContain('FUZZ_SEED=7 pnpm vitest run src/c.fuzz.test.ts -t "hangs"')
  expect(text).toContain('It didn’t even load.')
  expect(text).toContain('src/d.fuzz.test.ts -t "goes wrong first"')
  for (const file of ['d', 'e']) expect(text).toMatch(new RegExp(`### src/${file}\\.fuzz\\.test\\.ts\\s+\`\`\`\\s+Its process may have ended`))
  expect(text).not.toContain('good')
  expect(text).not.toContain('fine')
})

it('lets the cases get as long as a test says', () => {
  expect(Math.max(...fc.sample(fc.array(fc.nat(), {maxLength: 40}), {numRuns: 200, seed: 1}).map(({length}) => length))).toBeGreaterThan(30)
})
