import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz} from '@/fuzz.testing'
import type {Role, RoomPerson} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {LEVEL} from './people'
import {createRoomExtensions} from './roomExtensions'
import {createRoomSettings} from './roomSettings'

// One event has everybody's role and all rules of a room. Whatever is changed at the same time, fails or is slow,
// each change arrives with nothing else in it, and what was said to have worked is there.

const TYPE = 'dev.achat.room.extension'
const ROOMS = ['!a:x', '!b:x']
interface Content {
  users: Record<string, number>
  events: Record<string, number>
  [rule: string]: unknown
}
const step = fc.record({
  act: fc.constantFrom('role', 'role', 'everyone', 'everyone', 'again', 'others', 'answer', 'answer', 'answer', 'answer', 'fails', 'wait'),
  pick: fc.nat(5), room: fc.constantFrom(...ROOMS), role: fc.constantFrom<Role>('admin', 'moderator', 'member'), isOn: fc.boolean(),
})

fuzz('changes one thing at a time in who may do what', 60, fc.asyncProperty(fc.array(step, {maxLength: 40, size: 'max'}), async steps => {
  vi.useFakeTimers()
  const server = new Map(ROOMS.map(room => [room, {users: {'@me:x': 100}, events: {'m.room.name': 50}, state_default: 50, users_default: 0, 'org.example.own': 0} as Content]))
  const {later, answer, answerAll, isOpen} = createAnswers()
  /** What each event that arrived changed. */
  const changes: string[][] = []
  /** How many requests of each room are on their way. Nobody else changes it meanwhile: Matrix can't say no to an old copy. */
  const busy = new Map(ROOMS.map(room => [room, 0]))
  const entries = ({users, events, ...rest}: Content) => new Map([
    ...Object.entries(users).map(([id, level]) => [`user ${id}`, level] as const), ...Object.entries(events).map(([type, level]) => [`event ${type}`, level] as const), ...Object.entries(rest),
  ])
  const arrive = (room: string, next: Content) => {
    const [before, after] = [entries(server.get(room)!), entries(next)]
    changes.push([...new Set([...before.keys(), ...after.keys()])].filter(key => before.get(key) !== after.get(key)))
    server.set(room, structuredClone(next))
  }
  const {engine} = fakeEngine({
    room_state: {
      fullState: ({room_id}: {room_id: string}) => {
        const state = [{type: 'm.room.power_levels', state_key: '', content: structuredClone(server.get(room_id))}]
        return later(() => state)
      },
      // It arrives when it's sent, and then the answer can still get lost.
      sendEvent: ({room_id, content}: {room_id: string; content: Content}) => {
        arrive(room_id, content)
        return later(() => '$sent')
      },
    },
    members: {
      member: async ({room_id, user_id}: {room_id: string; user_id: string}) => ({power_level: server.get(room_id)!.users[user_id] ?? 0}),
      powerLevels: async ({room_id}: {room_id: string}) => server.get(room_id),
    },
  })
  const core = {engine, userId: '@me:x', rooms: () => [], onDispose: () => {}, onGap: () => {}, onState: () => {}} as unknown as ChatCore
  const [{setRole}, {setForEveryone}] = [createRoomSettings(core), createRoomExtensions(core)]
  const settle = () => vi.advanceTimersByTimeAsync(0)

  const failed: (() => void)[] = []
  /** Requests that failed, and changes that did because of one. */
  let [lost, refused] = [0, 0]
  /** By room and what it's about: the number of the last change that was asked for, and whether it should be there. */
  const last = new Map<string, {nth: number; holds: (() => boolean) | null}>()
  let nth = 0
  const change = (room: string, about: string, holds: () => boolean, act: () => Promise<void>) => {
    const mine = ++nth
    last.set(room + about, {nth: mine, holds: null})
    busy.set(room, busy.get(room)! + 1)
    void act().then(() => { if (last.get(room + about)!.nth === mine) last.set(room + about, {nth: mine, holds}) }, (error: Error) => {
        if (error.message === 'it failed') refused++
        failed.push(() => change(room, about, holds, act))
      })
      .finally(() => busy.set(room, busy.get(room)! - 1))
  }
  for (const [i, {act, pick, room, role, isOn}] of steps.entries()) {
    const id = `@p${pick}:x`
    if (act === 'role') {
      const person = {id, name: id, level: server.get(room)!.users[id] ?? 0} as RoomPerson
      change(room, id, () => (server.get(room)!.users[id] ?? 0) === LEVEL[role], () => setRole(room, person, role))
    } else if (act === 'everyone') change(room, TYPE, () => server.get(room)!.events[TYPE] === (isOn ? 0 : 50), () => setForEveryone(room, isOn))
    else if (act === 'again') failed.splice(pick % (failed.length || 1), 1).forEach(retry => retry())
    else if (act === 'others') { if (!busy.get(room)) server.get(room)!['org.example.own'] = i }
    else if (act === 'wait') await vi.advanceTimersByTimeAsync(400)
    else {
      if (act === 'fails' && isOpen()) lost++
      answer(pick, act === 'answer')
    }
    await settle()
  }
  await answerAll(() => vi.advanceTimersByTimeAsync(400))
  await vi.advanceTimersByTimeAsync(11_000)
  expect([...busy.values()], 'all of it ended').toEqual([0, 0])
  expect(refused, 'one that fails holds up no other').toBe(lost)
  expect(changes.filter(changed => changed.length > 1), 'one that changed something else, too').toEqual([])
  expect([...last].filter(([, {holds}]) => holds && !holds()).map(([about]) => about), 'said to have worked').toEqual([])
  vi.useRealTimers()
}))
