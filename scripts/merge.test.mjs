// @vitest-environment node
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PassThrough} from 'node:stream'
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it} from 'vitest'
import {askOn, gitIn, merge} from './merge.mjs'

const NAMES = {GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com', GIT_CONFIG_GLOBAL: '/dev/null'}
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
/** Made once and copied for each test, so the repositories know each other by relative paths. */
beforeAll(() => {
  open(template = newFolder())
  const clone = where => {
    git(folder, 'clone', '-q', origin, where)
    git(where, 'remote', 'set-url', 'origin', '../origin')
  }
  git(folder, 'init', '-q', '--bare', '-b', 'main', origin)
  clone(theirs)
  pull = {}
  writeFileSync(join(theirs, 'app'), 'app')
  git(theirs, 'checkout', '-qb', 'main')
  git(theirs, 'add', '.')
  git(theirs, 'commit', '-qm', 'start')
  git(theirs, 'push', '-qu', 'origin', 'main')
  git(theirs, 'checkout', '-qb', 'change')
  commitToPull('feature')
  clone(mine)
})
afterAll(() => rmSync(template, {recursive: true, force: true}))

beforeEach(() => {
  open(newFolder())
  cpSync(template, folder, {recursive: true})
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
  const tools = {
    git: gitIn(mine, NAMES),
    readPull: async () => ({...pull}),
    findRun: async (workflow, commit) => {
      if (workflow === 'deploy.yml') return on.deploy ? on.deploy(commit) : (live = commit, passed)
      if (commit === pull.headRefOid) return runs.pull ?? passed
      return on.together ?? passed
    },
    startCheck: async branch => {
      started.push({branch, commit: git(origin, 'rev-parse', branch)})
      on.duringCheck?.()
    },
    pushMain: on.pushMain ?? (commit => gitIn(mine, NAMES)('push', '-q', origin, `${commit}:refs/heads/main`)),
    readLive: async () => live,
    confirm: async () => on.confirm ?? true,
    wait: async () => {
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
    expect(await run({approved: seen.slice(0, 7)}, {confirm: false})).toMatch(/newest commit/)
    expect(main()).toBe(before)
    expect(await run({approved: pull.headRefOid.slice(0, 7)}, {confirm: false})).toBeNull()
    expect(main()).not.toBe(before)
  })

  it('shows the commit and the files that a yes is about', async () => {
    commitToPull('deploy.yml')
    await run({dryRun: true})
    expect(said.join('\n')).toMatch(new RegExp(`${pull.headRefOid.slice(0, 7)} deploy.yml.*deploy\\.yml.*feature`, 's'))
  })

  it('knows when main took it although the answer got lost', async () => {
    expect(await run({}, {pushMain: commit => {
      git(mine, 'push', '-q', origin, `${commit}:refs/heads/main`)
      throw new Error('connection lost')
    }})).toBeNull()
    expect(git(origin, 'log', '--merges', '--format=%s', 'main')).toBe('Merge A change (#7)')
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
