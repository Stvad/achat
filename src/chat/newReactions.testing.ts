import {vi} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import type {Quote, RoomSummary} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createNewReactions} from './newReactions'

export const [ME, ANN, ROOM] = ['@me:x', '@ann:x', '!r:x']
interface Sent {
  event_id: string
  type: string
  sender: string
  origin_server_ts: number
  content: Record<string, unknown>
  unsigned?: object
}

/** A room on a server, and an achat that can be closed and opened again. */
export const createWorld = () => {
  let count = 0
  const world = {
    now: 1000,
    /** What the server has, in order. */
    sent: [] as Sent[],
    /** Those that this device doesn't have. */
    far: new Set<string>(),
    receipt: null as string | null,
    /** Asked before each answer of the engine. */
    answer: async () => {},
    quote: {state: 'known', text: 'See you at 8', trustIssue: null} as Pick<Quote, 'state' | 'text' | 'trustIssue'>,
    load: vi.fn(async () => {}),
    eventSource: vi.fn(async ({event_id: id}: {event_id: string}) => {
      await world.answer()
      return {source: JSON.stringify(world.sent.find(({event_id}) => event_id === id))}
    }),
  }
  const send = (over: Partial<Sent>) => {
    const event = {event_id: `$${count++}`, type: 'm.room.message', sender: ANN, origin_server_ts: ++world.now, content: {}, ...over}
    world.sent.push(event)
    return event
  }
  const say = (sender: string, content: Sent['content'] = {}) => send({sender, content}).event_id
  const relation = (about: string, key: string) => ({'m.relates_to': {rel_type: 'm.annotation', event_id: about, key}})
  const react = (about: string, key: string, {content, ...over}: Partial<Sent> = {}) => send({type: 'm.reaction', ...over, content: {...relation(about, key), ...content}})

  const open = () => {
    const changed = vi.fn()
    const endings: (() => void)[] = []
    const {engine, emit} = fakeEngine({
      members: {list: async () => [{user_id: ANN, display_name: 'Anna'}]},
      timeline: {
        events: async ({event_type: type, limit}: {event_type: string; limit: number}) => {
          await world.answer()
          return structuredClone(world.sent.filter(one => one.type === type && !world.far.has(one.event_id)).toReversed().slice(0, limit))
        },
        eventSource: world.eventSource,
        unreadDiagnostics: async () => {
          const {receipt} = world // as it is when it's asked
          await world.answer()
          return {main: {receipt_event_id: receipt}, threads: []}
        },
      },
    })
    const core = {engine, userId: ME, onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore
    const {api, addTo, follow, forget} = createNewReactions(core, {quote: () => world.quote, load: world.load, changed})
    let view = {room_id: ROOM} as RoomListItemView
    let summary = {id: ROOM, newReaction: null} as RoomSummary
    return {
      ...api, changed, forget, emit,
      hear: (event: object) => emit({type: 'widget_room_event', event: {...event, room_id: ROOM}}),
      /** The engine lists the room anew, as after every change in it. */
      list: () => {
        view = {...view}
        summary = {...summary}
      },
      follow: (loads: number) => follow(ROOM, {loads}),
      /** In the list. */
      shown: () => addTo(view, summary),
      /** In the conversation. */
      keys: () => api.unseen(ROOM).map(({key}) => key),
      close: () => endings.forEach(end => end()),
    }
  }
  const redact = (event: Sent) => {
    event.content = {}
    event.unsigned = {redacted_because: {}}
    return {event_id: `$${count++}`, type: 'm.room.redaction', redacts: event.event_id, content: {}}
  }
  return {world, say, react, open, redact}
}
