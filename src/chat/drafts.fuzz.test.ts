import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {emptyStorage, failNowAndThen, loadDrafts, turn} from './storage.testing'

// Files that wait to be sent, on a device whose storage fails now and then, as Safari's does.

const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({kind: fc.constant('keep' as const), place: fc.constantFrom('!a', '!a $t')})},
  {weight: 3, arbitrary: fc.record({kind: fc.constant('piece' as const), which: fc.nat(5)})},
  {weight: 4, arbitrary: fc.record({kind: fc.constant('drop' as const), which: fc.nat(5)})},
  {weight: 3, arbitrary: fc.record({kind: fc.constant('wait' as const), turns: fc.nat(6)})},
)

fuzz('brings back exactly what was neither sent nor thrown away, whenever the storage fails', 100, fc.asyncProperty(
  fc.array(step, {size: 'max', maxLength: 14}), fc.array(fc.boolean(), {minLength: 1, maxLength: 8}), async (steps, fails) => {
    emptyStorage()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    failNowAndThen(fails)
    try {
      const createDrafts = await loadDrafts()
      const {files} = createDrafts('@me:x')
      const kept: {id: number; place: string; pieces: string[]; dropped?: true}[] = []
      const under: Promise<unknown>[] = []
      const expected: (boolean | undefined)[] = []
      for (const each of steps) {
        if (each.kind === 'wait') for (let i = 0; i < each.turns; i++) await turn()
        else if (each.kind === 'keep') {
          const file = {id: files.newId(), place: each.place, pieces: ['0']}
          kept.push(file)
          under.push(files.keep('files', file.place, file.id, '0'))
          expected.push(true)
        } else if (kept.length) {
          const file = kept[each.which % kept.length]
          if (each.kind === 'drop') {
            file.dropped = true
            under.push(files.drop('files', file.place, file.id))
            expected.push(undefined)
          } else {
            // Also of one that was dropped, as when a recorder is a moment late.
            const piece = String(file.pieces.length)
            under.push(files.keep('files', file.place, file.id, piece, file.pieces.length))
            expected.push(!file.dropped)
            file.pieces.push(piece)
          }
        }
      }
      expect(await Promise.all(under), 'says what is on the device').toEqual(expected)
      const waiting = kept.flatMap(({dropped, ...file}) => (dropped ? [] : [file]))
      expect([...files.places()].sort()).toEqual([...new Set(waiting.map(({place}) => place))].sort())
      expect(await createDrafts('@me:x').files.all('files')).toEqual(waiting)
      expect(warn).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  }))
