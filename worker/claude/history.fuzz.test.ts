// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {Changes} from './github'
import {createRepository} from './repository.testing'

// Whatever history branches have, also one that says that it has something and doesn't, and whatever of it main has by
// now: what's shown is what merging does, and what can be approved is on GitHub's page as well. With real Git.

const ROWS = 9
/** Main has two branches from the start, because little can be hidden before that. */
const BEGIN = [1, 7].flatMap(row => [{does: 'change' as const, from: 0, row, says: 'x'}, {does: 'approve' as const, from: -1}])
/** One of the first commits, mostly of those from `BEGIN`, and for approving one of the last. */
const nth = fc.nat({max: 5})
const change = fc.record({does: fc.constant('change' as const), from: nth, row: fc.nat({max: ROWS - 1}), says: fc.constantFrom('x', 'x', 'x', '[skip ci]')})
const step = fc.oneof(
  {weight: 2, arbitrary: change},
  {weight: 3, arbitrary: fc.record({does: fc.constant('take in' as const), into: nth, from: nth, isTrue: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({does: fc.constant('approve' as const), from: fc.constantFrom(-1, -1, -2, -3)})},
)
/** What's changed, with the lines around it. */
const stretchesIn = (patch: string) => patch.split(/^@@ .*\n/m).slice(1).map(stretch => stretch.trimEnd())

fuzz('what’s shown is what goes in, whatever history it has', 8, fc.asyncProperty(fc.array(step, {minLength: 4, maxLength: 10}), async steps => {
  const repository = createRepository()
  vi.stubGlobal('fetch', repository.fetch)
  try {
    const {main, commit, mergeInto, between, pageOf, since, start} = repository
    const first = Array.from({length: ROWS}, (_, row) => `row ${row}`)
    const rows = new Map([[commit({a: first.join('\n')}, [start]), first]])
    const pick = (at: number) => [...rows.keys()].at(at % rows.size)!
    for (const [count, next] of [...BEGIN, ...steps].entries()) {
      if (next.does === 'change') {
        const changed = rows.get(pick(next.from))!.with(next.row, `row ${next.row} from ${count}`)
        rows.set(commit({a: changed.join('\n')}, [pick(next.from)], next.says), changed)
      } else if (next.does === 'take in') {
        const [into, from] = [pick(next.into), pick(next.from)]
        const merged = next.isTrue ? mergeInto(into, from, 'A merge') : commit({}, [into, from])
        if (merged) rows.set(merged, repository.read(merged, 'a').split('\n'))
      } else {
        const [before, sha] = [main(), pick(next.from)]
        const changes = await repository.changes(sha) as Changes | 'conflict'
        if (changes === 'conflict' || !since(before, sha).length) continue
        const does = between(before, mergeInto(before, sha, 'The same')!)
        expect(changes.files.map(({lines}) => lines)).toEqual(does.map(({patch}) => patch.split('\n').filter(line => /^[+-]/.test(line))))
        if (!changes.isOnPage) continue
        const page = pageOf(before, sha).map(({patch}) => patch).join('\n')
        for (const stretch of does.flatMap(({patch}) => stretchesIn(patch))) expect(page).toContain(stretch)
        await repository.approve(sha, changes)
        expect(between(before, main())).toEqual(does)
        expect(repository.wordsSince(start)).not.toContain('[skip ci]')
        rows.set(main(), repository.read(main(), 'a').split('\n'))
      }
    }
  } finally {
    repository.remove()
  }
}))
