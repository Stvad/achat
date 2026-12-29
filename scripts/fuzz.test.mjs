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
  const failures = describeFailures(report, '/repo')
  expect(failures.map(({name}) => name)).toEqual(['group keeps "all" of it', 'group hangs', 'group goes wrong first', 'src/d.fuzz.test.ts', 'src/e.fuzz.test.ts', 'src/b.fuzz.test.ts'])
  const [{text: ofA}, {text: ofC}, {text: first}, ...ofFiles] = failures
  expect(ofA).toContain('FUZZ_SEED=-12 FUZZ_PATH="2:0:1" pnpm vitest run src/a.fuzz.test.ts -t "keeps \\"all\\" of it"')
  expect(ofA).toContain('Counterexample: [0]')
  expect(ofA).toContain('In `src/a.fuzz.test.ts`.')
  expect(ofC).toContain('FUZZ_SEED=7 pnpm vitest run src/c.fuzz.test.ts -t "hangs"')
  expect(first).toContain('src/d.fuzz.test.ts -t "goes wrong first"')
  expect(ofFiles.map(({text}) => text)).toEqual([expect.stringContaining('Its process may have ended'), expect.stringContaining('Its process may have ended'), expect.stringContaining('It didn’t even load.')])
})

it('shows a case with backticks in it as code, all of it', () => {
  const [{text}] = describeFailures({testResults: [{name: '/repo/a', status: 'failed', message: '', assertionResults: [failed('x', 'Counterexample: ["```", "@Ann"]')]}]}, '/repo')
  expect(text).toMatch(/\n````\nCounterexample: \["```", "@Ann"\]\n````$/)
})

it('lets the cases get as long as a test says', () => {
  expect(Math.max(...fc.sample(fc.array(fc.nat(), {maxLength: 40}), {numRuns: 200, seed: 1}).map(({length}) => length))).toBeGreaterThan(30)
})
