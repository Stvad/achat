// @vitest-environment node
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'

const workflow = readFileSync('.github/workflows/check.yml', 'utf8')
const [, ...jobs] = workflow.slice(workflow.indexOf('\njobs:\n')).split(/^ {2}(?=\w+:$)/m)
const jobCalled = name => jobs.find(job => job.startsWith(`${name}:`))
const listIn = (job, key) => new RegExp(`^ +${key}: \\[(.*)\\]$`, 'm').exec(job)[1].split(', ')

it('leaves nothing out on GitHub', () => {
  expect(jobCalled('rest')).toContain('- run: pnpm check --without test:browser\n')
  const browser = jobCalled('browser')
  expect(browser).toContain("- run: pnpm test:browser ${{ matrix.browser }} --part ${{ matrix.part }} ${{ github.event_name == 'pull_request' && '--again HEAD^1' || '' }}\n")
  expect(browser).toContain('fetch-depth: 2')
  expect(browser).toContain('      matrix:\n        browser: [chromium, webkit]\n        part: [1/3, 2/3, 3/3]\n    runs-on:')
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

it('gives pull requests and drafts fourteen machines at most, in turns, and never makes a deploy or a merge wait', () => {
  const draft = readFileSync('.github/workflows/draft.yml', 'utf8').split('\n  draft:\n')[1]
  const all = [jobCalled('rest'), jobCalled('browser'), draft]
  const groupsIn = (event_name, runs, jobs = all) => new Set(jobs.flatMap(job => {
    const [, group] = /^ {4}concurrency:.*\n {6}group: (.*)\n {6}queue: max\n/m.exec(job)
    const parts = job.includes('matrix:') ? ['chromium', 'webkit'].flatMap(browser => ['1/3', '2/3', '3/3'].map(part => ({browser, part}))) : [{}]
    // Every pull request here has an odd number: which one it is must not matter.
    return runs.flatMap(run => parts.map(matrix => new Function('github', 'matrix', 'endsWith', `return \`${group.replaceAll('${{', '${').replaceAll('}}', '}')}\``)({event_name, run_id: run * 1000, run_number: run, event: {number: 201}}, matrix, (text, end) => String(text).endsWith(end))))
  }))
  const runs = Array.from({length: 40}, (_, i) => 200 + i)
  expect(groupsIn('pull_request', runs).size).toBe(14)
  for (const job of all) for (const run of runs) {
    const [one, next] = [run, run + 1].map(each => groupsIn('pull_request', [each], [job]))
    expect([...one].filter(group => next.has(group)), `runs ${run} and ${run + 1}`).toEqual([])
  }
  for (const event of ['push', 'workflow_dispatch']) expect(groupsIn(event, runs).size).toBe(7 * runs.length)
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
  expect(last).toContain('    if: ${{ !cancelled() && ')
  expect(last).toContain(`[ "$RESULTS" = "${others.map(() => 'success').join(' ')}" ]`)
  expect(workflow).not.toContain('continue-on-error')
})
