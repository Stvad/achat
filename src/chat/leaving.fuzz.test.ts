import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createCatcher, fuzz} from '@/fuzz.testing'
import {offline, refusal} from './engine.testing'
import {joiningIn} from './joining.testing'

const ROOM = '!r:x'
type State = 'invited' | 'joined' | 'gone'
const soon = fc.constantFrom(0, 1, 50, 400, 3000)
/** The last is longer than achat waits for the engine. */
const slow = fc.constantFrom(0, 1, 50, 400, 3000, 6000, 29_000, 31_000)
const scene = fc.record({
  state: fc.constantFrom<State>('invited', 'invited', 'invited', 'joined'),
  /** What syncs bring, each some time after the one before. */
  syncs: fc.array(fc.record({ms: soon, state: fc.constantFrom<State>('gone', 'joined', 'invited')}), {maxLength: 4}),
  kick: fc.record({ms: soon, how: fc.constantFrom('done', 'refused', 'offline')}),
  created: fc.record({ms: slow, how: fc.constantFrom('there', 'there', 'there', 'missing', 'broken')}),
  opened: fc.record({ms: slow, how: fc.constantFrom('claims nothing', 'claims nothing', 'claims nothing', 'claims another', 'broken')}),
})
const after = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms) })

fuzz('declining takes only a waiting invitation out of the engine that claims no other room, whatever happens meanwhile', 400, fc.asyncProperty(scene, async ({state: first, syncs, kick, created, opened}) => {
  vi.useFakeTimers()
  const {expecting, rethrow} = createCatcher()
  try {
    let state = first
    const calls: string[] = []
    const knowsNoClaim = created.how === 'there' && created.ms < 30_000 && opened.how === 'claims nothing' && opened.ms < 30_000
    const rpc = {
      members: {kick: async () => {
        calls.push('kick')
        await after(kick.ms)
        if (kick.how === 'refused') throw refusal(403)
        if (kick.how === 'offline') throw offline()
        return null
      }},
      room_state: {eventsRaw: async () => {
        await after(created.ms)
        if (created.how === 'broken') throw new Error('broken')
        return created.how === 'there' ? [{type: 'm.room.create'}] : []
      }},
      rooms: {
        open: async () => {
          await after(opened.ms)
          if (opened.how === 'broken') throw new Error('broken')
          return {predecessor: opened.how === 'claims nothing' ? null : {room_id: '!other:x', via: []}}
        },
        leave: async () => {
          calls.push('leave')
          expecting(() => {
            expect(first, 'what this person declined').toBe('invited')
            expect(state, 'what it is now').toBe('invited')
            expect(knowsNoClaim, 'no other room goes as well').toBe(true)
            expect(kick.how, 'the server knows').not.toBe('offline')
          })
          state = 'gone'
          return null
        },
      },
    }
    void (async () => { for (const sync of syncs) { await after(sync.ms); state = sync.state } })()
    const result = joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => (state === 'gone' ? [] : [{room_id: ROOM, state}])}).leave(ROOM).then(() => 'done', () => 'failed')
    await vi.runAllTimersAsync()
    const ended = await result
    expect(calls).toEqual(calls.includes('leave') ? ['kick', 'leave'] : ['kick'])
    if (kick.how === 'offline' || (kick.how === 'refused' && first === 'joined')) expect(ended).toBe('failed')
    if (kick.how === 'done') expect(ended).toBe('done')
    if (first === 'invited' && kick.how !== 'offline' && !syncs.length) {
      expect(calls.includes('leave'), 'one that nothing else takes out').toBe(knowsNoClaim)
      if (!knowsNoClaim && kick.how === 'refused') expect(ended, 'the person hears of it').toBe('failed')
    }
    rethrow()
  } finally {
    vi.useRealTimers()
  }
}))
