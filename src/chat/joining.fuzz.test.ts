import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {joiningIn} from './joining.testing'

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
  /** Whether the device's list has new rooms by the next try. */
  hears: fc.integer({min: 0, max: 4}).map(n => n > 0),
  /** Somebody says no to the invitation meanwhile. */
  leaves: fc.option(fc.constantFrom(...PEOPLE)),
  /** Somebody writes there. */
  writes: fc.integer({min: 0, max: 5}).map(n => n === 0),
  /** They change whom they want in it. */
  people: fc.option(people),
  /** How long the server takes, and how long it is until the next try, in minutes. */
  takes: fc.nat(3),
  pause: fc.nat(3),
  /** In another app they make such a group too, but give up here for some hours before and after that. */
  elsewhere: fc.integer({min: 0, max: 3}).map(n => n === 0),
})

interface Room {id: string; madeAt: number; name: string; state: string; creator: string; encrypted: boolean; members: Map<string, string>; isUsed: boolean}

fuzz('makes one group with everybody in it who was picked, however often it fails on the way', 300, fc.asyncProperty(people, fc.boolean(), fc.boolean(), fc.array(press, {maxLength: 6}), async (first, encrypted, hasLoaded, presses) => {
  localStorage.clear()
  let time = Date.UTC(2026, 11, 26)
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => time)
  const pass = (minutes: number) => { time += minutes * 60_000 }
  const NAME = 'Holiday'
  const all: Room[] = []
  const add = (creator: string, {isEncrypted = encrypted, name = NAME, state = 'joined'} = {}) => {
    const room = {id: `!${all.length}`, madeAt: time, name, state, creator, encrypted: isEncrypted, members: new Map([[creator, 'join'], [ME, 'join']]), isUsed: false}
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
  /** Made although there was one that would do. */
  const needless: Room[] = []
  let wanted = first
  /** The server may still be inviting any of them. */
  const tried = new Set<string>()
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
        needless.push(...made.filter(room => !room.isUsed && unwantedIn(room).length === 0 && [...tried].every(id => wanted.includes(id))))
        invited.forEach(id => tried.add(id))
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
      join: async () => null,
    },
    room_state: {
      fullState: async ({room_id}: {room_id: string}) => {
        if (!now.state) throw lost()
        const room = all.find(({id}) => id === room_id)!
        return [
          {type: 'm.room.create', event_id: '$made', state_key: '', sender: room.creator, origin_server_ts: room.madeAt}, {type: 'm.room.name', state_key: '', content: {name: room.name}}, ...(room.encrypted ? [{type: 'm.room.encryption', state_key: ''}] : []),
          ...[...room.members].map(([state_key, membership]) => ({type: 'm.room.member', state_key, content: {membership}})),
        ]
      },
    },
    timeline: {timestampToEvent: async ({room_id}: {room_id: string}) => {
      if (!now.state) throw lost()
      return all.find(({id}) => id === room_id)!.isUsed ? '$message' : '$made'
    }},
  }
  const rooms = () => heard.map(({id, name, state}) => ({room_id: id, name, state}))
  const joinedRooms = async () => {
    if (!now.state) throw lost()
    return all.filter(({state}) => state === 'joined').map(({id}) => id)
  }
  const joining = joiningIn({engine: {rpc}, userId: ME, rooms}, undefined, {joinedRooms})

  let opened: string | null = null
  for (const each of [...presses, {steps: 99, answer: true, state: true, hears: true, leaves: null, writes: false, people: null, takes: 0, pause: 0, elsewhere: false}]) {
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
    if (each.writes && last) last.isUsed = true
    wanted.forEach(id => tried.add(id))
    wanted = each.people ?? wanted
  }
  expect(needless, 'a second one only if the first was used, or somebody who was tried isn’t wanted any more').toEqual([])
  const group = made.find(({id}) => id === opened)
  expect(group, 'it leads to one of them').toBeDefined()
  expect(group!.isUsed, 'nobody comes to what was written before').toBe(false)
  expect(unwantedIn(group!), 'nobody is in it who was left out').toEqual([])
  expect(wanted.filter(id => (group!.members.get(id) ?? 'leave') === 'leave'), 'nobody is left out').toEqual([])
  clock.mockRestore()
}))

// Two people can have several chats: one of them left, came back, or began another. "Send a message" goes to one where both are
// and nobody else, encrypted if there is such a one, whatever the order they're listed in, and disturbs nobody then.

const BEA = '@bea:x'
const membership = fc.constantFrom('join', 'join', 'invite', 'leave', 'ban')
const chatWithBea = fc.record({
  state: fc.constantFrom('joined', 'joined', 'joined', 'invited', 'left'),
  bea: membership,
  /** Somebody who came later. */
  cid: fc.option(membership, {freq: 2}),
  at: fc.option(fc.nat(9)),
  isClosed: fc.integer({min: 0, max: 4}).map(n => n === 0),
  /** Which of the two say that it's a direct chat, and with whom. */
  listed: fc.constantFrom<string[]>([BEA], [BEA], [], [BEA, '@cid:x']),
  onServer: fc.constantFrom<string[]>([BEA], [BEA], [], ['@cid:x'], [BEA, '@cid:x']),
  isFromBea: fc.boolean(),
  encrypted: fc.boolean(),
  /** Whether the server says what's in it. */
  answers: fc.integer({min: 0, max: 4}).map(n => n > 0),
})

fuzz('goes to a chat that’s for the two of them alone if there is one, and asks or makes nothing then', 400, fc.asyncProperty(fc.array(chatWithBea, {maxLength: 5}), async chats => {
  localStorage.clear()
  const rooms = chats.map((chat, i) => ({...chat, id: `!${i}`}))
  const view = ({id, state, at, isClosed, listed, encrypted}: typeof rooms[number]) =>
    ({room_id: id, state, room_kind: 'text', is_direct: listed.length > 0, direct_targets: listed, is_tombstoned: isClosed, encrypted, latest_event: at === null ? null : {timestamp: at}})
  const done: string[] = []
  const rpc = {
    rooms: {
      createDm: async () => rooms.find(({state, isClosed, listed}) => state === 'joined' && !isClosed && listed.join() === BEA)?.id ?? (done.push('made'), '!made'),
      invite: async ({room_id}: {room_id: string}) => void done.push(`invited to ${room_id}`),
    },
    account: {
      data: async () => Object.fromEntries([BEA, '@cid:x'].map(who => [who, rooms.flatMap(({id, onServer}) => (onServer.includes(who) ? [id] : []))])),
      inviteTriage: async () => rooms.flatMap(({id, state, isFromBea}) => (state === 'invited' ? [{room_id: id, inviter: isFromBea ? BEA : '@cid:x'}] : [])),
    },
    members: {member: async ({room_id}: {room_id: string}) => ({membership: rooms.find(({id}) => id === room_id)?.bea ?? 'invite'})},
    room_state: {
      fullState: async ({room_id}: {room_id: string}) => {
        const {bea = 'invite', cid = null, encrypted = true, answers = true} = rooms.find(({id}) => id === room_id) ?? {}
        if (!answers) throw new Error('busy')
        return [...(encrypted ? [{type: 'm.room.encryption', state_key: ''}] : []), ...Object.entries({[ME]: 'join', [BEA]: bea, '@cid:x': cid ?? 'leave'}).map(([state_key, is]) => ({type: 'm.room.member', state_key, content: {membership: is}}))]
      },
    },
  }
  const roomId = await joiningIn({engine: {rpc}, userId: ME, rooms: () => rooms.map(view)}).direct(BEA)
  /** The list can be behind the server. But only the list counts for a room of which the server doesn't say who's in it. */
  const isWithBea = ({listed, onServer, answers}: typeof rooms[number]) => listed.join() === BEA || (answers && onServer.join() === BEA)
  const isAlone = ({cid, answers}: typeof rooms[number]) => !answers || !['join', 'invite'].includes(cid as string)
  const could = rooms.filter(room => room.state === 'joined' && !room.isClosed && isWithBea(room) && isAlone(room) && ['join', 'invite'].includes(room.bea))
  const encryptedIn = (some: typeof rooms) => (some.some(({encrypted}) => encrypted) ? some.filter(({encrypted}) => encrypted) : some)
  const there = encryptedIn(could.filter(({bea}) => bea === 'join'))
  const invited = encryptedIn(could.filter(({bea}) => bea === 'invite'))
  const offered = rooms.filter(({state, isFromBea, listed}) => state === 'invited' && isFromBea && listed.length > 0)
  const chosen = rooms.find(({id}) => id === roomId)
  if (there.length) expect(there, 'both are there, alone').toContain(chosen)
  else if (offered.length) expect(offered, 'they asked').toContain(chosen)
  else if (invited.length) expect(invited, 'they only have to accept').toContain(chosen)
  if (there.length || offered.length || invited.length) expect(done, 'nobody hears of it').toEqual([])
  const sure = there.filter(({answers, listed}) => answers && listed.join() === BEA)
  if (sure.length && there.every(({listed}) => listed.join() === BEA)) expect(chosen!.at ?? 0, 'the newest message').toBe(Math.max(...sure.map(({at}) => at ?? 0)))
  expect(done.length, 'at most one is made or asked').toBeLessThan(2)
  expect(chosen ? chosen.state !== 'left' : roomId === '!made', 'somewhere this person can go').toBe(true)
}))
