import {IDBFactory, IDBKeyRange, IDBObjectStore} from 'fake-indexeddb'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'

// Files that wait to be sent, on a device whose storage fails now and then, as Safari's does.

const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({kind: fc.constant('keep' as const), place: fc.constantFrom('!a', '!a $t')})},
  {weight: 3, arbitrary: fc.record({kind: fc.constant('piece' as const), which: fc.nat(5)})},
  {weight: 4, arbitrary: fc.record({kind: fc.constant('drop' as const), which: fc.nat(5)})},
  {weight: 3, arbitrary: fc.record({kind: fc.constant('wait' as const), turns: fc.nat(6)})},
)

const turn = () => new Promise(resolve => setImmediate(resolve))

/** Undoes the writes that `fails` picks, each at most once: twice in a row is more than achat promises to survive. */
const failNowAndThen = (fails: readonly boolean[]) => {
  const failed = new Set<string>()
  let writes = 0
  for (const kind of ['put', 'delete'] as const) {
    const write = IDBObjectStore.prototype[kind] as (...given: unknown[]) => IDBRequest
    vi.spyOn(IDBObjectStore.prototype, kind).mockImplementation(function (this: IDBObjectStore, ...given: unknown[]) {
      const request = write.apply(this, given)
      const what = JSON.stringify([kind, given])
      if (fails[writes++ % fails.length] && !failed.has(what)) {
        failed.add(what)
        this.transaction.abort()
      }
      return request
    } as never)
  }
}

fuzz('brings back exactly what was neither sent nor thrown away, whenever the storage fails', 100, fc.asyncProperty(
  fc.array(step, {maxLength: 14}), fc.array(fc.boolean(), {minLength: 1, maxLength: 8}), async (steps, fails) => {
    vi.resetModules() // the open database is kept there
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    localStorage.clear()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    failNowAndThen(fails)
    try {
      const {createDrafts} = await import('./drafts')
      const {files} = createDrafts('@me:x')
      const kept: {id: number; place: string; pieces: string[]; dropped?: true}[] = []
      const under: Promise<boolean | void>[] = []
      for (const each of steps) {
        if (each.kind === 'wait') for (let i = 0; i < each.turns; i++) await turn()
        else if (each.kind === 'keep') {
          const file = {id: files.newId(), place: each.place, pieces: ['0']}
          kept.push(file)
          under.push(files.keep('files', file.place, file.id, '0'))
        } else if (kept.length) {
          const file = kept[each.which % kept.length]
          if (each.kind === 'drop') {
            file.dropped = true
            under.push(files.drop('files', file.place, file.id))
          } else {
            // Also of one that was dropped, as when a recorder is a moment late.
            const piece = String(file.pieces.length)
            under.push(files.keep('files', file.place, file.id, piece, file.pieces.length))
            file.pieces.push(piece)
          }
        }
      }
      expect(await Promise.all(under), 'all of it must be said to be kept').not.toContain(false)
      const waiting = kept.flatMap(({dropped, ...file}) => (dropped ? [] : [file]))
      expect([...files.places()].sort()).toEqual([...new Set(waiting.map(({place}) => place))].sort())
      expect(await createDrafts('@me:x').files.all('files')).toEqual(waiting)
      expect(warn).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  }))
