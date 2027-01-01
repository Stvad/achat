// @vitest-environment node
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {fetchRounds, findUnseen, readRounds, sayStopped, showRounds, writeDown} from './rounds.mjs'

const HOUR = 3_600_000
const NOW = Date.parse('2027-01-02T12:00:00Z')
const SHA = 'a'.repeat(40)
const round = (more = {}) => ({commit: SHA, at: '2027-01-02T10:00:00.000Z', isWhole: true, failed: [], ...more})

it('reads what it has written, and nothing else', () => {
  const rounds = [round({failed: ['pins', 'core with answers held back']}), round({isWhole: false})]
  expect(readRounds(showRounds(rounds))).toEqual(rounds)
  expect(showRounds(rounds)).toContain('- 2027-01-02, 10:00 UTC, on aaaa')
  for (const text of ['', null, 'Somebody else’s words', '<!-- rounds: [{"na -->', '<!-- rounds: {} -->']) expect(readRounds(text), text).toEqual([])
  for (const wrong of [{commit: '--all'}, {at: 'soon'}, {isWhole: 'yes'}, {failed: ['a\n@bob']}]) expect(readRounds(showRounds([round(wrong), round()]))).toEqual([round()])
})

it('puts each round before the others, keeps two days of them, and writes nothing if it can’t read them', () => {
  let text = ''
  const call = (args, input) => (input === undefined ? text : void (text = input))
  for (let i = 0; i < 30; i++) writeDown(round({at: new Date(NOW + i * HOUR).toISOString()}), call)
  const rounds = fetchRounds(call)
  expect([rounds.length, rounds[0].at]).toEqual([24, new Date(NOW + 29 * HOUR).toISOString()])
  const before = text
  expect(() => writeDown(round(), (args, input) => { if (input === undefined) throw new Error('no answer'); text = input })).toThrow('no answer')
  expect(text).toBe(before)
})

/** A `main` with a commit for each hour given, so many hours ago. The first brings the file that began all this. */
const mainWith = (...hoursAgo) => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-rounds-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  const git = (hours, ...args) => {
    const at = new Date(NOW - hours * HOUR).toISOString()
    return execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.org', '-c', 'commit.gpgsign=false', ...args], {cwd: folder, encoding: 'utf8', env: {...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at}}).trim()
  }
  git(0, 'init', '--quiet')
  execFileSync('mkdir', ['scripts'], {cwd: folder})
  execFileSync('touch', ['scripts/rounds.mjs'], {cwd: folder})
  git(0, 'add', '-A')
  const commits = hoursAgo.map(hours => {
    git(hours, 'commit', '--quiet', '--allow-empty', '-m', `Merge ${hours} hours ago`)
    return git(0, 'rev-parse', 'HEAD')
  })
  return {commits, unseen: rounds => findUnseen(rounds, NOW, folder).merges.map(line => line.replace(/^\w+ /, ''))}
}

it('notices what has been on main for more than six hours without a round', () => {
  const {commits: [, seen], unseen} = mainWith(40, 30, 8, 7, 1)
  expect(unseen([round({commit: seen})])).toEqual(['Merge 7 hours ago', 'Merge 8 hours ago'])
  expect(unseen([round({commit: seen, failed: ['pins']})]), 'what failed has issues of its own').toHaveLength(2)
  expect(unseen([round({commit: seen, isWhole: false})]), 'one that broke off saw nothing').toHaveLength(3)
  expect(unseen([round(), round({commit: seen})]), 'one on another branch says nothing of main').toHaveLength(2)
  expect(unseen([]), 'none was ever written down').toHaveLength(3)
})

it('says nothing after a quiet night, however old the last round is', () => {
  const {commits: [, seen], unseen} = mainWith(40, 30, 0)
  expect(unseen([round({commit: seen, at: '2027-01-01T07:00:00Z'})])).toEqual([])
})

it('says so in one issue, and there again only after a day', () => {
  const say = open => {
    const calls = []
    sayStopped({last: round(), merges: ['abc Merge x']}, NOW, (args, input) => (input === undefined ? JSON.stringify(open) : void calls.push([args.find(arg => arg.startsWith('repos/')), input, args.includes('labels[]=browser round')])))
    return calls
  }
  const issue = (title, hours) => ({number: 7, title, updated_at: new Date(NOW - hours * HOUR).toISOString()})
  const TITLE = 'The rounds of all browser tests have stopped'
  expect(say([])).toEqual([['repos/Stvad/achat/issues', expect.stringContaining(`on ${SHA}, 2027-01-02, 10:00 UTC`), true]])
  expect(say([issue('Browser test fails: “pins”', 1)])).toHaveLength(1)
  expect(say([issue(TITLE, 23)])).toEqual([])
  expect(say([issue(TITLE, 25)])).toMatchObject([['repos/Stvad/achat/issues/7/comments', expect.any(String), false]])
})

it('is looked at by each deploy, which neither waits for it nor fails with it', () => {
  const workflow = readFileSync('.github/workflows/deploy.yml', 'utf8')
  const [job, ...others] = workflow.split(/^ {2}(?=\w+:$)/m).filter(part => part.startsWith('rounds:'))
  expect(others).toEqual([])
  expect(job).toContain('\n    continue-on-error: true\n')
  expect(job).toContain('\n      - run: node scripts/rounds.mjs\n')
  expect(job).toContain('\n          fetch-depth: 0')
  expect(job).not.toMatch(/needs:|secrets\./)
  expect(workflow.match(/needs: .*\n/g).join('')).not.toContain('rounds')
})
