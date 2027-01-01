import fc from 'fast-check'
import {expect} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import {fuzz} from '../fuzz.testing'
import type {RoomSummary} from './api'
import {createNotified} from './bothEngines'
import {fakeNextEngine} from './bothEngines.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createUnreadReactions} from './unreadReactions'

/** What others did, in the order in which the server has it. `skew` is how far that person's clock is off. */
const event = fc.record({
  kind: fc.constantFrom('message', 'message', 'quiet message', 'call', 'reaction', 'reaction', 'quiet reaction'),
  skew: fc.constantFrom(0, 0, 0, 5, 50), about: fc.constantFrom('$a', '$b'), isGone: fc.boolean(),
})

fuzz('no message or call is ever hidden, and the number is right where all clocks are', 500, fc.asyncProperty(
  fc.array(event, {maxLength: 12}), fc.nat(12), fc.boolean(), fc.constantFrom(fakeEngine, fakeNextEngine), async (given, read, isCallSure, engineOf) => {
    const all = given.map((one, i) => ({...one, id: `$${i}`, at: 10 * (i + 1) + (isCallSure || one.kind.includes('reaction') ? one.skew : 0)}))
      .map(one => (one.kind.includes('reaction') ? one : {...one, isGone: false}))
    const raw = (one: typeof all[number]) => ({event_id: one.id, sender: '@ann:x', origin_server_ts: one.at, unsigned: one.isGone ? {redacted_because: {}} : {},
      content: one.kind.includes('reaction') ? {'m.relates_to': {event_id: one.about}, 'dev.achat.reacts_to': '@me:x'} : {}})
    const notifying = all.filter(({kind, isGone}) => !kind.startsWith('quiet') && !isGone)
    const after = all.slice(read)
    const isUnread = (one: typeof all[number]) => after.includes(one)
    const counts = {unread: after.filter(({kind}) => kind.includes('message')).length, notifying: notifying.filter(isUnread).length, highlight: 0, marked: false}
    const {engine} = engineOf({
      notifications: {inbox: async () => ({items: notifying.map(({id, at}) => ({room_id: '!r:x', event_id: id, ts: at, thread_root: null})), has_more: false})},
      timeline: {
        events: async ({event_type: type}: {event_type: string}) => all.filter(({kind}) => (type === 'm.reaction' ? kind.includes('reaction') : type === 'm.call.invite' && kind === 'call')).map(raw),
        unreadDiagnostics: async () => ({main: {...counts, receipt_event_id: read && all.length ? all[Math.min(read, all.length) - 1].id : null}, threads: []}),
        eventSource: async ({event_id: id}: {event_id: string}) => ({source: JSON.stringify(raw(all.find(one => one.id === id)!))}),
      },
    })
    const reactions = createUnreadReactions({engine, userId: '@me:x', onDispose: () => {}} as unknown as ChatCore, createNotified({engine, onDispose: () => {}}), () => {})
    const view = {room_id: '!r:x', counts, notification: {room: null, default: 'all'}} as unknown as RoomListItemView
    const summary = {id: '!r:x', unread: counts.notifying, unreadInRoom: counts.notifying, unreadReactions: []} as unknown as RoomSummary
    const toRead = notifying.filter(one => isUnread(one) && !one.kind.includes('reaction')).length
    expect(reactions.addTo(view, summary).unread).toBeGreaterThanOrEqual(toRead)
    await new Promise(resolve => setTimeout(resolve))
    const {unread, unreadReactions} = reactions.addTo(view, summary)
    expect(unread).toBeGreaterThanOrEqual(toRead)
    if (all.some(({at}, i) => at !== 10 * (i + 1)) || after.some(({kind}) => kind === 'quiet message')) return
    expect(unread).toBe(toRead)
    expect(new Set(unreadReactions)).toEqual(new Set(notifying.filter(one => isUnread(one) && one.kind === 'reaction').map(({about}) => about)))
  }))

const step = fc.oneof(
  // The list of rooms can tell of it later than the engine knows it.
  fc.record({kind: fc.constantFrom('message', 'call', 'reaction', 'quiet reaction'), skew: fc.constantFrom(0, 0, 50), isListed: fc.constantFrom(true, true, false)}),
  // The engine counts what notified, and notes it a moment later.
  fc.record({kind: fc.constantFrom('read', 'answered', 'answered', 'noted'), isListed: fc.constantFrom(true, true, false)}),
  // Listed at once. Otherwise, with a clock that's ahead too, a number can be too low until it is.
  fc.record({kind: fc.constantFrom('taken back', 'deleted'), isListed: fc.constant(true)}),
)
fuzz('while things happen and answers come late, a number is too low, or a reaction left out, only as long as it says that it isn’t sure', 500, fc.asyncProperty(
  fc.array(step, {maxLength: 25}), fc.constantFrom('all', 'mentions'), fc.constantFrom(fakeEngine, fakeNextEngine), fc.scheduler(), async (steps, notify, engineOf, scheduler) => {
    const all: {id: string; kind: string; at: number; isGone: boolean}[] = []
    let [read, noted] = [0, 0]
    const unread = () => all.slice(read).filter(({kind, isGone}) => !isGone && kind !== 'quiet reaction')
    const counts = () => ({unread: unread().filter(({kind}) => kind === 'message').length, notifying: unread().length, highlight: 0, marked: false})
    const raw = ({id, at, isGone}: typeof all[number]) => ({event_id: id, sender: '@ann:x', origin_server_ts: at, unsigned: isGone ? {redacted_because: {}} : {}, content: {'m.relates_to': {event_id: '$mine'}, 'dev.achat.reacts_to': '@me:x'}})
    const late = <Given, Answer>(give: (given: Given) => Answer) => async (given: Given) => {
      await scheduler.schedule(Promise.resolve())
      return structuredClone(give(given))
    }
    const {engine, emit} = engineOf({
      notifications: {inbox: late(() => ({items: all.slice(0, noted).filter(({kind}) => kind !== 'quiet reaction').map(({id, at}) => ({room_id: '!r:x', event_id: id, ts: at, thread_root: null})), has_more: false}))},
      timeline: {
        events: late(({event_type: type}: {event_type: string}) => all.filter(({kind}) => (type === 'm.reaction' ? kind.includes('reaction') : type === 'm.call.invite' && kind === 'call')).map(raw)),
        unreadDiagnostics: late(() => ({main: {...counts(), receipt_event_id: read ? all[read - 1].id : null}, threads: []})),
        eventSource: late(({event_id: id}: {event_id: string}) => ({source: JSON.stringify(raw(all.find(one => one.id === id)!))})),
      },
    })
    const reactions = createUnreadReactions({engine, userId: '@me:x', onDispose: () => {}} as unknown as ChatCore, createNotified({engine, onDispose: () => {}}), () => {})
    let view = {} as RoomListItemView
    let summary = {} as RoomSummary
    const toRead = () => unread().filter(({kind}) => kind !== 'reaction').length
    /** At the time of the list, or less if some was read since. */
    let listed = 0
    let listedReactions: typeof all = []
    const areClocksRight = () => all.every(({at}, i) => at === 10 * i)
    const list = () => {
      listed = toRead()
      listedReactions = unread().filter(({kind}) => kind === 'reaction')
      view = {room_id: '!r:x', counts: counts(), notification: {room: null, default: notify}} as unknown as RoomListItemView
      summary = {id: '!r:x', unread: unread().length, unreadInRoom: unread().length, unreadReactions: []} as unknown as RoomSummary
    }
    const check = () => {
      const shown = reactions.addTo(view, summary)
      expect(shown.unread).toBeGreaterThanOrEqual(0)
      if (!reactions.isSettled('!r:x')) return
      // Until a message is noted, a reaction from a clock that's ahead can pass for it.
      if (areClocksRight() || noted === all.length) expect(shown.unread).toBeGreaterThanOrEqual(Math.min(listed, toRead()))
      const isMissing = !shown.unreadReactions.length && listedReactions.some(one => unread().includes(one))
      if (areClocksRight()) expect(isMissing, 'or its notification is taken down').toBe(false)
    }
    const note = () => {
      noted = all.length
      emit({type: 'inbox_changed'})
    }
    list()
    for (const one of steps) {
      if (one.kind === 'answered') {
        if (scheduler.count()) await scheduler.waitNext(1)
      } else {
        if (one.kind === 'read') read = all.length
        else if (one.kind === 'noted') note()
        else if (one.kind === 'taken back') all.filter(({kind}) => kind === 'reaction').forEach(event => { event.isGone = true })
        else if (one.kind === 'deleted') all.filter(({kind}) => kind === 'message' || kind === 'call').forEach(event => { event.isGone = true })
        else all.push({id: `$${all.length}`, kind: one.kind, at: 10 * all.length + ('skew' in one && one.kind.includes('reaction') ? one.skew : 0), isGone: false})
        listed = Math.min(listed, toRead())
        if (one.isListed) list()
      }
      check()
    }
    check()
    await scheduler.waitIdle()
    check()
    note()
    await scheduler.waitIdle()
    check()
    // With a clock that's ahead it can go on being unsure, until all is read.
    if (areClocksRight()) expect(reactions.isSettled('!r:x')).toBe(true)
  }))
