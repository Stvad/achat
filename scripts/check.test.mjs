// @vitest-environment node
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {BySize} from '../engine-tests/spread.ts'
import {partsFor} from './browser/parts.mjs'
import {ALL, PARTS} from './check.mjs'

const workflow = readFileSync('.github/workflows/check.yml', 'utf8')
const [, ...jobs] = workflow.slice(workflow.indexOf('\njobs:\n')).split(/^ {2}(?=[\w-]+:$)/m)
const jobCalled = name => jobs.find(job => job.startsWith(`${name}:`))
const listIn = (job, key) => new RegExp(`^ +${key}: \\[(.*)\\]$`, 'm').exec(job)?.[1].split(', ') ?? [null]
const draftJobs = readFileSync('.github/workflows/draft.yml', 'utf8').split('\njobs:\n')[1].split(/^ {2}(?=[\w-]+:$)/m).filter(Boolean)
const commandsOf = job => [...job.matchAll(/^ {6}(?:- | {2})run: (.*)$/gm)].map(([, command]) => command)
/** As many as there can be at all. */
const MOST_PARTS = partsFor([{}], {webkit: {any: 1e6}})
const partsIn = job => (job.includes('part: ${{ fromJSON(needs.plan.outputs.parts) }}') ? MOST_PARTS : listIn(job, 'part'))
/** What each of a job's machines is told to do. */
const machinesOf = job => listIn(job, 'browser').flatMap(browser => partsIn(job).map(part => ({browser, part})))

it('leaves nothing out on GitHub', () => {
  // With these tests here: they'd be missing, too, if they were only in a part that's left out.
  expect(commandsOf(jobCalled('fast'))).toEqual(['pnpm test scripts/check.test.mjs', 'pnpm check --part ${{ matrix.part }}', "pnpm test:engine:again ${{ github.event_name == 'pull_request' && 'HEAD^1' || '' }}"])
  expect(listIn(jobCalled('fast'), 'part')).toEqual(Object.keys(PARTS))
  const browser = jobCalled('browser')
  expect(commandsOf(browser)).toEqual(['pnpm build', `'[ -z "$SINCE" ] || git fetch --quiet --depth 1 --filter=blob:none origin "$SINCE"'`, 'pnpm test:browser ${{ matrix.browser }} --part ${{ matrix.part }} --since "$SINCE"'])
  expect(listIn(browser, 'browser')).toEqual(['chromium', 'webkit'])
  expect(commandsOf(jobCalled('plan'))).toEqual([commandsOf(browser)[1], 'node scripts/browser/parts.mjs "$SINCE" >> "$GITHUB_OUTPUT"'])
  const sinceIn = job => /^ {6}SINCE: .*$/m.exec(job)[0]
  expect(sinceIn(jobCalled('plan')), 'or the two would choose differently').toBe(sinceIn(browser))
  for (const job of [jobCalled('fast'), browser]) {
    const parts = partsIn(job)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts).toEqual(parts.map((_, i) => `${i + 1}/${parts.length}`))
    expect(job).not.toMatch(/\b(exclude|include):/)
  }
  expect(workflow).not.toContain('shell: ')
  // What is skipped counts as passed. For a draft it's every job, and then the run says that it was skipped.
  for (const job of jobs) expect(job).toMatch(/^ {4}if: \$\{\{ (!cancelled\(\) && )?!github\.event\.pull_request\.draft \}\}$/m)
  expect(workflow.match(/\bif: /g)).toHaveLength(jobs.length)
  expect(workflow).toContain('\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]')
})

it('has all but the browser tests in one part or another, and of what’s split each piece once', () => {
  const spread = Object.groupBy(Object.values(PARTS).flat(), ([name]) => name)
  expect(Object.keys(spread).sort()).toEqual(ALL.map(([name]) => name).filter(name => name !== 'test:browser').sort())
  for (const [name, tasks] of Object.entries(spread)) {
    const pieces = tasks.map(([, ...args]) => args.join(' ')).sort()
    expect(pieces, name).toEqual(tasks.length === 1 ? [''] : tasks.map((_, i) => `--shard ${i + 1}/${tasks.length}`))
  }
})

it.each([['test', 'scripts/check.test.mjs', []], ['test:engine', 'spread.test.ts', ['--config', 'engine-tests/vitest.config.ts']]])('has each file of %s in one of its pieces', (task, one, config) => {
  const list = (...args) => spawnSync('node_modules/.bin/vitest', ['list', '--filesOnly', ...config, ...args], {encoding: 'utf8'}).stdout.trim().split('\n').sort()
  const all = list()
  expect(all).toContainEqual(expect.stringMatching(new RegExp(`(^|/)${one}$`)))
  expect(Object.values(PARTS).flat().filter(([name]) => name === task).flatMap(([, ...args]) => list(...args)).sort()).toEqual(all)
})

it('deals them out by size, in whatever order a machine finds them', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-sizes-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  const files = Object.entries({a: 50, b: 7, c: 40, d: 7, e: 30}).map(([name, size]) => {
    writeFileSync(join(folder, name), 'x'.repeat(size))
    return {moduleId: join(folder, name)}
  })
  const half = async (index, given) => (await new BySize({config: {shard: {index, count: 2}}}).shard(given)).map(({moduleId}) => basename(moduleId)).join('')
  for (const given of [files, files.toReversed()]) expect([await half(1, given), await half(2, given)]).toEqual(['aed', 'cb'])
})

it('runs each task of a part, builds first for those that need it, and fails if one does', () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-check-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  writeFileSync(join(folder, 'pnpm'), `#!/bin/sh\necho "$*" >> '${folder}/calls'\n[ "$2" != "$FAILS" ]\n`, {mode: 0o755})
  const check = (args, FAILS = '') => {
    writeFileSync(join(folder, 'calls'), '')
    const {status, stdout} = spawnSync(process.execPath, ['scripts/check.mjs', ...args], {encoding: 'utf8', env: {...process.env, PATH: `${folder}:${process.env.PATH}`, FAILS}})
    return {status, says: stdout.trim().split('\n').at(-1), calls: readFileSync(join(folder, 'calls'), 'utf8').trim().split('\n').sort()}
  }
  const asked = tasks => tasks.map(task => ['run', ...task].join(' '))
  for (const [part, tasks] of [...Object.entries(PARTS), [null, ALL]]) {
    const needsBuild = tasks.some(([name]) => name === 'test:push')
    expect(check(part ? ['--part', part] : [])).toEqual({status: 0, says: 'check: PASS', calls: [...asked(tasks), ...(needsBuild ? ['run build'] : [])].sort()})
  }
  expect(check(['--part', '3/3'], 'test')).toMatchObject({status: 1, says: 'check: FAIL (test)'})
  expect(check(['--part', '1/3'], 'build')).toMatchObject({status: 1, says: 'check: FAIL (build)'})
  expect(check(['--part', '4/3']).status).toBe(1)
})

it('gives the small machines only what they can finish: GitHub ends their jobs after 15 minutes, whatever limit stands there', () => {
  const folder = '.github/workflows/'
  const jobsIn = file => readFileSync(folder + file, 'utf8').split(/^ {2}(?=[\w-]+:$)/m).map(job => [`${file} ${job.split(':')[0]}`, job])
  const small = readdirSync(folder).flatMap(jobsIn).filter(([, job]) => /^ {4}runs-on:.*ubuntu-slim/m.test(job))
    .map(([name, job]) => [name, Number(/^ {4}timeout-minutes: (\d+)/m.exec(job)?.[1] ?? Infinity)])
  expect(small.length).toBeGreaterThan(0)
  expect(small.filter(([, minutes]) => minutes > 15)).toEqual([])
})

it('leaves browser tests to the rounds on main only by what changed since a commit that it names, and says which one', () => {
  const commit = 'a'.repeat(40)
  const evaluate = (expression, github, inputs) => new Function('github', 'inputs', 'format', `return ${expression}`)(github, inputs, (text, value) => text.replace('{0}', value))
  const [, title] = /^run-name: (.*)$/m.exec(workflow)
  const [, since] = /^ {6}SINCE: \$\{\{ (.*) \}\}$/m.exec(jobCalled('browser'))
  const says = (event, inputs) => {
    const github = {ref_name: 'main', event}
    return [title.replaceAll(/\$\{\{ (.*?) \}\}/g, (_, expression) => evaluate(expression, github, inputs)), evaluate(since, github, inputs) ?? '']
  }
  expect(says({pull_request: {title: 'Emoji', base: {sha: commit}}}, {})).toEqual([`Emoji · since ${commit}`, commit])
  expect(says({pull_request: {}}, {since: commit})).toEqual([`main · since ${commit}`, commit])
  expect(says({pull_request: {base: {}}}, {since: ''})).toEqual(['main · all', ''])
  expect(readFileSync('.github/workflows/deploy.yml', 'utf8')).toMatch(/uses: \.\/\.github\/workflows\/check\.yml\n {4}with:\n {6}since: \$\{\{ needs\.same\.outputs\.live \}\}\n/)
})

it('has the rounds on main run all browser tests, those that a change left out as well', () => {
  const round = readFileSync('.github/workflows/browser-round.yml', 'utf8')
  expect(round).toContain('pnpm test:browser "$BROWSER" --part "$PART"\n')
  expect(round).not.toContain('--since')
})

it('never has a run that leaves everything out cancel one that doesn’t', () => {
  const [, group] = /^ {2}group: check-\$\{\{ (.*) \}\}\n/m.exec(workflow)
  const groupOf = (event_name, draft) => new Function('github', `return ${group}`)({event_name, ref: 'the pull request', run_id: 'this run', event: draft === undefined ? {pull_request: {}} : {pull_request: {draft}}})
  expect([groupOf('pull_request', false), groupOf('pull_request', true), groupOf('push'), groupOf('workflow_dispatch')]).toEqual(['the pull request', 'this run', 'this run', 'this run'])
})

it('gives pull requests and drafts sixteen machines at most, in turns, and never makes a deploy or a merge wait', () => {
  const groupsIn = (event_name, runs, jobs) => jobs.flatMap(job => {
    const [, group] = /^ {4}concurrency:.*\n {6}group: (.*)\n {6}queue: max\n/m.exec(job)
    return runs.flatMap(run => machinesOf(job).map((matrix, i) =>
      new Function('github', 'matrix', 'strategy', 'endsWith', `return \`${group.replaceAll('${{', '${').replaceAll('}}', '}').replace('strategy.job-index', "strategy['job-index']")}\``)({event_name, run_id: run * 1000, run_number: run}, matrix, {'job-index': i}, (text, end) => String(text).endsWith(end))))
  })
  const [runs, checking] = [Array.from({length: 40}, (_, i) => 200 + i), [jobCalled('fast'), jobCalled('browser')]]
  expect(new Set(groupsIn('pull_request', [200], checking)).size).toBe(13) // its own don't wait for each other
  expect(new Set(groupsIn('pull_request', runs, [...checking, ...draftJobs])).size).toBe(16)
  // Two in a row do without the browsers at the same time, as drafts are.
  for (const run of runs) expect(new Set(groupsIn('pull_request', [run, run + 1], draftJobs)).size, `runs ${run} and ${run + 1}`).toBe(6)
  for (const event of ['push', 'workflow_dispatch']) expect(new Set(groupsIn(event, runs, checking)).size).toBe(13 * runs.length)
})

it('checks a draft with the same commands, only without browsers, and never as a check that counts', () => {
  const withoutIf = job => job.replace(/^ {4}if: .*\n/m, '').trim()
  expect(draftJobs.map(withoutIf)).toEqual([jobCalled('fast')].map(withoutIf))
  for (const job of draftJobs) expect(job).toContain('    if: github.event.pull_request.draft\n')
  expect(draftJobs.some(job => job.startsWith('check:'))).toBe(false)
})

it('ends what still runs for a draft once it’s ready, or the check would wait behind the same tests', () => {
  const draft = readFileSync('.github/workflows/draft.yml', 'utf8')
  expect(draft).toContain('\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]')
  expect(draft).toContain('\nconcurrency:\n  group: draft-${{ github.ref }}\n  cancel-in-progress: true\n')
})

it('passes on GitHub only if every job did', () => {
  const others = jobs.map(job => job.split(':', 1)[0]).filter(name => name !== 'check')
  const last = jobCalled('check')
  expect(listIn(last, 'needs')).toEqual(others)
  expect(last).toContain('    if: ${{ !cancelled() && ')
  expect(commandsOf(last)).toEqual([`'[ "$RESULTS" = "${others.map(() => 'success').join(' ')}" ]'`])
  expect(last).toContain("          RESULTS: ${{ join(needs.*.result, ' ') }}\n")
  expect(workflow).not.toContain('continue-on-error')
})
