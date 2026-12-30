import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {CoreEvent, RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import {remembered, type ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createReached} from './reached'
import {seenBy} from './reading'
import {toRoom} from './rooms'

<<<<<<< HEAD
// Two people write to each other, in the room and in a thread, change what they wrote, and their names. She reads on, reacts, and takes that back,
// and all the while the chat is opened and closed here, achat starts anew, and the engine fails or takes long, and answers with what was then. No mark
// ever says that she has read what she hasn't, none is taken back, and the list and the open chat never differ. In the end achat knows all that she said.
//
// As in the engine, the sign of how far she's read is at one event only: the last one of what she has sent or read. If it's hers, it's a guess, and
// hides what she has read before that. An open list leaves the time as it was when the sign moves to something that isn't shown after the same message.

const [ROOM, ME, BEA] = ['!r:x', '@me:x', '@b:x']
const TYPES = {heart: 'm.reaction', undo: 'm.room.redaction', edit: 'm.room.message'}
type Hidden = keyof typeof TYPES
interface Sent {
  id: string
  mine: boolean
  what: 'words' | 'reply' | 'name' | Hidden
  at: number
  /** With a reaction of hers that's still there. */
  hearted: boolean
}
type Step = {act: 'write'; mine: boolean; what: 'words' | 'reply' | 'name' | 'edit'} | {act: 'read' | 'react' | 'takeBack'; upTo: number} | {act: 'open' | 'close' | 'restart' | 'connect'} | {act: 'answer'; ok: boolean}
=======
// Two people write to each other, in the room and in a thread, and change their names. She reads on and reacts, and all the while the chat is opened and
// closed here, achat starts anew, and the engine fails or takes long, and answers with what was then. No mark ever says that she has read what she hasn't, none is taken back,
// and the list and the open chat never differ. In the end achat knows all that the engine still does, and what it has heard since it started.
//
// As in the engine, the sign of how far she's read is at one event only: the last one she has sent or read, or the last one there when she
// reacted or took that back. But the server tells of what she's read, up to `heard` since achat started, and of reactions.

const [ROOM, ME, BEA] = ['!r:x', '@me:x', '@b:x']
type Step = {act: 'write'; mine: boolean; what: 'words' | 'reply' | 'name'} | {act: 'read' | 'react' | 'takeBack'; upTo: number} | {act: 'open' | 'close' | 'restart' | 'connect'} | {act: 'answer'; ok: boolean}
>>>>>>> claude/marks-in-picker
const step: fc.Arbitrary<Step> = fc.oneof(
  {weight: 5, arbitrary: fc.record({act: fc.constant('write' as const), mine: fc.boolean(), what: fc.constantFrom('words' as const, 'words' as const, 'words' as const, 'reply' as const, 'name' as const, 'edit' as const)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('read' as const), upTo: fc.oneof(fc.constant(0), fc.nat(9))})},
  {weight: 4, arbitrary: fc.record({act: fc.constantFrom('react' as const, 'react' as const, 'takeBack' as const), upTo: fc.nat(9)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('answer' as const), ok: fc.boolean()})},
  {weight: 3, arbitrary: fc.constantFrom<Step>({act: 'open'}, {act: 'close'}, {act: 'restart'}, {act: 'connect'})},
)
const settle = () => new Promise(resolve => setTimeout(resolve))
const isHidden = ({what}: Sent) => what in TYPES

fuzz('a mark says that something was read only if it was, in the list as in the chat', 300, fc.asyncProperty(fc.array(step, {maxLength: 40}), async steps => {
  localStorage.clear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
<<<<<<< HEAD
  const events: Sent[] = []
  /** What she said that she has read, and all that she has, with what she reacted to and what's before her words. */
  let [sign, said, truth, isOpen, time] = [{on: -1, at: 0}, {on: -1, at: 0}, -1, false, 1]
  /** It's shown at the last one before it that is. */
  const shownAt = () => events.findLastIndex((event, i) => i <= sign.on && !isHidden(event))
  /** For as long as the chat is open. */
  let shown = {on: -1, at: 0}
  const items = (): TimelineItemView[] => events.filter(event => !isHidden(event)).map(({id, mine, what, at, hearted}) => {
    if (!isOpen || shown.on !== shownAt()) shown = {on: shownAt(), at: sign.at}
    const isSigned = events[shown.on]?.id === id
    return item(id, {
      is_own: mine, sender: mine ? ME : BEA, timestamp: at, read_by: isSigned ? [BEA] : [], read_timestamps: isSigned ? {[BEA]: shown.at} : {}, reactions: hearted ? [{key: '❤️', senders: [BEA]}] : [],
      ...(what === 'reply' && {thread_root: '$elsewhere'}), ...(what === 'name' && {row: 'event', content: {kind: 'profile_change'}}),
    })
  })
  const rawOf = ({id, mine, what, at}: Sent) => ({
    room_id: ROOM, event_id: `$${id}`, type: TYPES[what as Hidden] ?? 'm.room.message', sender: mine ? ME : BEA, origin_server_ts: at,
    content: what === 'heart' ? {'m.relates_to': {rel_type: 'm.annotation', event_id: '$x', key: '❤️'}} : {},
  })
=======
  const events: {id: string; mine: boolean; what: string; hearted?: boolean}[] = []
  /** Where the sign is, and up to where she has truly read the room. */
  let [sign, signedAt, truth, heard, isOpen, time] = [-1, 0, -1, -1, false, 1]
  const items = (): TimelineItemView[] => events.map(({id, mine, what}, i) => item(id, {
    is_own: mine, sender: mine ? ME : BEA, timestamp: i + 1, read_by: i === sign ? [BEA] : [], read_timestamps: i === sign ? {[BEA]: signedAt} : {},
    ...(what === 'reply' && {thread_root: '$elsewhere'}), ...(what === 'name' && {row: 'event', content: {kind: 'profile_change'}}),
  }))
>>>>>>> claude/marks-in-picker
  /** The list also shows what's in a thread. */
  const lastWords = () => events.findLastIndex(({what}) => what === 'words' || what === 'reply')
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
      learnAgain: () => { if (isOpen) reached.learn(ROOM, null, items()) },
    })
    const summary = remembered(toRoom)
    return {
<<<<<<< HEAD
      reached, hear: (event: Sent) => emit({type: 'widget_room_event', event: rawOf(event)} as unknown as CoreEvent),
      connect: () => emit({type: 'sync_status', state: 'live'}), tell: (upTo: number, at: number) => tellOfReceipts([{roomId: ROOM, personId: BEA, eventId: `$${events[upTo].id}`, at, threadId: null}]), end: () => endings.forEach(act => act()),
=======
      reached, hear: (type: string) => emit({type: 'widget_room_event', event: {room_id: ROOM, type, sender: BEA, origin_server_ts: signedAt}} as unknown as CoreEvent),
      connect: () => emit({type: 'sync_status', state: 'live'}), tell: (upTo: number) => tellOfReceipts([{roomId: ROOM, personId: BEA, eventId: `$${events[upTo].id}`, at: time++, threadId: null}]), end: () => endings.forEach(act => act()),
>>>>>>> claude/marks-in-picker
      list: () => {
        now = view()
        return reached.addTo(now, summary(now)).previewRead
      },
    }
  }
  let app = start()
  let before = new Set<string>()
<<<<<<< HEAD
  let furthest = -1
  let listedRead: number | null = null
=======
  let listedRead: number | null = null
  /** On her own new name, or on her words in a thread, the engine's sign says nothing. */
  const saysSo = (at: number) => at >= 0 && (events[at].mine || events[at].what === 'words')
>>>>>>> claude/marks-in-picker
  const check = () => {
    if (isOpen) app.reached.learn(ROOM, null, items())
    const [listed, last] = [app.list(), lastWords()]
    expect(listed === null).toBe(!events[last]?.mine)
    if (listed) expect(events[last].what === 'words' && last <= truth).toBe(true)
    if (last === listedRead) expect(listed).toBe(true)
    if (listed) listedRead = last
    if (!isOpen) return
    // As in a group, where nothing else keeps how far she's read. Reactions can be taken back.
    const all = items().map(one => ({...one, reactions: []}))
    const face = Math.max(all.findLastIndex(({is_own: isMine, row, thread_root: thread}) => !isMine && row === 'message' && !thread), all.findIndex(({event_id: id}) => seenBy(all, ME, null, app.reached.receipts(ROOM, null)).has(id!)))
    expect(face).toBeGreaterThanOrEqual(furthest)
    furthest = face
    const read = new Set(events.filter(({id, what}) => what === 'words' && app.reached.of(ROOM, null, items().find(one => one.id === id)!)).map(({id}) => id))
    events.forEach(({id}, i) => { if (read.has(id)) expect(i).toBeLessThanOrEqual(truth) })
    before.forEach(id => expect(read.has(id)).toBe(true))
    before = read
    if (listed !== null && events[last].what === 'words') expect(read.has(events[last].id)).toBe(listed)
  }
  const send = (mine: boolean, what: Sent['what']) => {
    const event = {id: String(events.length), mine, what, at: time++, hearted: false}
    events.push(event)
    if (!mine) sign = {on: events.length - 1, at: event.at}
    if (what !== 'name') app.hear(event)
  }
  const take = (now: Step) => {
    switch (now.act) {
      case 'write':
        send(now.mine, now.what)
        if (!now.mine && now.what === 'words') truth = events.length - 1
        return
      case 'read': {
        const upTo = events.length - 1 - now.upTo
<<<<<<< HEAD
        if (upTo <= said.on || events[upTo].what === 'reply') return
        said = {on: upTo, at: time++}
        truth = Math.max(truth, upTo)
        if (upTo > sign.on) sign = said
        return app.tell(upTo, said.at)
      }
      case 'react': case 'takeBack': {
        const [on, isThere] = [events.length - 1 - now.upTo, now.act === 'react']
        const to = events[on]
        if (!to || (to.what !== 'words' && to.what !== 'reply') || to.hearted === isThere) return
        to.hearted = isThere
        if (isThere && to.what === 'words') truth = Math.max(truth, on)
        return send(false, isThere ? 'heart' : 'undo')
=======
        if (upTo <= truth || events[upTo].what === 'reply') return
        sign = Math.max(sign, heard = truth = upTo)
        return app.tell(upTo)
>>>>>>> claude/marks-in-picker
      }
      case 'react': case 'takeBack': {
        const [to, isThere] = [events[events.length - 1 - now.upTo], now.act === 'react']
        if (!to || to.what === 'name' || !!to.hearted === isThere) return
        to.hearted = isThere
        sign = events.length - 1
        signedAt = time++
        truth = Math.max(truth, saysSo(sign) ? sign : -1)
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
    await settle()
  }
  check()
  const last = lastWords()
<<<<<<< HEAD
  // Of what the list doesn't show, only the engine's sign says where it is.
  const isPlaced = said === sign || (said.on >= 0 && !isHidden(events[said.on]))
  if (events[last]?.mine && events[last].what === 'words' && (events[last].hearted || (isPlaced && said.on >= last))) expect(app.list()).toBe(true)
=======
  if (events[last]?.mine && events[last].what === 'words' && (heard >= last || (saysSo(sign) && sign >= last))) expect(app.list()).toBe(true)
>>>>>>> claude/marks-in-picker
  app.end()
}))
