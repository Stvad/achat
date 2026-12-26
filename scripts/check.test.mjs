// @vitest-environment node
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'

const workflow = readFileSync('.github/workflows/check.yml', 'utf8')
const [, ...jobs] = workflow.slice(workflow.indexOf('\njobs:\n')).split(/^ {2}(?=\w+:$)/m)
const jobCalled = name => jobs.find(job => job.startsWith(`${name}:`))
const listIn = (job, key) => new RegExp(`^ +${key}: \\[(.*)\\]$`, 'm').exec(job)[1].split(', ')

const NO_DRAFT = `    if: ${'${{ !github.event.pull_request.draft }}'}`

it('leaves nothing out on GitHub', () => {
  expect(jobCalled('rest')).toContain('- run: pnpm check --without test:browser\n')
  const browser = jobCalled('browser')
  expect(browser).toContain('- run: pnpm test:browser ${{ matrix.browser }} --part ${{ matrix.part }}\n')
  expect(browser).toContain('      matrix:\n        browser: [chromium, webkit]\n        part: [1/3, 2/3, 3/3]\n    runs-on:')
  // A step or job that is skipped counts as passed. So for a draft it's all of them, and then the run says that it was skipped.
  expect(workflow.match(/^.*\bif: .*$/gm)).toEqual([NO_DRAFT, NO_DRAFT, `    if: ${'${{ always() && !github.event.pull_request.draft }}'}`])
  expect(jobs).toHaveLength(3)
  expect(workflow).toContain('\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]')
})

it('lets at most two pull requests at a time use browsers, and never has another one wait', () => {
  const [, group] = /^    concurrency:\n      group: \$\{\{ (.*) \}\}\n      queue: max\n/m.exec(jobCalled('browser'))
  const slot = (event_name, number, part = '1/3') => new Function('github', 'matrix', 'endsWith', 'format', `return ${group}`)(
    {event_name, run_id: number * 1000, event: {number}}, {browser: 'webkit', part}, (text, end) => String(text).endsWith(end), (text, ...values) => text.replace(/\{(\d)\}/g, (_, i) => values[i]))
  const numbers = Array.from({length: 40}, (_, i) => 200 + i)
  expect(new Set(numbers.map(number => slot('pull_request', number))).size).toBe(2)
  expect(slot('pull_request', 201)).not.toBe(slot('pull_request', 201, '2/3'))
  for (const event of ['push', 'workflow_dispatch']) expect(new Set(numbers.map(number => slot(event, number))).size).toBe(40)
})

it('checks a draft with the same commands, only without browsers, and never as a check that counts', () => {
  const steps = job => job.slice(job.indexOf('    steps:\n')).trim()
  const [, draft] = readFileSync('.github/workflows/draft.yml', 'utf8').split('\n  draft:\n')
  expect(steps(draft)).toBe(steps(jobCalled('rest')))
  expect(draft).toContain('    if: github.event.pull_request.draft\n')
})

it('passes on GitHub only if every job did', () => {
  const others = jobs.map(job => job.split(':', 1)[0]).filter(name => name !== 'check')
  const last = jobCalled('check')
  expect(listIn(last, 'needs')).toEqual(others)
  expect(last).toContain('always()')
  expect(last).toContain(`[ "$RESULTS" = "${others.map(() => 'success').join(' ')}" ]`)
  expect(workflow).not.toContain('continue-on-error')
})
