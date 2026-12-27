import fc from 'fast-check'
import {expect} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import {fuzz} from '../fuzz.testing'
import type {RoomSummary} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createUnreadReactions} from './unreadReactions'

/** What others did, in the order in which the server has it. `skew` is how far that person's clock is off. */
const event = fc.record({
  kind: fc.constantFrom('message', 'message', 'quiet message', 'call', 'reaction', 'reaction', 'quiet reaction'),
  skew: fc.constantFrom(0, 0, 0, 5, 50), about: fc.constantFrom('$a', '$b'), isGone: fc.boolean(),
})

fuzz('no message or call is ever hidden, and the number is right where all clocks are', 500, fc.asyncProperty(
  fc.array(event, {maxLength: 12}), fc.nat(12), fc.boolean(), async (given, read, isCallSure) => {
    const all = given.map((one, i) => ({...one, id: `$${i}`, at: 10 * (i + 1) + (isCallSure || one.kind.includes('reaction') ? one.skew : 0)}))
      .map(one => (one.kind.includes('reaction') ? one : {...one, isGone: false}))
    const raw = (one: typeof all[number]) => ({event_id: one.id, sender: '@ann:x', origin_server_ts: one.at, unsigned: one.isGone ? {redacted_because: {}} : {},
      content: one.kind.includes('reaction') ? {'m.relates_to': {event_id: one.about}, 'dev.achat.reacts_to': '@me:x'} : {}})
    const notifying = all.filter(({kind, isGone}) => !kind.startsWith('quiet') && !isGone)
    const after = all.slice(read)
    const isUnread = (one: typeof all[number]) => after.includes(one)
    const counts = {unread: after.filter(({kind}) => kind.includes('message')).length, notifying: notifying.filter(isUnread).length, highlight: 0, marked: false}
    const {engine} = fakeEngine({
      notifications: {inbox: async () => ({items: notifying.map(({id}) => ({event_id: id})), has_more: false})},
      timeline: {
        events: async ({event_type: type}: {event_type: string}) => all.filter(({kind}) => (type === 'm.reaction' ? kind.includes('reaction') : type === 'm.call.invite' && kind === 'call')).map(raw),
        unreadDiagnostics: async () => ({main: {...counts, receipt_event_id: read && all.length ? all[Math.min(read, all.length) - 1].id : null}, threads: []}),
        eventSource: async ({event_id: id}: {event_id: string}) => ({source: JSON.stringify(raw(all.find(one => one.id === id)!))}),
      },
    })
    const reactions = createUnreadReactions({engine, userId: '@me:x', onDispose: () => {}} as unknown as ChatCore, () => {})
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
