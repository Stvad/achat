import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createDrafts} from './drafts'
import {emptyStorage, endPage, failNowAndThen, LEFT_OVER, loadDrafts, notes, storageOf, stored, turn} from './storage.testing'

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
      expect(warn.mock.calls.filter(([said]) => said !== LEFT_OVER)).toEqual([])
      // Then all of it is sent, and achat ends at once.
      const {files: last} = createDrafts('@me:x')
      waiting.forEach(({place, id}) => void last.drop('files', place, id))
      endPage()
      for (let i = 0; i < 3; i++) {
        const {files: next} = (await loadDrafts())('@me:x')
        expect(await next.all('files'), 'nothing that was sent').toEqual([])
        await vi.waitFor(() => expect([...next.places()]).toEqual([]))
        for (let j = 0; j < 20; j++) await turn()
      }
      expect([await stored(), notes()]).toEqual([0, []])
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  }))

const START = 'achat.draft @me:x text '
fuzz('says that text isn’t kept exactly while some of it isn’t', 300, fc.property(
  fc.array(fc.oneof(
    {weight: 4, arbitrary: fc.record({place: fc.constantFrom('!a', '!b', '!c'), length: fc.option(fc.nat(60))})},
    {weight: 1, arbitrary: fc.record({room: fc.nat(300)})},
  ), {size: 'max', maxLength: 20}), steps => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    localStorage.clear()
    const real = localStorage
    const space = storageOf(200)
    vi.stubGlobal('indexedDB', {open: () => ({})}) // never answers, and isn't what this is about
    try {
      const {save, saved, texts} = createDrafts('@me:x')
      const written = new Map<string, string>()
      let areKept = true
      texts.subscribe(() => { areKept = texts.areKept() })
      for (const each of steps) {
        if ('room' in each) {
          space.room = each.room
          continue
        }
        const text = each.length === null ? null : 'x'.repeat(each.length)
        if (text === null) written.delete(each.place)
        else written.set(each.place, text)
        save('text', each.place, text)
        expect(saved('text')).toEqual(written)
        const there = new Map(Object.keys(real).flatMap(key => (key.startsWith(START) ? [[key.slice(START.length), JSON.parse(real.getItem(key)!) as string]] : [])))
        expect(areKept).toBe([...written].every(([place, one]) => there.get(place) === one))
        expect([...there.keys()].filter(place => !written.has(place))).toEqual([])
      }
    } finally {
      vi.unstubAllGlobals()
      warn.mockRestore()
    }
  }))
