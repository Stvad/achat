// @vitest-environment node
import {execFileSync} from 'node:child_process'
import {mkdtempSync, rmSync, writeFileSync, mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {RESULT} from '../worker/claude/results'
import {decide, readApprovals} from './deploy.mjs'

const SETTINGS = '{"name": "achat"}'
let folder
const git = (...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'commit.gpgsign=false', ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
const write = (path, text) => {
  mkdirSync(dirname(join(folder, path)), {recursive: true})
  writeFileSync(join(folder, path), text)
  git('add', '-A')
}
const commit = (path, text, subject = path) => {
  write(path, text)
  git('commit', '-qm', subject)
  return git('rev-parse', 'HEAD')
}
/** A branch from the main one with one change. Returns its commit. */
const branch = (path, text) => {
  git('checkout', '-qB', 'work', 'main')
  const sha = commit(path, text)
  git('checkout', '-q', 'main')
  return sha
}
const merge = (sha, subject = 'Merge it') => git('merge', '-q', '--no-ff', '-m', subject, sha)

let live
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'achat-deploy-'))
  git('init', '-qb', 'main')
  write('wrangler.jsonc', SETTINGS)
  live = commit('a.txt', 'one\ntwo\nthree\n', 'live')
})
afterEach(() => rmSync(folder, {recursive: true, force: true}))

const result = (sha, outcome = 'passed', base = live) => ({body: 'Ready', [RESULT]: {run: 'x', pull: 1, sha, base, outcome}})
const now = (approved, over = {}) => decide({folder, branch: 'main', live, approved, settings: SETTINGS, ...over})
const tip = () => git('rev-parse', 'main')

describe('putting changes live', () => {
  it('goes ahead when every new change was approved', () => {
    const [first, second] = [branch('b.txt', '1'), branch('c.txt', '1')]
    merge(first)
    const between = tip()
    merge(second)
    const third = branch('d.txt', '1')
    const base = tip()
    merge(third)
    expect(base).not.toBe(between)
    expect(now([result(first), result(second), result(third, 'passed', base)])).toEqual({sha: tip()})
  })

  it('does nothing when it’s live already', () => {
    expect(now([])).toEqual({live})
  })

  it('asks about what nobody approved, and goes ahead only on a yes to exactly that', () => {
    const sha = branch('b.txt', '1')
    merge(sha)
    const direct = commit('c.txt', '1', 'Sneak \u202Esomething in')
    const {ask} = now([result(sha)])
    expect(ask).toContain(`• Sneak something in (${direct.slice(0, 7)})`)
    expect(ask).not.toContain('Merge it')
    const yes = {body: ask}
    expect(now([yes, result(sha)])).toEqual({sha: tip()})
    expect(now([{...yes, body: 'Only a small thing. ✅?'}, result(sha)])).toHaveProperty('ask')
    commit('d.txt', '1', 'And more')
    expect(now([yes, result(sha)])).toHaveProperty('ask')
  })

  it('isn’t fooled by a merge that contains something else', () => {
    const sha = branch('b.txt', '1')
    git('merge', '-q', '--no-ff', '--no-commit', sha)
    commit('evil.txt', '1', 'Merge pull request #1')
    expect(now([result(sha)])).toHaveProperty('ask')
  })

  it('isn’t fooled by a merge the wrong way round, which hides what was on the main branch', () => {
    const sha = branch('b.txt', '1')
    commit('evil.txt', '1')
    git('checkout', '-q', sha)
    git('merge', '-q', '--no-ff', '-m', 'Merge', 'main')
    git('branch', '-f', 'main', 'HEAD')
    expect(now([result(sha)])).toHaveProperty('ask')
  })

  it('isn’t fooled by a main branch that was moved so that the description leaves something out', () => {
    const evil = commit('evil.txt', '1')
    const sha = branch('b.txt', '1')
    git('reset', '-q', '--hard', live)
    merge(sha)
    expect(now([result(sha, 'passed', evil)])).toHaveProperty('ask')
  })

  it('isn’t fooled by an approved commit that takes back another one', () => {
    const fix = branch('a.txt', 'fixed')
    git('checkout', '-q', 'work')
    commit('a.txt', 'one\ntwo\nthree\n')
    const sha = commit('b.txt', '1')
    git('checkout', '-q', 'main')
    merge(fix)
    merge(sha)
    expect(git('show', 'main:a.txt')).not.toBe('fixed')
    expect(now([result(fix), result(sha)])).toHaveProperty('ask')
  })

  it('doesn’t ask about more than anyone would read', () => {
    for (let i = 0; i <= 20; i++) commit(`${i}.txt`, '1')
    expect(now([]).say).toContain('21 other changes')
  })

  it('asks when a conflict was solved in the merge', () => {
    const sha = branch('a.txt', 'one\n2\nthree\n')
    const other = branch('a.txt', 'one\nzwei\nthree\n')
    merge(other)
    try { merge(sha) } catch { /* the conflict */ }
    commit('a.txt', 'one\n2 zwei\nthree\n')
    expect(now([result(sha), result(other)])).toHaveProperty('ask')
  })

  it('takes a ✅ only for a commit whose checks had passed', () => {
    const sha = branch('b.txt', '1')
    merge(sha)
    expect(now([result(sha, 'failed')])).toHaveProperty('ask')
    expect(now([])).toHaveProperty('ask')
  })

  it.each([
    ['the database', 'worker/migrations/0009.sql', 'database'],
    ['the settings', 'wrangler.jsonc', 'wrangler.jsonc'],
  ])('leaves a change of %s to the owner', (_, path, words) => {
    const sha = branch(path, 'x')
    merge(sha)
    expect(now([result(sha)]).say).toContain(words)
  })

  it.each([['unknown', null], ['not from the main branch', 'f'.repeat(40)]])('gives up when what’s live is %s', (_, version) => {
    commit('b.txt', '1')
    expect(now([], {live: version}).say).toContain('by hand once')
  })

  it('never goes back to an older version', () => {
    live = commit('b.txt', '1')
    git('reset', '-q', '--hard', 'HEAD~1')
    expect(now([])).toHaveProperty('say')
  })
})

describe('reading approvals', () => {
  const people = {CLAUDE: '@claude:x', ADMINS: '@owner:x, @admin:x'}
  const reaction = (over = {}, relates = {}) => ({type: 'm.reaction', event_id: '$reaction', sender: '@owner:x', content: {'m.relates_to': {rel_type: 'm.annotation', event_id: '$message', key: '✅', ...relates}}, ...over})
  const content = {msgtype: 'm.text', body: 'Ready'}
  const message = (over = {}) => ({type: 'm.room.message', event_id: '$message', sender: '@claude:x', content, ...over})
  const read = (first, second = message(), ...more) => readApprovals([...more, first, second], people)

  it('takes an admin’s ✅ on a message from Claude', () => {
    expect(read(reaction())).toEqual([content])
    expect(read(reaction({sender: '@admin:x'}, {key: '✅\uFE0F'}))).toHaveLength(1)
  })
  it.each([
    ['somebody else’s', reaction({sender: '@friend:x'})],
    ['a similar name’s', reaction({sender: '@owner:x,'})],
    ['another reaction', reaction({}, {key: '👍'})],
    ['one taken back', {...reaction(), content: {}}],
    ['a message', reaction({type: 'm.room.message'})],
    ['one on somebody else’s message', reaction(), message({sender: '@friend:x'})],
    ['one on a message that apps show differently', reaction(), message({content: {...content, format: 'org.matrix.custom.html', formatted_body: 'Tidy up?'}})],
    ['one on an edited message', reaction(), message({unsigned: {'m.relations': {'m.replace': {}}}})],
    ['one on a message edited later', reaction(), message(), message({event_id: '$edit', content: {...content, 'm.relates_to': {rel_type: 'm.replace', event_id: '$message'}}})],
  ])('doesn’t take %s', (_, first, second, ...more) => {
    expect(read(first, second, ...more)).toEqual([])
  })
})

it('isn’t stopped by a reaction made to confuse it', () => {
  const about = {rel_type: 'm.annotation', event_id: '$a'}
  const events = [
    {type: 'm.reaction', sender: '@friend:x', event_id: '$c', content: {'m.relates_to': {...about, key: {toString: 0}}}},
    {type: 'm.reaction', sender: '@admin:x', event_id: '$b', content: {'m.relates_to': {...about, key: '✅'}}},
    {type: 'm.room.message', sender: '@claude:x', event_id: '$a', content: {msgtype: 'm.text', body: 'Ready'}},
  ]
  expect(readApprovals(events, {CLAUDE: '@claude:x', ADMINS: '@admin:x'})).toEqual([{msgtype: 'm.text', body: 'Ready'}])
})
