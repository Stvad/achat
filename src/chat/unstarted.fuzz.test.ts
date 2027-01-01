import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createCatcher, fuzz, mostly} from '@/fuzz.testing'
import {BEA, CALL_SLOTS, CLEO, close, createServer, ME, open, UNREADABLE, wait, type Room} from './unstarted.testing'

// A chat that couldn't be started leaves a room behind, which achat takes out of the list and leaves later. Whatever happens
// meanwhile, here or in other apps, and whenever achat is closed: it never does that to a room that somebody else was ever in
// or invited to, that something was written in, that was opened here, that another app made, or that this person got when
// starting a chat. In the end nothing is left over, and nobody was asked into two chats with the same person.

const act = fc.oneof(
  {weight: 4, arbitrary: fc.record({
    kind: fc.constant('start' as const),
    group: fc.boolean(),
    people: fc.subarray([BEA, CLEO]),
    /** Whether Bea's server answers, and whether the answer of ours gets here. */
    theirs: fc.boolean(),
    answer: mostly,
    /** achat is closed while it waits. */
    closes: fc.integer({min: 0, max: 5}).map(n => n === 0),
  })},
  {weight: 3, arbitrary: fc.record({kind: fc.constant('wait' as const), minutes: fc.nat(12)})},
  {weight: 1, arbitrary: fc.record({kind: fc.constant('reopen' as const)})},
  {weight: 1, arbitrary: fc.record({kind: fc.constant('hear' as const)})},
  {weight: 1, arbitrary: fc.record({kind: fc.constant('answers' as const), are: fc.boolean()})},
  // On another device, in the newest room or an older one.
  {weight: 2, arbitrary: fc.record({kind: fc.constant('elsewhere' as const), what: fc.constantFrom('message', 'invite', 'decline', 'topic', 'visibility', 'rename', 'no calls'), back: fc.nat(2)})},
  {weight: 1, arbitrary: fc.record({kind: fc.constant('open' as const), back: fc.nat(2)})},
  {weight: 1, arbitrary: fc.record({kind: fc.constant('made elsewhere' as const), name: fc.constantFrom('Holiday', 'Work')})},
)

fuzz('leaves and hides only what’s left of a chat that wasn’t started, and all of that', 400, fc.asyncProperty(fc.array(act, {maxLength: 14}), async acts => {
  localStorage.clear()
  vi.useFakeTimers({now: Date.UTC(2026, 11, 28)})
  const {expecting, rethrow} = createCatcher()
  try {
    const world = createServer()
    const {server, rpc} = world
    /** Got by starting a chat, or made in another app. */
    const wanted = new Set<string>()
    let unheard = new Set<string>()
    const opened = new Set<string>()
    const isLeftOver = ({id, events}: Room) => !wanted.has(id) && !opened.has(id) && events.every(({type, state_key, content}: {type: string; state_key?: unknown; content?: {status?: unknown}}) => state_key !== null && type !== 'm.room.topic' && content?.status !== 'closed' && (type !== 'm.room.member' || state_key === ME))
    /** What this person changed there may also be a reason to keep it. */
    const isAsMade = ({events}: Room) => ['m.room.history_visibility', 'm.room.member'].every(type => events.filter(event => event.type === type).length === 1)
    const {kick} = rpc.members
    const leave = kick.getMockImplementation()!
    kick.mockImplementation(async given => {
      const room = server.rooms.find(({id}) => id === given.room_id)!
      if (server.answers) expecting(() => expect(isLeftOver(room), `it left ${room.id}`).toBe(true))
      return leave(given)
    })
    const [createDm, create] = [rpc.rooms.createDm.getMockImplementation()!, rpc.rooms.create.getMockImplementation()!]
    const openNow = () => open(world, ({id}) => !unheard.has(id))
    let chat = openNow()
    for (const now of acts) {
      if (now.kind === 'start') {
        const goes = async (making: () => Promise<string>) => {
          if (!server.answers) throw new Error('no connection')
          const made = await making().finally(() => unheard.add(server.last().id))
          if (now.closes) return new Promise<string>(() => {})
          if (!now.answer) throw new Error('no connection')
          return made
        }
        rpc.rooms.createDm.mockImplementation(given => goes(() => createDm(given)))
        rpc.rooms.create.mockImplementation(given => goes(() => create(given)))
        server.theirs = now.theirs
        const starting = now.group ? chat.group({name: 'Holiday', people: now.people, encrypted: true}) : chat.direct(BEA)
        // What a group without anybody leaves behind looks like what was wanted.
        const isAlone = now.group && now.people.length === 0
        const before = server.rooms.length
        const settled = starting.then(id => void wanted.add(id), () => {})
        await wait(0)
        if (now.closes) {
          close()
          chat = openNow()
        } else await settled
        if (isAlone) server.rooms.slice(before).forEach(({id}) => wanted.add(id))
      } else if (now.kind === 'wait') await wait(now.minutes)
      else if (now.kind === 'reopen') {
        close()
        chat = openNow()
      } else if (now.kind === 'hear') unheard = new Set()
      else if (now.kind === 'answers') server.answers = now.are
      else if (now.kind === 'made elsewhere') {
        // In the same minute, one of the same name with nobody in it can't be told apart.
        await wait(2)
        wanted.add(server.make({name: now.name}).id)
        await wait(2)
      }
      else {
        const room = server.rooms.at(-1 - now.back)
        if (room?.membership !== 'joined') continue
        await wait(0.1)
        if (now.kind === 'open') {
          if (unheard.has(room.id)) continue
          chat.opened(room.id)
          opened.add(room.id)
        } else if (now.what === 'message') server.add(room, UNREADABLE, {}, null)
        else if (now.what === 'visibility') server.add(room, 'm.room.history_visibility')
        else if (now.what === 'rename') server.member(room, ME, 'join')
        else if (now.what === 'topic') server.add(room, 'm.room.topic')
        else if (now.what === 'no calls') server.add(room, CALL_SLOTS[0][0], {status: 'closed'}, CALL_SLOTS[0][1])
        else server.member(room, CLEO, now.what === 'invite' ? 'invite' : 'leave')
      }
      const shown = await chat.rooms()
      const hidden = server.rooms.filter(({id, membership}) => membership === 'joined' && !unheard.has(id) && !shown.includes(id))
      if (server.answers) expect(hidden.filter(room => !isLeftOver(room)).map(({id}) => id), 'hidden').toEqual([])
    }
    server.answers = true
    unheard = new Set()
    for (let i = 0; i < 4; i++) {
      await chat.rooms()
      await wait(6)
    }
    // Then groups can't be told apart for sure, and stay.
    const hasGroupForOne = acts.some(one => one.kind === 'start' && one.group && !one.people.length)
    expect(server.rooms.filter(room => room.membership === 'joined' && isLeftOver(room) && isAsMade(room) && !(hasGroupForOne && room.name === 'Holiday')).map(({id}) => id), 'left over').toEqual([])
    // Somebody who was asked in elsewhere makes it another chat.
    const chatsWithBea = server.rooms.filter(({name, events, membership}) => name === 'Empty Room' && membership === 'joined' && events.some(({type, state_key}) => type === 'm.room.member' && state_key === BEA) && !events.some(({state_key}) => state_key === CLEO))
    expect(chatsWithBea.length, 'chats with Bea').toBeLessThan(2)
    rethrow()
  } finally {
    close()
    vi.useRealTimers()
  }
}))
