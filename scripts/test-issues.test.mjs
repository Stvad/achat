// @vitest-environment node
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {describe, expect, it, onTestFinished} from 'vitest'
import {KINDS, planIssues, readFinds, writeIssues} from './test-issues.mjs'

const RUN = 'https://github.com/x/y/actions/runs/1'
const find = (name, text = 'It failed.') => ({name, text})

it('has an issue for each test, and a comment only where one is open for the same test', () => {
  const open = [{number: 5, title: 'Sync brake: many requests. Random test “asks seldom”'}, {number: 6, title: 'Random test fails: “asks”'}]
  expect(planIssues([find('asks seldom'), find('keeps all of it'), find('asks')], open, RUN)).toMatchObject([
    {number: 5}, {number: null, title: 'Random test fails: “keeps all of it”'}, {number: 6},
  ])
})

it('says once what several parts of a run say about the same', () => {
  const [only, ...others] = planIssues([find('a', 'First.'), find('a', 'Second.')], [], RUN)
  expect(others).toEqual([])
  for (const part of [RUN, 'https://github.com/x/y/blob/main/docs/fuzzing.md', 'First.', 'Second.']) expect(only.body).toContain(part)
})

it('finds the issue again of a test whose name is too long for a title', () => {
  const long = find('word '.repeat(80))
  const [{title}] = planIssues([long], [], RUN)
  expect(title.length).toBeLessThanOrEqual(256)
  expect(planIssues([long], [{number: 7, title}], RUN)).toMatchObject([{number: 7}])
})

it('doesn’t take a name that another one quotes for its own', () => {
  const [{title}] = planIssues([find('an off or “ask again” ends it')], [], RUN)
  expect(planIssues([find('ask again'), find('an off or “ask again” ends it')], [{number: 8, title}], RUN)).toMatchObject([{number: null}, {number: 8}])
})

it('loses no find when GitHub refuses something, and says what it refused', () => {
  const tryWith = refuses => {
    const written = []
    const errors = writeIssues([find('one', 'First.'), find('two', 'Second.'), find('three', 'Third.')], RUN, (args, input) => {
      if (refuses(args)) throw new Error('refused')
      if (args[1] === 'list') return '[{"number": 9, "title": "“three”"}]'
      written.push([args.slice(0, 3).join(' '), input?.split('\n').at(-1)])
    })
    return {written: written.filter(([what]) => what.startsWith('issue')), errors: errors.length}
  }
  const [one, two, three] = [['issue create --title', 'First.'], ['issue create --title', 'Second.'], ['issue comment 9', 'Third.']]
  expect(tryWith(() => false)).toEqual({written: [one, two, three], errors: 0})
  expect(tryWith(args => args[0] === 'label')).toEqual({written: [one, two, three], errors: 1})
  expect(tryWith(args => args.some(each => each.includes('“two”')))).toEqual({written: [one, three], errors: 1})
  expect(tryWith(args => args[1] === 'list')).toEqual({written: [one, two, ['issue create --title', 'Third.']], errors: 1})
})

it('says so when a report is cut off or there is none, and keeps the others', () => {
  expect(readFinds({'1.json': '[{"na', '2.json': JSON.stringify([find('one')])})).toMatchObject([{text: expect.stringContaining('1.json')}, {name: 'one'}])
  expect(readFinds({})).toMatchObject([{text: expect.stringContaining('no part')}])
})

it('does the same for the browser tests, apart from the random ones', () => {
  const calls = []
  writeIssues(readFinds({'finds.json': JSON.stringify([find('pins'), find('core')])}, KINDS.browser), RUN, (args, input) => {
    calls.push([args.join(' '), input])
    return '[{"number": 3, "title": "Browser test fails: “core”"}]'
  }, KINDS.browser)
  const [label, list, pins, core] = calls
  expect(label[0]).toContain('label create browser round')
  expect(list[0]).toContain('--label browser round')
  expect(pins).toEqual(['issue create --title Browser test fails: “pins” --label browser round --body-file -', expect.stringContaining('blob/main/docs/browser-rounds.md#when-it-found-something')])
  expect(core[0]).toBe('issue comment 3 --body-file -')
  expect(readFinds({}, KINDS.browser)).toMatchObject([{name: 'Browser round'}])
})

describe.each([['fuzz-nightly.yml', 'Nightly fuzz run failed'], ['browser-round.yml', 'Browser round failed']])('starting the session that looks into it (%s)', (workflow, SAYS) => {
  const [before, job] = readFileSync(`.github/workflows/${workflow}`, 'utf8').split(/^ {2}triage:\n/m)
  const [, script] = /^ {6}- run: \|\n((?: {10}.*\n)+)/m.exec(job)

  /** The step itself, with a stand-in for curl that notes each call. */
  const start = (env, exitCode = 0) => {
    const folder = mkdtempSync(join(tmpdir(), 'achat-triage-'))
    onTestFinished(() => rmSync(folder, {recursive: true}))
    writeFileSync(join(folder, 'calls'), '')
    writeFileSync(join(folder, 'curl'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${folder}/calls'\nexit ${exitCode}\n`, {mode: 0o755})
    const {status, stdout} = spawnSync('bash', ['-e', '-c', script], {encoding: 'utf8', env: {PATH: `${folder}:${process.env.PATH}`, RUN, ...env}})
    return {status, stdout, calls: readFileSync(join(folder, 'calls'), 'utf8').split('\n').filter(Boolean)}
  }
  const secrets = {FIRE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire', FIRE_TOKEN: 'token'}
  /** Its options are what keeps the answer and the address out of the log, and makes it fail for a refusal. */
  const CALL = String.raw`--silent --fail --output /dev/null --write-out The answer was %{http_code}.\n --max-time 60 --header Authorization: Bearer token --header anthropic-version: 2026-10-21 --header Content-Type: application/json --data {"text": "${SAYS}: ${RUN}"} --url ${secrets.FIRE_URL}`

  it('calls once, says nothing of its own, and fails if the call does', () => {
    expect(start(secrets)).toEqual({status: 0, stdout: '', calls: [CALL]})
    expect(start(secrets, 22)).toEqual({status: 22, stdout: '', calls: [CALL]})
  })

  it('says in one line that a secret is missing, and that’s fine', () => {
    for (const env of [{}, {...secrets, FIRE_TOKEN: ''}, {...secrets, FIRE_URL: ''}])
      expect(start(env)).toEqual({status: 0, calls: [], stdout: expect.stringMatching(/^Nobody looks into it.*\n$/)})
  })

  it('sends the token nowhere else', () => {
    for (const url of ['http://api.anthropic.com/v1/claude_code/routines/trig_1/fire', 'https://api.anthropic.com.x.example/v1/claude_code/routines/trig_1/fire', 'https://claude.ai/code/routines/trig_1', `${secrets.FIRE_URL}\n`])
      expect(start({...secrets, FIRE_URL: url})).toEqual({status: 1, calls: [], stdout: 'FUZZ_TRIAGE_FIRE_URL isn’t the address that starts a routine.\n'})
  })

  it('has the token where nothing from the repository runs, and nothing else may be done', () => {
    expect(before).not.toMatch(/secrets\b|environment:/)
    expect(job).toContain('\n    permissions: {}\n    environment:\n      name: fuzz-triage\n      deployment: false\n    steps:\n')
    expect(job).not.toContain('continue-on-error')
    expect(job.match(/^ {6}- .*/gm)).toEqual(['      - run: |'])
  })
})

describe('when that session is started', () => {
  const jobIn = workflow => readFileSync(`.github/workflows/${workflow}`, 'utf8').split(/^ {2}triage:\n/m)[1]
  const runs = (job, needs, {event_name = 'schedule', run_attempt = 1, ref = 'refs/heads/main', isCancelled = false} = {}) =>
    new Function('needs', 'github', 'cancelled', `return ${/^ {4}if: \$\{\{ (.*) \}\}$/m.exec(job)[1]}`)(needs, {event_name, run_attempt, ref}, () => isCancelled)
  const NOT_THEN = [{event_name: 'workflow_dispatch'}, {run_attempt: 2}, {isCancelled: true}]

  it('is after the issues, once for each night with a failure', () => {
    const job = jobIn('fuzz-nightly.yml')
    expect(job).toContain('\n    needs: [fuzz, say]\n')
    expect(['failure', 'cancelled', 'success'].map(result => runs(job, {fuzz: {result}}))).toEqual([true, true, false])
    expect(NOT_THEN.map(how => runs(job, {fuzz: {result: 'failure'}}, how))).toEqual([false, false, false])
  })

  it('is once for each round of the browser tests that found something new, or what fails for hours would start one each time', () => {
    const job = jobIn('browser-round.yml')
    expect(job).toContain('\n    needs: say\n')
    const ofPush = {event_name: 'push'}
    expect([{new: 'yes'}, {new: ''}, {}].map(outputs => runs(job, {say: {outputs}}, ofPush))).toEqual([true, false, false])
    expect([...NOT_THEN, {ref: 'refs/heads/claude/try'}].map(how => runs(job, {say: {outputs: {new: 'yes'}}}, {...ofPush, ...how}))).toEqual([false, false, false, false])
  })

  it.each([
    ['one is new', '[]', false, 'new=yes\n'], ['all are open already', '[{"number": 3, "title": "Browser test fails: “pins”"}]', false, ''],
    ['one is new and may wait', '[]', true, ''], ['only the one about held back answers is open', '[{"number": 3, "title": "Browser test fails: “pins with answers held back”"}]', false, 'new=yes\n'],
  ])('hears whether an issue is new: %s', (_, open, mayWait, said) => {
    const folder = mkdtempSync(join(tmpdir(), 'achat-new-'))
    onTestFinished(() => rmSync(folder, {recursive: true}))
    const [finds, output] = [join(folder, 'finds'), join(folder, 'output')]
    mkdirSync(finds)
    writeFileSync(join(finds, 'finds.json'), JSON.stringify([{...find('pins'), mayWait}]))
    writeFileSync(output, '')
    // It reads what it's given, as the real one does, or that can end in a broken pipe.
    writeFileSync(join(folder, 'gh'), `#!/bin/sh\n[ "$2" = list ] && echo '${open}'\ncat > /dev/null\n`, {mode: 0o755})
    const {status, stderr} = spawnSync(process.execPath, ['scripts/test-issues.mjs', finds, RUN, '--browser'], {encoding: 'utf8', env: {PATH: `${folder}:${process.env.PATH}`, GITHUB_OUTPUT: output}})
    expect([status, stderr, readFileSync(output, 'utf8')]).toEqual([0, '', said])
  })
})
