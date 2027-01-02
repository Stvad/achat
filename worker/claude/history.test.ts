// @vitest-environment node
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createRepository} from './repository.testing'

// What merging makes of the history of a branch, with real Git.

let repository: ReturnType<typeof createRepository>
beforeEach(() => {
  repository = createRepository()
  vi.stubGlobal('fetch', repository.fetch)
})
afterEach(() => repository.remove())

const approve = async (sha: string) => expect(await repository.approve(sha, await repository.changes(sha))).toBe('merged')

it('has what was built on a change still fit once that is merged, and show only what it adds', async () => {
  const {commit, start} = repository
  const begun = commit({a: 'one'}, [start])
  const first = commit({a: 'two'}, [begun])
  const second = commit({a: 'three', b: 'new'}, [first])
  await approve(first)
  const changes = await repository.changes(second)
  expect(changes.files.map(({path, lines}) => [path, lines])).toEqual([['a', ['-two', '+three']], ['b', ['+new']]])
  expect(changes.isOnPage).toBe(true)
  await approve(second)
  expect(repository.since(start)).toContain(begun)
})

it('tells if a comparison of branches hides that one undoes what others did, as it can once main has a commit of a session', async () => {
  const {commit, start} = repository
  const [theirs, mine] = [commit({a: 'theirs'}, [start]), commit({b: 'mine'}, [start])]
  await approve(theirs)
  await approve(mine)
  // It says that it has theirs, and doesn't. Main and it have both commits in common, and compared with `mine`, nothing is missing.
  const undoes = commit({}, [mine, theirs])
  expect(repository.between(mine, undoes)).toEqual([])
  const changes = await repository.changes(undoes)
  expect(changes.files.map(({path}) => path)).toEqual(['a'])
  expect(changes.isOnPage).toBe(false)
  // With all of main in it, GitHub's page shows that too.
  expect(await repository.changes(commit({}, [undoes, repository.main()]))).toMatchObject({files: [{path: 'a'}], isOnPage: true})
})

it('tells if a comparison shows a change among lines that main never had', async () => {
  const {commit, start} = repository
  const check = (name: string, lines = '  if (!isOwner(who)) return false\n') => `export const ${name} = who => {\n  look(who)\n${lines}  return true\n}\n`
  const real = commit({a: check('mayOpen')}, [start])
  await approve(real)
  // Its page shows only the note.
  const renamed = commit({a: check('onlyAnExample')}, [real])
  await approve(commit({a: check('mayOpen'), note: 'new'}, [renamed]))
  const changes = await repository.changes(commit({a: check('onlyAnExample', '')}, [renamed]))
  expect(changes.files.map(({lines}) => lines)).toEqual([['-  if (!isOwner(who)) return false']])
  expect(changes.isOnPage).toBe(false)
})

it('keeps words that GitHub obeys out of main, also those in a commit of a session', async () => {
  const {commit, start} = repository
  await approve(commit({b: 'b'}, [commit({a: 'a'}, [start], 'Dates [skip ci]')], 'The rest'))
  expect(repository.wordsSince(start)).toBe('Merge A change (#1)\n\nApproved with the owner’s passkey.')
})
