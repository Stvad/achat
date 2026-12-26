// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {merge} from './merge.mjs'

// Whatever happens on GitHub while a pull request is being merged, and in whatever order: main gets only
// the commit that somebody said yes to, in a combination that passed its check, and what's said at the
// end is true. merge.test.mjs has real Git. Here it's a model, in which a commit is a set of changes.

const EVENTS = ['main moves', 'main moves', 'more commits', 'closed', 'draft', 'check ends', 'check ends', 'check ends', 'deploy ends', 'deploy ends', 'no answer', 'no answer', 'answer lost']
const happening = fc.record({after: fc.integer({min: 1, max: 6}), what: fc.constantFrom(...EVENTS)})
const world = fc.record({
  happenings: fc.array(happening, {maxLength: 25}),
  /** Changes that don't work together, by when they were made. */
  bad: fc.array(fc.tuple(fc.nat(5), fc.nat(5)), {maxLength: 2}),
  isBehind: fc.boolean(),
})

const createWorld = ({happenings, bad, isBehind}) => {
  const commits = new Map()
  const add = (changes, ...parents) => {
    const id = (commits.size + 1).toString(16).padStart(40, '0')
    commits.set(id, {changes: new Set(changes), parents})
    return id
  }
  const treeOf = id => [...commits.get(id).changes].sort().join()
  const union = (a, b) => [...commits.get(a).changes, ...commits.get(b).changes]
  const has = (whole, part) => whole === part || (commits.get(whole)?.parents ?? []).some(parent => has(parent, part))
  let count = 0
  const change = () => `c${count++}`
  const works = changes => !bad.some(([a, b]) => a !== b && changes.has(`c${a}`) && changes.has(`c${b}`))

  const start = add([change()])
  const pull = {title: 'T', state: 'OPEN', isDraft: false, baseRefName: 'main', url: 'U', author: {login: 'a'}, body: ''}
  const refs = new Map([['main', start]])
  let [known, live, lost, silent] = [start, start, false, false]
  const runs = new Map() // of checks, by commit
  const deploys = new Map()
  const passed = new Set() // trees
  /** GitHub checks a pull request merged with the main of that moment. */
  const check = (commit, changes) => runs.set(commit, {status: 'in_progress', conclusion: '', changes: new Set(changes)})
  const pushToPull = () => {
    pull.headRefOid = add([...commits.get(pull.headRefOid ?? start).changes, change()], pull.headRefOid ?? start)
    check(pull.headRefOid, union(pull.headRefOid, refs.get('main')))
  }
  const setMain = id => {
    refs.set('main', id)
    deploys.set(id, {status: 'in_progress'})
  }
  const moveMain = () => setMain(add([...commits.get(refs.get('main')).changes, change()], refs.get('main')))
  pushToPull()
  if (isBehind) moveMain()

  const end = run => {
    const isFine = works(run.changes)
    if (isFine) passed.add([...run.changes].sort().join())
    Object.assign(run, {status: 'completed', conclusion: isFine ? 'success' : 'failure'})
  }
  const act = {
    'main moves': moveMain, 'more commits': pushToPull, closed: () => { pull.state = 'CLOSED' }, draft: () => { pull.isDraft = true },
    'check ends': () => [...runs.values()].filter(({status}) => status !== 'completed').slice(0, 1).forEach(end),
    'deploy ends': () => { live = refs.get('main'); deploys.set(live, {status: 'completed', conclusion: 'success', url: 'D'}) },
    'no answer': () => { silent = true }, 'answer lost': () => { lost = true },
  }
  const waiting = [...happenings]
  let steps = 0
  let sinceRead = 0
  /** Before each thing that's asked of GitHub. */
  const pass = () => {
    sinceRead++
    if (waiting.length && ++steps >= waiting[0].after) {
      steps = 0
      act[waiting.shift().what]()
    } else if (!waiting.length) {
      act['check ends']()
      act['deploy ends']()
    }
    if (silent) {
      silent = false
      throw new Error('no answer')
    }
  }
  const ours = []
  const receive = (commit, name) => {
    if (commit === '') return refs.delete(name)
    if (name === 'main' && !has(commit, refs.get('main'))) throw new Error('not a fast-forward')
    if (name !== 'main') return refs.set(name, commit)
    ours.push({commit, onto: refs.get('main'), wasChecked: passed.has(treeOf(commit)), sinceRead})
    setMain(commit)
    if (lost) throw new Error('connection lost')
  }
  const git = (command, ...args) => {
    if (command === 'fetch') {
      pass()
      known = refs.get('main')
    } else if (command === 'rev-parse') return args[0].endsWith('^{tree}') ? treeOf(args[0].slice(0, 40)) : known
    else if (command === 'merge-tree') return [...new Set(union(...args.slice(-2)))].sort().join()
    else if (command === 'commit-tree') return add(args[0].split(','), args[2], args[4])
    else if (command === 'push') {
      pass()
      const [commit, ref] = args.at(-1).split(':')
      receive(commit, ref.replace('refs/heads/', ''))
    } else if (command === 'merge-base') {
      if (!has(args[2], args[1])) throw Object.assign(new Error(), {status: 1})
    }
    return ''
  }
  let agreed = null
  const seen = [] // what was read of the pull request
  const tools = {
    git, say: () => {},
    readPull: async () => {
      pass()
      sinceRead = 0
      seen.push({...pull})
      return {...pull}
    },
    findRun: async (workflow, commit) => {
      pass()
      return (workflow === 'check.yml' ? runs : deploys).get(commit)
    },
    startCheck: async branch => {
      pass()
      check(refs.get(branch), commits.get(refs.get(branch)).changes)
    },
    pushMain: commit => {
      pass()
      receive(commit, 'main')
    },
    readLive: async () => {
      pass()
      return live
    },
    confirm: async () => {
      agreed = seen.at(-1).headRefOid
      return true
    },
    wait: async () => {},
  }
  return {tools, ours, commits, has, seen, main: () => refs.get('main'), live: () => live, agreed: () => agreed}
}

fuzz('puts only what was approved and checked on main, and says truly how it ended', 400, fc.asyncProperty(world, async options => {
  const {tools, ours, commits, seen, has, live, agreed} = createWorld(options)
  const message = await merge({number: 7}, tools).then(() => null, error => error.message)
  expect(ours.length).toBeLessThanOrEqual(1)
  if (ours.length) {
    const [{commit, onto, wasChecked, sinceRead}] = ours
    expect(commits.get(commit).parents).toEqual([onto, agreed()])
    expect(wasChecked).toBe(true)
    expect(sinceRead, 'it must look once more right before').toBe(1)
    expect(seen.at(-1)).toMatchObject({state: 'OPEN', isDraft: false, headRefOid: agreed()})
    if (message === null) expect(has(live(), commit)).toBe(true)
    else expect(message).toMatch(/is on main|can’t tell/)
  } else {
    expect(message).not.toBeNull()
    expect(message).not.toMatch(/is on main/)
  }
}))
