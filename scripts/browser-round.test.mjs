// @vitest-environment node
import {execFileSync, spawnSync} from 'node:child_process'
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {entryOf, findsOf, mergesBefore, readReport, show, sumUp} from './browser-round.mjs'

const run = (scenario, failed = null, seed = null, browserName = 'webkit') => ({scenario, browserName, seed, failed})
const report = (...runs) => ({isOver: true, runs})
const part = (first, again = null) => ({first, again})
const good = part(report(run('core')))
const THREE = [1, 2, 3]

it('tells what broke from what isn’t steady', () => {
  const round = sumUp([
    part(report(run('pins', 'Timed out waiting for the news\nmore'), run('core')), report(...THREE.map(() => run('pins', 'no')))),
    part(report(run('pins', 'no', 7), run('place', 'no', null, 'chromium')), report(run('pins', 'no', 7), run('pins', null, 7), run('pins', null, 7))),
  ], 2)
  expect(round).toMatchObject({runs: 4, isGood: false, missing: 0})
  expect(round.failed.map(({scenario, seed, tries, failedAgain}) => [scenario, seed, failedAgain, tries])).toEqual([['pins', null, 3, 3], ['pins', 7, 1, 3], ['place', null, 0, 0]])
  const text = show(round)
  expect(text.match(/isn’t by chance/g)).toHaveLength(1) // not said of what failed only now and then
  for (const words of ['3 of 4 runs failed', 'Failed each time again', 'Failed 1 of 3 times again', 'It wasn’t tried again', 'LATE=7 node scripts/browser-test.mjs webkit --only pins', '> `Timed out waiting for the news`\n']) expect(text).toContain(words)
})

it('is good only if every part got through and all passed', () => {
  expect(sumUp([good, good], 2).isGood).toBe(true)
  expect(show(sumUp([good, good], 2))).toBe('All 2 runs passed.')
  expect(sumUp([good], 1, 'failure').isGood).toBe(false)
  expect(show(sumUp([good], 1, 'failure'))).toContain('went wrong apart from its tests')
  for (const other of [part(null), part({isOver: false, runs: [run('pins')]})]) {
    expect(sumUp([good, other], 2)).toMatchObject({isGood: false, missing: 1})
    expect(show(sumUp([good, other], 2))).toContain('before they were through: 1.')
  }
  expect(show(sumUp([], 12))).toMatch(/^Nothing ran\./)
})

it('has something to say in an issue for each scenario, and for a round that went wrong apart from them', () => {
  const failing = part(report(run('pins', '@bob:x isn’t there\r\r@bob'), run('pins', 'no', 7), run('core')))
  const names = round => findsOf(round, 'abc').map(({name}) => name)
  expect(names(sumUp([failing], 1))).toEqual(['pins', 'pins'])
  const [{text}] = findsOf(sumUp([failing], 1), 'abc')
  expect(text).toContain('`@bob:x isn’t there`\n') // or GitHub tells whoever is called bob
  expect(text).toContain('On abc.')
  expect(names(sumUp([failing], 2))).toEqual(['pins', 'pins', 'Browser round'])
  expect(names(sumUp([failing], 1, 'failure'))).toEqual(['pins', 'pins', 'Browser round'])
  expect(findsOf(sumUp([part(report(run('pins', 'no', 7), run('core', 'no'), run('core', 'no', 7)))], 1), 'abc').map(({name}) => name), 'apart, if it only fails with answers held back')
    .toEqual(['pins with answers held back', 'core', 'core'])
  // What failed before a part was cut off isn't lost with it.
  expect(names(sumUp([part({isOver: false, runs: [run('pins', 'no')]})], 1))).toEqual(['pins', 'Browser round'])
  expect(names(sumUp([good], 1))).toEqual([])
})

it('names what came onto main before the round, as it may be at fault', () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-merges-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  const git = (at, ...args) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.org', '-c', 'commit.gpgsign=false', ...args], {cwd: folder, encoding: 'utf8', env: {...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at}}).trim()
  const commit = (at, words) => git(`2027-01-01T${at}:00Z`, 'commit', '--quiet', '--allow-empty', '-m', words)
  git('', 'init', '--quiet', '-b', 'main')
  commit('05:00', 'Long before')
  commit('08:00', 'Merge Bigger emoji')
  git('', 'checkout', '--quiet', '-b', 'else')
  commit('09:00', 'A step of it')
  git('', 'checkout', '--quiet', 'main')
  git('2027-01-01T10:00:00Z', 'merge', '--quiet', '--no-ff', '-m', 'Merge `@bob` asks', 'else')
  const before = (...args) => mergesBefore('HEAD', ...args, folder)
  const titles = ({merges}) => merges.map(line => line.replace(/^\w+ /, ''))
  expect(titles(before([], 'pins'))).toEqual(['Merge `@bob` asks', 'Merge Bigger emoji'])
  // Since the last round that knew better, whatever else failed in it.
  const [now, earlier, first] = ['HEAD', 'HEAD^1', 'HEAD^1^1'].map(name => git('', 'rev-parse', name))
  const round = (commit, failed = [], isWhole = true) => ({commit, failed, isWhole})
  expect(titles(before([round(earlier, ['pins']), round(earlier, [], false), round(first, ['core'])], 'pins'))).toEqual(['Merge `@bob` asks', 'Merge Bigger emoji'])
  expect(titles(before([round(earlier, ['core']), round(first)], 'pins'))).toEqual(['Merge `@bob` asks'])
  expect(titles(before([round('0'.repeat(40))], 'pins')), 'one that isn’t here').toHaveLength(2)
  expect(mergesBefore('0'.repeat(40), [], 'pins', folder)).toBe(null)
  expect(before([round(now)], 'pins with answers held back').since, 'each round does that in another way').toContain('4 hours')
  expect(titles(mergesBefore(earlier, [round(now), round(first)], 'pins', folder)), 'a newer one says nothing of this').toEqual(['Merge Bigger emoji'])
  const many = findsOf(sumUp([part(report(run('pins', 'no')))], 1), 'abc', {beforeOf: () => ({since: 'then', merges: Array.from({length: 32}, (_, i) => `a${i} Merge x`)})})[0].text
  expect([many.match(/^- a\d+ `Merge x`$/gm).length, many.endsWith('\n- and 2 before those')]).toEqual([30, true])
  const failing = sumUp([part(report(run('pins', 'no')))], 1)
  const textWith = rounds => findsOf(failing, 'abc', {beforeOf: name => before(rounds, name)})[0].text
  expect(textWith([round(first)])).toMatch(/On abc\.\n\nWhat came onto `main` since the last round .*\n\n- \w+ `Merge ’@bob’ asks`\n- \w+ `Merge Bigger emoji`$/)
  expect(textWith([round(now)])).toMatch(/Nothing came onto `main` since .* So no change broke it\.$/)
  expect(findsOf(failing, 'abc')[0].text).toMatch(/On abc\.$/)
})

it('leaves for the next rounds what failed in this one, by the names of its issues', () => {
  const round = sumUp([part(report(run('pins', 'no', 7), run('core', 'no'), run('core', 'no', 7)))], 1)
  expect(entryOf(round, 'abc', 'now')).toEqual({commit: 'abc', at: 'now', isWhole: true, failed: ['pins with answers held back', 'core']})
  expect([entryOf(sumUp([good], 2), 'abc', 'now').isWhole, entryOf(sumUp([], 0), 'abc', 'now').isWhole]).toEqual([false, false])
})

it('has one issue for all if so many failed that no single change can be at fault', () => {
  const many = Array.from({length: 16}, (_, i) => run(`test-${i}`, 'no browser'))
  const finds = findsOf(sumUp([part(report(...many))], 1), 'abc', {logOf: () => 'its log ~~~~~~~~ @bob'})
  expect(finds).toEqual([{name: 'Browser round', text: expect.stringMatching(/^16 of 16 runs failed.*`test-15`[^]*no browser[^]*its log ~~~ @bob\n~~~~\n/)}])
  expect(findsOf(sumUp([part(report(...many.slice(1)))], 1), 'abc')).toHaveLength(15)
})

it('names what was left out, and doesn’t count it as passed', () => {
  const round = sumUp([part(report(run('pins', null, 7), {...run('search', null, 7), leftOut: 'https://x.example/1'}))], 1)
  expect(round.isGood).toBe(true)
  expect(show(round)).toMatch(/^All 1 runs passed\.[^]*- `search` in WebKit with `LATE=7`: https:\/\/x\.example\/1$/)
})

it('doesn’t blame the newest changes for what may only show in this way of holding answers back', () => {
  const text = show(sumUp([part(report(run('pins', 'no', 7)), report(...THREE.map(() => run('pins', 'no', 7))))], 1))
  expect(text).toContain('or it’s older')
})

const inFolder = files => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-round-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
  return folder
}

it('takes a report that was cut off for one that isn’t there', () => {
  const folder = inFolder({'part-0.json': '[{"scenario": "pi'})
  expect([readReport(join(folder, 'part-0.json')), readReport(join(folder, 'part-1.json'))]).toEqual([null, null])
})

it.each([
  ['a good one', report(run('core')), 0, null],
  ['one with a test that failed', report(run('pins', 'no')), 0, ['pins']],
  ['one that wasn’t whole', {isOver: false, runs: [run('pins', 'no')]}, 1, ['pins', 'Browser round']],
])('ends well or not for %s', (_, first, code, names) => {
  const [parts, out] = [inFolder({'part-0.json': JSON.stringify(first)}), join(inFolder({}), 'finds.json')]
  const {status} = spawnSync(process.execPath, ['scripts/browser-round.mjs', parts, '1', 'success', out], {encoding: 'utf8', env: {...process.env, GITHUB_SHA: 'abc'}})
  expect([status, existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')).map(({name}) => name) : null]).toEqual([code, names])
})

const workflow = readFileSync('.github/workflows/browser-round.yml', 'utf8')

it('on GitHub starts only by hand, and has no key', () => {
  expect(workflow).toContain('\non:\n  workflow_dispatch:\n\npermissions:\n  contents: read\n')
  expect(workflow).not.toMatch(/\bsecrets\b|environment:/)
})

it('holds answers back in one browser each time, in turns', () => {
  const [, without] = /^ {10}- browser: \$\{\{ (.*) \}\}\n {12}how: held back$/m.exec(workflow)
  const leftOut = run_number => new Function('github', 'endsWith', `return ${without}`)({run_number}, (text, end) => String(text).endsWith(end))
  expect(Array.from({length: 12}, (_, i) => leftOut(i + 20))).toEqual(Array.from({length: 6}, () => ['chromium', 'webkit']).flat())
})

it('has each job wait for those whose results it asks for, or it would be skipped without a word', () => {
  const jobs = workflow.split('\njobs:\n')[1].split(/^ {2}(?=\w+:$)/m).filter(job => /^\w+:\n/.test(job))
  expect(jobs).toHaveLength(3)
  for (const job of jobs) {
    const waitsFor = /^ {4}needs: (.*)$/m.exec(job)?.[1].match(/\w+/g) ?? []
    for (const [, asked] of job.matchAll(/\bneeds\.(\w+)/g)) expect(waitsFor, job.split(':', 1)[0]).toContain(asked)
  }
})
