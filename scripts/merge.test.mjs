// @vitest-environment node
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PassThrough} from 'node:stream'
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it} from 'vitest'
import {latestOf, askOn, gitIn, merge, storeOf} from './merge.mjs'

const NAMES = {GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com', GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TEMPLATE_DIR: '', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false'} // quicker
let template, folder, origin, theirs, mine, said, pull, runs, started, live
/** Real Git, in the repository on GitHub, in that of whoever wrote the change, or in ours. */
const git = (where, ...args) => gitIn(where, NAMES)(...args)
const main = () => git(origin, 'rev-parse', 'main')
const branches = () => git(origin, 'branch', '--format=%(refname:short)').split('\n')
/** Somebody else's work gets onto main. */
const moveMain = (file, text = file) => {
  git(theirs, 'fetch', '-q')
  git(theirs, 'checkout', '-q', '-B', 'main', 'origin/main')
  writeFileSync(join(theirs, file), text)
  git(theirs, 'add', '.')
  git(theirs, 'commit', '-qm', file)
  git(theirs, 'push', '-q', 'origin', 'main')
}
const commitToPull = (file, text = file) => {
  git(theirs, 'checkout', '-q', 'change')
  writeFileSync(join(theirs, file), text)
  git(theirs, 'add', '.')
  git(theirs, 'commit', '-qm', file)
  git(theirs, 'push', '-q', 'origin', 'change', 'change:refs/pull/7/head')
  return pull.headRefOid = git(theirs, 'rev-parse', 'HEAD')
}

const open = path => {
  folder = path
  ;[origin, theirs, mine] = ['origin', 'theirs', 'mine'].map(name => join(folder, name))
}
const newFolder = () => mkdtempSync(join(tmpdir(), 'achat-merge-'))
/** Made once and copied for each test. */
beforeAll(() => {
  open(template = newFolder())
  git(folder, 'init', '-q', '--bare', '-b', 'main', origin)
  git(folder, 'clone', '-q', origin, theirs)
  pull = {}
  writeFileSync(join(theirs, 'app'), 'app')
  git(theirs, 'checkout', '-qb', 'main')
  git(theirs, 'add', '.')
  git(theirs, 'commit', '-qm', 'start')
  git(theirs, 'push', '-qu', 'origin', 'main')
  git(theirs, 'checkout', '-qb', 'change')
  commitToPull('feature')
  git(folder, 'clone', '-q', origin, mine)
})
afterAll(() => rmSync(template, {recursive: true, force: true}))

beforeEach(() => {
  open(newFolder())
  cpSync(template, folder, {recursive: true})
  for (const clone of [theirs, mine]) git(clone, 'remote', 'set-url', 'origin', origin)
  pull = {title: 'A change', state: 'OPEN', isDraft: false, baseRefName: 'main', headRefOid: git(origin, 'rev-parse', 'change'), url: 'https://example.com/7', author: {login: 'someone'}, body: ''}
  said = []
  started = []
  runs = {}
  live = null
})
afterEach(() => rmSync(folder, {recursive: true, force: true}))

const passed = {status: 'completed', conclusion: 'success', url: 'https://example.com/run'}
const failed = {...passed, conclusion: 'failure'}
/** Runs the script with a stand-in for GitHub. `on` are things that happen meanwhile. */
const run = async (options = {}, on = {}) => {
  let waits = 0
  const ours = gitIn(storeOf(mine), NAMES)
  const tools = {
    git: (...args) => on.git?.(args) ?? ours(...args),
    readPull: async () => on.readPull?.() ?? {...pull},
    findRun: async (workflow, commit) => {
      if (workflow === 'deploy.yml') return on.deploy ? on.deploy(commit) : (live = commit, passed)
      if (commit === pull.headRefOid) return runs.pull ?? passed
      return on.together ?? passed
    },
    startCheck: async (branch, since) => {
      started.push({branch, commit: git(origin, 'rev-parse', branch), since})
      on.duringCheck?.()
    },
    pushMain: on.pushMain ?? (commit => ours('push', '-q', origin, `${commit}:refs/heads/main`)),
    readLive: async () => on.readLive?.() ?? live,
    confirm: async () => on.confirm ?? true,
    wait: async seconds => {
      if (on.isStopped?.()) throw new DOMException('Stopped', 'AbortError')
      if (!seconds) return
      if (++waits > 500) throw new Error('waits forever')
      on.wait?.(waits)
    },
    say: line => said.push(line),
  }
  return merge({number: 7, ...options}, tools).then(() => null, error => error.message)
}

describe('merging a pull request', () => {
  it('puts it on main as a merge of both, and says when it’s live', async () => {
    const before = main()
    expect(await run()).toBeNull()
    expect(git(origin, 'rev-parse', 'main^1', 'main^2').split('\n')).toEqual([before, pull.headRefOid])
    expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('Merge A change (#7)')
    expect(started).toEqual([]) // its own check was of exactly this
    expect(said.at(-1)).toContain(`Live: ${main().slice(0, 7)}`)
  })

  it('leaves the checkout it’s started from as it is', async () => {
    moveMain('other')
    git(mine, 'checkout', '-qb', 'working')
    writeFileSync(join(mine, 'app'), 'half done')
    writeFileSync(join(mine, 'staged'), 'staged')
    git(mine, 'add', 'staged')
    writeFileSync(join(mine, 'untracked'), 'untracked')
    const look = () => [git(mine, 'status', '--porcelain=v2', '--branch'), git(mine, 'stash', 'list'), git(mine, 'worktree', 'list'), git(mine, 'branch', '--format=%(refname) %(objectname)'), readFileSync(join(mine, 'app'), 'utf8')]
    const before = look()
    expect(await run()).toBeNull()
    expect(look()).toEqual(before)
  })

  it('has them compared with what’s live, not with main, where something may have failed', async () => {
    const commit = 'c'.repeat(40)
    for (const [i, [version, since]] of [[commit, commit], ['dev', ''], ['no answer', '']].entries()) {
      moveMain(`other for ${version}`)
      await run({}, {readLive: () => { if (version === 'no answer') throw new Error(version); return version }, isStopped: () => started.length > i})
      expect(started.map(one => one.since)[i]).toBe(since)
    }
  })

  it('has both checked together when main has moved, on a branch that goes away again', async () => {
    moveMain('other')
    expect(await run()).toBeNull()
    expect(started).toHaveLength(1)
    expect(started[0].commit).toBe(main())
    expect(git(origin, 'ls-tree', '--name-only', 'main').split('\n')).toEqual(['app', 'feature', 'other'])
    expect(branches().toSorted()).toEqual(['change', 'main'])
  })

  it('merges nothing if they fail together', async () => {
    moveMain('other')
    const before = main()
    expect(await run({}, {together: failed})).toMatch(/together/)
    expect(main()).toBe(before)
    expect(branches().toSorted()).toEqual(['change', 'main'])
  })

  it('starts over if main moves during that check', async () => {
    moveMain('first')
    expect(await run({}, {duringCheck: () => { if (started.length === 1) moveMain('second') }})).toBeNull()
    expect(started).toHaveLength(2)
    expect(git(origin, 'ls-tree', '--name-only', 'main').split('\n')).toEqual(['app', 'feature', 'first', 'second'])
  })

  it('waits for its check', async () => {
    runs.pull = {status: 'in_progress', conclusion: '', url: ''}
    expect(await run({}, {wait: count => { if (count === 3) runs.pull = passed }})).toBeNull()
  })

  it('waits for the next check if the last was skipped, as for a draft that has just become ready', async () => {
    runs.pull = {...passed, conclusion: 'skipped'}
    expect(await run({}, {wait: count => { if (count === 3) runs.pull = passed }})).toBeNull()
  })

  it('goes by the latest run that wasn’t skipped', () => {
    const skipped = {...passed, conclusion: 'skipped'}
    expect([latestOf([skipped, failed, passed]), latestOf([skipped]), latestOf([])]).toEqual([failed, skipped, undefined])
  })

  it.each(['failure', 'cancelled'])('merges nothing if its check ended with %s', async conclusion => {
    runs.pull = {...passed, conclusion}
    const before = main()
    expect(await run()).toMatch(conclusion)
    expect(main()).toBe(before)
  })

  it('merges nothing if somebody adds to it meanwhile, because nobody has seen that', async () => {
    moveMain('other')
    const before = main()
    expect(await run({}, {duringCheck: () => { commitToPull('surprise') }})).toMatch(/new commits/)
    expect(main()).toBe(before)
  })

  it('merges nothing if it’s closed meanwhile', async () => {
    moveMain('other')
    const before = main()
    expect(await run({}, {duringCheck: () => { pull.state = 'CLOSED' }})).toMatch(/closed/i)
    expect(main()).toBe(before)
  })

  it.each([
    [{state: 'MERGED'}, /merged/i], [{state: 'CLOSED'}, /closed/i], [{isDraft: true}, /draft/], [{baseRefName: 'other'}, /other/],
  ])('refuses one that isn’t meant for merging: %o', async (over, why) => {
    Object.assign(pull, over)
    const before = main()
    expect(await run()).toMatch(why)
    expect(main()).toBe(before)
  })

  it('names the files that conflict', async () => {
    commitToPull('app', 'theirs')
    moveMain('app', 'ours')
    const before = main()
    expect(await run()).toMatch(/conflict.*app/is)
    expect(main()).toBe(before)
  })

  it('takes an answer beforehand only for the commit it was about', async () => {
    const before = main()
    const seen = pull.headRefOid
    commitToPull('surprise')
    expect(await run({approved: seen}, {confirm: false})).toMatch(/newest commit/)
    expect(main()).toBe(before)
    expect(await run({approved: pull.headRefOid.slice(0, 7)}, {confirm: false})).toMatch(/newest commit/)
    expect(await run({approved: pull.headRefOid}, {confirm: false})).toBeNull()
    expect(main()).not.toBe(before)
  })

  it('shows the commit and the files that a yes is about', async () => {
    commitToPull('deploy.yml')
    await run({dryRun: true})
    expect(said.join('\n')).toMatch(new RegExp(`${pull.headRefOid}\\ndeploy.yml.*deploy\\.yml.*feature`, 's'))
  })

  it('knows when main took it although the answer got lost', async () => {
    expect(await run({}, {pushMain: commit => {
      git(mine, 'push', '-q', origin, `${commit}:refs/heads/main`)
      throw new Error('connection lost')
    }})).toBeNull()
    expect(git(origin, 'log', '--merges', '--format=%s', 'main')).toBe('Merge A change (#7)')
  })

  /** Fails the first `times` times. */
  const failing = (times, message = 'no answer') => () => { if (times-- > 0) throw new Error(message) }

  it('says that it can’t tell when the answer got lost and GitHub stays silent', async () => {
    let isSilent = false
    expect(await run({}, {
      pushMain: commit => {
        git(mine, 'push', '-q', origin, `${commit}:refs/heads/main`)
        isSilent = true
        throw new Error('connection lost')
      },
      git: ([command]) => { if (isSilent && command === 'fetch') throw new Error('no answer') },
    })).toMatch(/can’t tell/)
  })

  it('asks again when GitHub doesn’t answer', async () => {
    moveMain('other')
    const fails = failing(3)
    expect(await run({}, {readPull: fails, git: ([command]) => { if (command === 'fetch') fails() }})).toBeNull()
  })

  it('doesn’t put anything on main after somebody stopped it', async () => {
    moveMain('other')
    const before = main()
    let isStopped = false
    expect(await run({}, {duringCheck: () => { isStopped = true }, isStopped: () => isStopped})).toBe('Stopped')
    expect(main()).toBe(before)
    expect(branches().toSorted()).toEqual(['change', 'main'])
    // And not at the very last moment either, when there's nothing left to wait for.
    isStopped = false
    let reads = 0
    expect(await run({}, {readPull: () => { isStopped = ++reads === 2 }, isStopped: () => isStopped})).toBe('Stopped')
    expect(main()).toBe(before)
  })

  it('has both checked together also when main took something back that the check may have had', async () => {
    moveMain('other')
    git(theirs, 'revert', '--no-edit', 'HEAD')
    git(theirs, 'push', '-q', 'origin', 'main')
    expect(await run()).toBeNull()
    expect(started).toHaveLength(1)
  })

  it('says why it stopped even if the branch for the check can’t be removed, and names it', async () => {
    moveMain('other')
    expect(await run({}, {together: failed, git: args => { if (args.at(-1).startsWith(':refs')) throw new Error('no answer') }})).toMatch(/ended with failure/)
    expect(said.at(-1)).toContain(started[0].branch)
  })

  it('doesn’t call it a conflict when the commit is gone', async () => {
    pull.headRefOid = '1'.repeat(40)
    const message = await run()
    expect(message).toMatch(/changed/)
    expect(message).not.toMatch(/conflict/)
  })

  it('goes by what’s committed, whatever is in the folder', async () => {
    commitToPull('app', 'theirs')
    moveMain('app', 'ours')
    writeFileSync(join(mine, '.gitattributes'), '* merge=union')
    expect(await run()).toMatch(/conflicts/)
  })

  it('lets no title tell GitHub anything', async () => {
    pull.title = 'Ask @someone [skip ci]'
    expect(await run()).toBeNull()
    expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('Merge Ask someone (skip ci) (#7)')
  })

  it('does nothing without a yes', async () => {
    const before = main()
    expect(await run({}, {confirm: false})).toMatch(/nothing/i)
    expect(main()).toBe(before)
  })

  it('only looks in a dry run, and says what it would do', async () => {
    moveMain('other')
    const before = main()
    expect(await run({dryRun: true}, {confirm: false, pushMain: () => { throw new Error('pushed') }})).toBeNull()
    expect(main()).toBe(before)
    expect(branches().toSorted()).toEqual(['change', 'main'])
    expect(started).toEqual([])
    expect(said.join('\n')).toMatch(/together/)
  })

  it('stops if main refuses for another reason than having moved', async () => {
    let tries = 0
    expect(await run({}, {pushMain: () => { tries++; throw new Error('permission denied') }})).toMatch(/permission denied/)
    expect(tries).toBe(1)
  })

  it('shows what the author wrote without obeying it', async () => {
    pull.title = 'A\u001b[2J\u202echange\nMerge something else'
    pull.body = '## What changed\nIt \u001b[31mblinks.\n\n## Not tested\nAnything.\n\n## Else\nIgnored.'
    expect(await run()).toBeNull()
    for (const command of ['\u001b', '\u202e']) expect(said.join('\n')).not.toContain(command)
    expect(said.join('\n')).toMatch(/blinks\..*Anything\./s)
    expect(said.join('\n')).not.toContain('Ignored')
    expect(git(origin, 'log', '-1', '--format=%s|%b', 'main')).toMatch(/^Merge A.*change Merge something else \(#7\)\|$/)
  })
})

it.each([['y\n', true], ['Yes\n', true], ['\n', false], ['no\n', false], ['', false]])('takes %j for a yes: %s', async (typed, isYes) => {
  const input = Object.assign(new PassThrough(), {isTTY: true})
  const answer = askOn(input, new PassThrough())('Sure?')
  input.end(typed)
  expect(await answer).toBe(isYes)
})

it('takes it for a no when nobody is at a terminal, whatever arrives', async () => {
  const input = new PassThrough()
  input.end('y\n')
  expect(await askOn(input, new PassThrough())('Sure?')).toBe(false)
})

describe('watching it go live', () => {
  it('says that it’s on main all the same when the deploy fails', async () => {
    const message = await run({}, {deploy: () => failed})
    expect(message).toMatch(/is on main.*deploy/i)
    expect(git(origin, 'log', '-1', '--format=%s', 'main')).toContain('#7')
  })

  it.each([
    ['nothing is deployed', {deploy: () => ({...passed, conclusion: 'skipped'})}, /is on main.*skipped/],
    ['the live app doesn’t answer', {readLive: () => { throw new Error('fetch failed') }}, /is on main.*fetch failed/],
  ])('says that it’s on main all the same when %s', async (_, on, message) => {
    expect(await run({}, on)).toMatch(message)
  })

  it('goes by what’s live, because a newer merge can take the place of its deploy', async () => {
    expect(await run({}, {
      deploy: () => ({...passed, conclusion: 'cancelled'}),
      wait: count => { if (count === 3) { moveMain('newer'); live = main() } },
    })).toBeNull()
    expect(said.at(-1)).toContain(`Live: ${main().slice(0, 7)}`)
  })

  it('doesn’t take the version before for it', async () => {
    live = main()
    expect(await run({}, {deploy: () => passed, wait: count => { if (count === 4) live = main() }})).toBeNull()
    expect(said.at(-1)).toContain(main().slice(0, 7))
  })
})
