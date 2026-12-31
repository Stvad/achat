// @vitest-environment node
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'

const workflow = readFileSync('.github/workflows/check.yml', 'utf8')
const [, ...jobs] = workflow.slice(workflow.indexOf('\njobs:\n')).split(/^ {2}(?=\w+:$)/m)
const jobCalled = name => jobs.find(job => job.startsWith(`${name}:`))
const listIn = (job, key) => new RegExp(`^ +${key}: \\[(.*)\\]$`, 'm').exec(job)?.[1].split(', ') ?? []
const draftJobs = readFileSync('.github/workflows/draft.yml', 'utf8').split('\njobs:\n')[1].split(/^ {2}(?=\w+:$)/m).filter(Boolean)
/** What each of a job's machines is told to do. */
const machinesOf = job => {
  const [browsers, parts] = [listIn(job, 'browser'), listIn(job, 'part')]
  return (parts.length ? parts : [null]).flatMap(part => (browsers.length ? browsers : [null]).map(browser => ({browser, part})))
}

it('leaves nothing out on GitHub', () => {
  expect(jobCalled('rest')).toContain('- run: pnpm check --without test --without test:browser\n')
  expect(jobCalled('unit')).toContain('- run: pnpm test --shard ${{ matrix.part }}\n')
  const browser = jobCalled('browser')
  expect(browser).toContain('- run: pnpm test:browser ${{ matrix.browser }} --part ${{ matrix.part }}\n')
  expect(browser).toContain('        browser: [chromium, webkit]\n')
  for (const job of [jobCalled('unit'), browser]) {
    const parts = listIn(job, 'part')
    expect(parts.length).toBeGreaterThan(1)
    expect(parts).toEqual(parts.map((_, i) => `${i + 1}/${parts.length}`))
    expect(job).not.toMatch(/\b(exclude|include):/)
  }
  // What is skipped counts as passed. For a draft it's every job, and then the run says that it was skipped.
  for (const job of jobs) expect(job).toMatch(/^ {4}if: \$\{\{ (!cancelled\(\) && )?!github\.event\.pull_request\.draft \}\}$/m)
  expect(workflow.match(/\bif: /g)).toHaveLength(jobs.length)
  expect(workflow).toContain('\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]')
})

it('never has a run that leaves everything out cancel one that doesn’t', () => {
  const [, group] = /^ {2}group: check-\$\{\{ (.*) \}\}\n/m.exec(workflow)
  const groupOf = (event_name, draft) => new Function('github', `return ${group}`)({event_name, ref: 'the pull request', run_id: 'this run', event: draft === undefined ? {pull_request: {}} : {pull_request: {draft}}})
  expect([groupOf('pull_request', false), groupOf('pull_request', true), groupOf('push'), groupOf('workflow_dispatch')]).toEqual(['the pull request', 'this run', 'this run', 'this run'])
})

it('gives pull requests and drafts thirteen machines at most, in turns, and never makes a deploy or a merge wait', () => {
  const groupsIn = (event_name, runs, jobs) => jobs.flatMap(job => {
    const [, group] = /^ {4}concurrency:.*\n {6}group: (.*)\n {6}queue: max\n/m.exec(job)
    return runs.flatMap(run => machinesOf(job).map(matrix =>
      new Function('github', 'matrix', `return \`${group.replaceAll('${{', '${').replaceAll('}}', '}')}\``)({event_name, run_id: run}, matrix)))
  })
  const [runs, checking] = [[201, 202, 203], jobs.filter(job => !job.startsWith('check:'))]
  const ofOne = new Set(groupsIn('pull_request', [201], checking))
  expect(ofOne.size).toBe(13)
  expect(groupsIn('pull_request', [201], checking)).toHaveLength(13) // its own don't wait for each other
  expect(new Set(groupsIn('pull_request', runs, [...checking, ...draftJobs]))).toEqual(ofOne)
  for (const event of ['push', 'workflow_dispatch']) expect(new Set(groupsIn(event, runs, checking)).size).toBe(13 * runs.length)
})

it('checks a draft with the same commands, only without browsers, and never as a check that counts', () => {
  const without = (job, what) => job.split('\n').filter(line => !what.test(line)).join('\n').trim()
  expect(draftJobs.map(job => without(job, /^ {4}if: /))).toEqual([jobCalled('rest'), jobCalled('unit')].map(job => without(job, /^ {4}if: /)))
  for (const job of draftJobs) expect(job).toContain('    if: github.event.pull_request.draft\n')
  expect(draftJobs.some(job => job.startsWith('check:'))).toBe(false)
})

it('passes on GitHub only if every job did', () => {
  const others = jobs.map(job => job.split(':', 1)[0]).filter(name => name !== 'check')
  const last = jobCalled('check')
  expect(listIn(last, 'needs')).toEqual(others)
  expect(last).toContain('    if: ${{ !cancelled() && ')
  expect(last).toContain(`[ "$RESULTS" = "${others.map(() => 'success').join(' ')}" ]`)
  expect(workflow).not.toContain('continue-on-error')
})
