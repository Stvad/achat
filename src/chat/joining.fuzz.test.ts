import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {createJoining} from './joining'

// Making a group is one request, but a server makes the room first and then invites one after the other. It can fail
// after any of that, or its answer can get lost. However often that happens, pressing the button until it works makes
// one group with everybody in it, and nobody who was left out by then.

const ME = '@me:x'
const PEOPLE = ['@ann:x', '@bob:x', '@cid:x']
const people = fc.subarray(PEOPLE)
/** What happens to a request, and before the person tries again. */
const press = fc.record({
  /** After how many steps of the server it's over. */
  steps: fc.nat(5),
  answer: fc.boolean(),
  state: fc.boolean(),
  /** Whether the device has heard of new rooms by the next try. */
  hears: fc.integer({min: 0, max: 4}).map(n => n > 0),
  /** Somebody says no to the invitation meanwhile. */
  leaves: fc.option(fc.constantFrom(...PEOPLE)),
  /** They change whom they want in it. */
  people: fc.option(people),
  /** How long the server takes, and how long it is until the next try, in minutes. */
  takes: fc.nat(3),
  pause: fc.nat(3),
  /** In another app they make such a group too, but give up here for some hours before and after that. */
  elsewhere: fc.integer({min: 0, max: 3}).map(n => n === 0),
})

interface Room {id: string; madeAt: number; name: string; state: string; creator: string; encrypted: boolean; members: Map<string, string>}

fuzz('makes one group with everybody in it who was picked, however often it fails on the way', 300, fc.asyncProperty(people, fc.boolean(), fc.boolean(), fc.array(press, {maxLength: 6}), async (first, encrypted, hasLoaded, presses) => {
  let time = Date.UTC(2026, 11, 26)
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => time)
  const pass = (minutes: number) => { time += minutes * 60_000 }
  const NAME = 'Holiday'
  const all: Room[] = []
  const add = (creator: string, {isEncrypted = encrypted, name = NAME, state = 'joined'} = {}) => {
    const room = {id: `!${all.length}`, madeAt: time, name, state, creator, encrypted: isEncrypted, members: new Map([[creator, 'join'], [ME, 'join']])}
    all.push(room)
    return room
  }
  add(ME) // of the same name, from long ago
  pass(600)
  /** By the button. */
  const made: Room[] = []
  /** The list of rooms may come only later. */
  let heard = hasLoaded ? [...all] : []
  let now: typeof press extends fc.Arbitrary<infer T> ? T : never
  /** Made although the device knew of one that would do. */
  const needless: Room[] = []
  let wanted = first
  const unwantedIn = ({members}: Room) => [...members].filter(([id, membership]) => id !== ME && membership !== 'leave' && !wanted.includes(id))
  const lost = () => new Error('no connection')
  const invite = (room: Room, id: string) => {
    if (room.members.get(id) === 'invite' || room.members.get(id) === 'join') throw new Error('they are in it already')
    room.members.set(id, 'invite')
  }
  const rpc = {
    rooms: {
      create: async ({name, invite: invited, encrypted}: {name: string; invite: string[]; encrypted: boolean}) => {
        if (now.steps === 0) throw lost()
        needless.push(...made.filter(room => heard.includes(room) && unwantedIn(room).length === 0))
        pass(now.takes / 2)
        const room = add(ME, {isEncrypted: encrypted, name})
        pass(now.takes / 2)
        made.push(room)
        invited.forEach((id, i) => i + 1 < now.steps && invite(room, id))
        if (invited.length >= now.steps || !now.answer) throw lost()
        return room.id
      },
      invite: async ({room_id, user_id}: {room_id: string; user_id: string}) => {
        if (now.steps-- <= 0) throw lost()
        invite(all.find(({id}) => id === room_id)!, user_id)
        if (!now.answer) throw lost()
      },
    },
    room_state: {
      fullState: async ({room_id}: {room_id: string}) => {
        if (!now.state) throw lost()
        const room = all.find(({id}) => id === room_id)!
        return [
          {type: 'm.room.create', state_key: '', sender: room.creator, origin_server_ts: room.madeAt}, ...(room.encrypted ? [{type: 'm.room.encryption', state_key: ''}] : []),
          ...[...room.members].map(([state_key, membership]) => ({type: 'm.room.member', state_key, content: {membership}})),
        ]
      },
    },
  }
  const rooms = () => heard.map(({id, name, state}) => ({room_id: id, name, state}))
  const joining = createJoining({engine: {rpc}, userId: ME, rooms} as unknown as ChatCore)

  let opened: string | null = null
  for (const each of [...presses, {steps: 99, answer: true, state: true, hears: true, leaves: null, people: null, takes: 0, pause: 0, elsewhere: false}]) {
    now = {...each}
    opened = await joining.group({name: NAME, people: wanted, encrypted}).catch(() => null)
    if (opened !== null) break
    if (each === presses[0]) {
      add(PEOPLE[0])
      // On another device.
      add(ME, {isEncrypted: !encrypted})
      add(ME, {name: 'Work'})
      add(ME, {state: 'left'})
    }
    pass(each.pause)
    if (each.elsewhere) {
      pass(300)
      add(ME)
      pass(300)
    }
    if (each.hears) heard = [...all]
    const last = made.at(-1)
    if (each.leaves && last?.members.has(each.leaves)) last.members.set(each.leaves, 'leave')
    wanted = each.people ?? wanted
  }
  expect(needless, 'a second one only if the device hasn’t heard of the first, or somebody in it isn’t wanted any more').toEqual([])
  const group = made.find(({id}) => id === opened)
  expect(group, 'it leads to one of them').toBeDefined()
  expect(unwantedIn(group!), 'nobody is in it who was left out').toEqual([])
  expect(wanted.filter(id => (group!.members.get(id) ?? 'leave') === 'leave'), 'nobody is left out').toEqual([])
  clock.mockRestore()
}))
