import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {CoreEvent, RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import {remembered, type ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createReached} from './reached'
import {toRoom} from './rooms'

// Two people write to each other, in the room and in a thread, and change their names. She reads on and reacts, and all the while the chat is opened and
// closed here, achat starts anew, and the engine fails or takes long, and answers with what was then. No mark ever says that she has read what she hasn't, none is taken back,
// and the list and the open chat never differ. In the end achat knows all that the engine still does, and what it has heard since it started.
//
// As in the engine, the sign of how far she's read is at one event only: the last one she has sent or read, or the last one there when she
// reacted or took that back. But the server tells of what she's read, up to `heard` since achat started, and of reactions.

const [ROOM, ME, BEA] = ['!r:x', '@me:x', '@b:x']
type Step = {act: 'write'; mine: boolean; what: 'words' | 'reply' | 'name'} | {act: 'read' | 'react' | 'takeBack'; upTo: number} | {act: 'open' | 'close' | 'restart' | 'connect'} | {act: 'answer'; ok: boolean}
const step: fc.Arbitrary<Step> = fc.oneof(
  {weight: 5, arbitrary: fc.record({act: fc.constant('write' as const), mine: fc.boolean(), what: fc.constantFrom('words' as const, 'words' as const, 'words' as const, 'reply' as const, 'name' as const)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('read' as const), upTo: fc.oneof(fc.constant(0), fc.nat(9))})},
  {weight: 4, arbitrary: fc.record({act: fc.constantFrom('react' as const, 'react' as const, 'takeBack' as const), upTo: fc.nat(9)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('answer' as const), ok: fc.boolean()})},
  {weight: 3, arbitrary: fc.constantFrom<Step>({act: 'open'}, {act: 'close'}, {act: 'restart'}, {act: 'connect'})},
)
const settle = () => new Promise(resolve => setTimeout(resolve))

fuzz('a mark says that something was read only if it was, in the list as in the chat', 300, fc.asyncProperty(fc.array(step, {maxLength: 40}), async steps => {
  localStorage.clear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const events: {id: string; mine: boolean; what: string; hearted?: boolean}[] = []
  /** Where the sign is, and up to where she has truly read the room. */
  let [sign, signedAt, truth, heard, isOpen, time] = [-1, 0, -1, -1, false, 1]
  const items = (): TimelineItemView[] => events.map(({id, mine, what, hearted}, i) => item(id, {
    is_own: mine, sender: mine ? ME : BEA, timestamp: i + 1, read_by: i === sign ? [BEA] : [], read_timestamps: i === sign ? {[BEA]: signedAt} : {}, reactions: hearted ? [{key: '❤️', senders: [BEA]}] : [],
    ...(what === 'reply' && {thread_root: '$elsewhere'}), ...(what === 'name' && {row: 'event', content: {kind: 'profile_change'}}),
  }))
  /** The list also shows what's in a thread. */
  const lastWords = () => events.findLastIndex(({what}) => what !== 'name')
  const view = () => {
    const last = events[lastWords()]
    return {
      room_id: ROOM, display_name: 'Bea', state: 'joined', is_direct: true, direct_targets: [BEA], tags: [], counts: {}, notification: {},
      latest_event: last ? {own: last.mine, kind: 'text', body: last.id, timestamp: 1, event_id: `$${last.id}`} : null,
    } as unknown as RoomListItemView
  }
  const waiting: ((ok: boolean) => void)[] = []
  const start = () => {
    const endings: (() => void)[] = []
    const {engine, emit, tellOfReceipts} = fakeEngine({timeline: {
      subscribe: () => {
        const now = items() // changes since then come as events, which aren't waited for
        return new Promise((resolve, reject) => waiting.push(ok => (ok ? resolve({subscription: 1, items: now, read_marker: null}) : reject(new Error('It broke.')))))
      },
      unsubscribe: async () => null,
    }})
    let now = view()
    const reached = createReached({engine, userId: ME, rooms: () => [now], onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore, {
      itemsIn: () => (isOpen ? items() : []), changed: () => {}, lastOf: ({latest_event: latest}) => (latest?.event_id ? {eventId: latest.event_id, own: latest.own} : null),
    })
    const summary = remembered(toRoom)
    return {
      reached, hear: (type: string) => emit({type: 'widget_room_event', event: {room_id: ROOM, type, sender: BEA, origin_server_ts: signedAt}} as unknown as CoreEvent),
      connect: () => emit({type: 'sync_status', state: 'live'}), tell: (upTo: number) => tellOfReceipts([{roomId: ROOM, personId: BEA, eventId: `$${events[upTo].id}`, at: time++, threadId: null}]), end: () => endings.forEach(act => act()),
      list: () => {
        now = view()
        return reached.addTo(now, summary(now)).previewRead
      },
    }
  }
  let app = start()
  let before = new Set<string>()
  let listedRead: number | null = null
  /** On her own new name, or on her words in a thread, the engine's sign says nothing. */
  const saysSo = (at: number) => at >= 0 && (events[at].mine || events[at].what === 'words')
  const check = () => {
    if (isOpen) app.reached.learn(ROOM, null, items())
    const [listed, last] = [app.list(), lastWords()]
    expect(listed === null).toBe(!events[last]?.mine)
    if (listed) expect(events[last].what === 'words' && last <= truth).toBe(true)
    if (last === listedRead) expect(listed).toBe(true)
    if (listed) listedRead = last
    if (!isOpen) return
    const read = new Set(items().filter((each, i) => events[i].what === 'words' && app.reached.of(ROOM, null, each)).map(({id}) => id))
    events.forEach(({id}, i) => { if (read.has(id)) expect(i).toBeLessThanOrEqual(truth) })
    before.forEach(id => expect(read.has(id)).toBe(true))
    before = read
    if (listed !== null && events[last].what === 'words') expect(read.has(items()[last].id)).toBe(listed)
  }
  const take = (now: Step) => {
    switch (now.act) {
      case 'write':
        events.push({id: String(events.length), mine: now.mine, what: now.what})
        if (now.mine) return
        sign = events.length - 1
        if (now.what === 'words') truth = sign
        return
      case 'read': {
        const upTo = events.length - 1 - now.upTo
        if (upTo <= truth || events[upTo].what === 'reply') return
        sign = Math.max(sign, heard = truth = upTo)
        return app.tell(upTo)
      }
      case 'react': case 'takeBack': {
        const [to, isThere] = [events[events.length - 1 - now.upTo], now.act === 'react']
        if (!to || to.what === 'name' || !!to.hearted === isThere) return
        to.hearted = isThere
        sign = events.length - 1
        signedAt = time++
        truth = Math.max(truth, saysSo(sign) ? sign : isThere && to.what === 'words' ? events.indexOf(to) : -1)
        return app.hear(isThere ? 'm.reaction' : 'm.room.redaction')
      }
      case 'open': isOpen = true; return
      case 'close': isOpen = false; return
      case 'answer': return waiting.shift()?.(now.ok)
      case 'connect': return app.connect()
      case 'restart':
        app.end()
        app = start()
        heard = -1
    }
  }
  for (const now of steps) {
    take(now)
    await settle()
    check()
  }
  isOpen = false
  for (let i = 0; i < 4; i++) {
    app.connect()
    check()
    waiting.splice(0).forEach(answer => answer(true))
    await settle()
  }
  check()
  const last = lastWords()
  if (events[last]?.mine && events[last].what === 'words' && (events[last].hearted || heard >= last || (saysSo(sign) && sign >= last))) expect(app.list()).toBe(true)
  app.end()
}))
