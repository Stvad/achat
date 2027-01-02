import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {RoomListItemView, TimelineItemView, VectorDiff} from '@/engine/generated/protocol'
import {fuzz, share} from '@/fuzz.testing'
import {fakeEngine, item as message} from './engine.testing'
import {createEngineChat} from './engineChat'
import {isLocked, isMessage, messageId, repliesTo, toMessage} from './message'
import {isShown, toRoom} from './rooms'
import {placeOf} from './timeline'

// The engine sends its lists as a first state and then as changes, some before the first state has
// arrived. However it does that, what achat shows is what the engine has, and the last change is
// always announced. What a message gets from others (what it quotes, its thread, who has seen it)
// can come from another list, so that's compared with what a new chat object shows.

const ME = '@me:x'
const FROM_SERVER = ' from the server'
const PEOPLE = [ME, '@b:x', '@c:x']
/** What can be open: rooms, and threads about two messages of the first one. */
const PLACES = ['!a', '!a $r1', '!a $r2', '!b', '!c', '!d', '!e', '!f'] as const
type Place = typeof PLACES[number]
const split = (place: Place) => place.split(' ') as [string, string?]

/** What one message says about others, as numbers that mean something else in each place. */
const about = fc.record({hidden: fc.nat(3).map(n => n === 3), sender: fc.nat(2), quotes: fc.option(fc.nat(20)), thread: fc.constantFrom(0, 0, 1, 2), state: fc.constantFrom(null, null, null, 'sending', 'waiting', 'failed'), seenBy: fc.nat(3), inClear: fc.boolean()})
type About = typeof about extends fc.Arbitrary<infer T> ? T : never
const STATES = {sending: {status: 'sending', progress: null}, waiting: {status: 'failed', recoverable: true}, failed: {status: 'failed', recoverable: false}}
/** `startedBy` says who sent `$r1` and `$r2`. These are in several lists, and the same message has the same sender in all of them. */
const itemIn = (startedBy: readonly number[], threadId?: string) => (id: string, version: number, {hidden, sender: anyone, quotes, thread, state: given, seenBy, inClear}: About): TimelineItemView => {
  const sender = id.startsWith('r') ? startedBy[Number(id.slice(1)) - 1] : anyone
  const state = id.startsWith('r') ? null : given
  const mine = state !== null || sender === 0
  return message(id, {
    event_id: state === null ? `$${id}` : null, transaction_id: state === null ? null : `sending ${id}`, send_state: state && STATES[state], timestamp: version, is_own: mine, sender: mine ? ME : PEOPLE[sender], sender_name: mine ? 'Me' : 'Bea',
    thread_root: hidden ? null : threadId ?? (id.startsWith('r') || thread === 0 ? null : `$r${thread}`), in_reply_to: quotes === null ? null : {event_id: quotes < 3 ? `$r${quotes}` : `$n${quotes}`},
    read_by: PEOPLE.slice(1).filter((_, i) => seenBy & (i + 1)), shield: inClear ? {code: 'sent_in_clear', critical: true} : null,
    content: hidden ? {kind: 'redacted'} : {kind: 'message', msgtype: 'text', body: `${id} ${version}`},
  })
}
const room = (id: string, version: number, {hidden, inClear}: About): RoomListItemView => ({
  room_id: `!${id}`, display_name: `${id} ${version}`, display_avatar_url: null, state: hidden ? 'left' : 'joined', room_kind: 'room', is_direct: false, direct_targets: [], tags: [],
  encrypted: !inClear, counts: {unread: 0, notifying: 0, highlight: 0, marked: false}, notification: {room: null, default: 'all'}, latest_event: null, unread: 0,
} as unknown as RoomListItemView)

/** What happens to the engine's list. Places are shares of its length, so that each fits whatever came before. */
const change = fc.record({
  op: fc.constantFrom<VectorDiff<unknown>['op']>('append', 'append', 'append', 'clear', 'push_front', 'push_back', 'push_back', 'pop_front', 'pop_back', 'insert', 'set', 'set', 'remove', 'truncate', 'reset'),
  place: share,
  say: fc.array(about, {minLength: 2, maxLength: 4}),
})
type Change = typeof change extends fc.Arbitrary<infer T> ? T : never

/** The engine's own list: says how each change is sent. Written on its own, copying instead of changing in place. */
class Source<T> {
  constructor(private readonly make: (id: string, version: number, about: About) => T, private readonly idOf: (value: T) => string, private readonly next: () => number, public list: readonly T[]) {
    this.comeBack = list.map(idOf)
  }
  private readonly comeBack: readonly string[]

  /** New ones for a list, beginning with those that come back if they're gone. */
  private fresh = (list: readonly T[], say: readonly About[]) => {
    const gone = this.comeBack.filter(id => !list.some(one => this.idOf(one) === id))
    return say.map((one, i) => {
      const version = this.next()
      return this.make(gone[i] ?? `n${version}`, version, one)
    })
  }

  apply({op, place, say}: Change): VectorDiff<T>[] {
    const {list} = this
    const index = Math.floor(place * list.length)
    const values = (kept = list) => this.fresh(kept, say)
    const to = (next: readonly T[], diff: VectorDiff<T>) => {
      this.list = next
      return [diff]
    }
    if (op === 'clear') return to([], {op})
    if (op === 'append') { const more = values(); return to(list.concat(more), {op, values: more}) }
    if (op === 'reset') { const all = values([]); return to(all, {op, values: all}) }
    if (op === 'push_front') { const [value] = values(); return to([value, ...list], {op, value}) }
    if (op === 'push_back') { const [value] = values(); return to([...list, value], {op, value}) }
    if (op === 'insert') {
      const [[value], at] = [values(), Math.floor(place * (list.length + 1))]
      return to([...list.slice(0, at), value, ...list.slice(at)], {op, index: at, value})
    }
    if (!list.length) return []
    if (op === 'pop_front') return to(list.slice(1), {op})
    if (op === 'pop_back') return to(list.slice(0, -1), {op})
    if (op === 'remove') return to(list.filter((_, i) => i !== index), {op, index})
    if (op === 'truncate') return to(list.slice(0, index), {op, length: index})
    // The same one again, changed.
    const value = this.make(this.idOf(list[index]), this.next(), say[0])
    return to(list.map((old, i) => (i === index ? value : old)), {op: 'set', index, value})
  }
}

const step = fc.oneof(
  {weight: 8, arbitrary: fc.record({to: fc.constantFrom('rooms' as const, 'shown' as const, 'shown' as const, ...PLACES), changes: fc.array(change, {minLength: 1, maxLength: 4})})},
  {weight: 3, arbitrary: fc.record({to: fc.constantFrom('rooms' as const, ...PLACES), answers: fc.constant(true)})},
  {weight: 3, arbitrary: fc.record({look: fc.constantFrom('!a' as const, '!a $r1' as const, '!a $r1' as const, ...PLACES)})},
  {weight: 1, arbitrary: fc.record({quotes: fc.constant(true)})},
  // More rooms than are kept open.
  {weight: 2, arbitrary: fc.record({tour: fc.constantFrom<Place>('!a', '!a $r1', '!e')})},
  {weight: 1, arbitrary: fc.record({encrypted: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({wait: fc.nat(400)})},
)

fuzz('shows exactly the rooms and messages the engine has, whatever order it hears about them in', 100, fc.asyncProperty(
  fc.array(about, {minLength: 6, maxLength: 6}), fc.array(step, {maxLength: 40}), async (first, steps) => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      localStorage.clear()
      localStorage.setItem('achat.threads', JSON.stringify({deviceId: 'D', at: 0}))
      let count = 2
      const next = () => ++count
      interface Feed<T> {source: Source<T>; subscription: number; answer: (() => void) | null}
      const rooms: Feed<RoomListItemView> = {source: new Source(room, ({room_id}) => room_id.slice(1), next, ['a', 'b'].map((id, i) => room(id, i, first[i]))), subscription: 0, answer: null}
      const feeds = new Map(PLACES.map((place): [Place, Feed<TimelineItemView>] => {
        const [roomId, threadId] = split(place)
        const make = itemIn([first[2].sender, first[3].sender], threadId)
        const list = roomId !== '!a' ? [] : (threadId ? [threadId] : ['$r1', '$r2']).map((id, i) => make(id.slice(1), i, first[2 + i]))
        return [place, {source: new Source(make, ({id}) => id, next, list), subscription: -1, answer: null}]
      }))
      let subscriptions = 0
      let isPrompt = false
      /** What the engine sends changes for. */
      const kept = new Set<number>()
      const cancelSend = vi.fn(async () => true)
      const {engine, emit} = fakeEngine({
        account: {setReadReceipts: async () => null}, members: {list: async () => []}, messages: {cancelSend},
        timeline: {
          subscribeRoomList: () => new Promise(resolve => {
            rooms.subscription = ++subscriptions
            rooms.answer = () => resolve({subscription: rooms.subscription})
            if (isPrompt) rooms.answer()
          }),
          subscribe: ({room_id, focus}: {room_id: string; focus?: {root_event_id: string}}) => new Promise(resolve => {
            const feed = feeds.get(placeOf(room_id, focus?.root_event_id ?? null) as Place)!
            const [subscription, items] = [++subscriptions, feed.source.list]
            Object.assign(feed, {subscription, answer: () => {
              feed.answer = null
              kept.add(subscription)
              resolve({subscription, items})
            }})
            if (isPrompt) feed.answer!()
          }),
          unsubscribe: async ({subscription}: {subscription: number}) => void kept.delete(subscription), listThreads: async () => ({roots: [], next_batch: null}),
          unreadDiagnostics: async () => ({main: {receipt_event_id: null}, threads: []}),
          eventSource: async ({event_id}: {event_id: string}) => ({source: JSON.stringify({sender: '@b:x', content: {body: `${event_id}${FROM_SERVER}`}}), encrypted: true, encryption: null}),
        },
      })
      type Chat = ReturnType<typeof createEngineChat>
      const messagesIn = (from: Chat, place: Place) => {
        const [roomId, threadId] = split(place)
        return (threadId ? from.threads.in(roomId, threadId) : from).messages(roomId)
      }
      const open = () => {
        const chat = createEngineChat(engine, {userId: ME, deviceId: 'D'})
        emit({type: 'room_list_diff', subscription: rooms.subscription, diffs: [{op: 'reset', values: rooms.source.list}]})
        return chat
      }

      const chat = open()
      let shown: Place = '!a'
      /** A thread is open over its room or beside it. */
      const look = () => ({rooms: chat.rooms(), room: messagesIn(chat, split(shown)[0] as Place), messages: messagesIn(chat, shown)})
      const loadQuotes = (from: Chat, place: Place) => messagesIn(from, place).forEach(one => void from.replies.load(one))
      let heard = look()
      chat.subscribe(() => { heard = look() })

      for (const each of steps) {
        if ('wait' in each) await vi.advanceTimersByTimeAsync(each.wait)
        else if ('look' in each) {
          shown = each.look
          heard = look()
        } else if ('encrypted' in each) {
          const {source, subscription} = rooms
          const index = source.list.findIndex(({room_id}) => room_id === '!a')
          if (index < 0) continue
          const value = {...source.list[index], encrypted: each.encrypted}
          source.list = source.list.with(index, value)
          emit({type: 'room_list_diff', subscription, diffs: [{op: 'set', index, value}]})
        } else if ('tour' in each) {
          for (const place of ['!b', '!c', '!d', '!e', '!f', each.tour] as const) {
            shown = place
            heard = look()
          }
        } else if ('quotes' in each) loadQuotes(chat, shown)
        else if ('answers' in each) (each.to === 'rooms' ? rooms : feeds.get(each.to)!).answer?.()
        else if (each.to === 'rooms') emit({type: 'room_list_diff', subscription: rooms.subscription, diffs: each.changes.flatMap(one => rooms.source.apply(one))})
        else {
          const {source, subscription} = feeds.get(each.to === 'shown' ? shown : each.to)!
          emit({type: 'timeline_diff', subscription, diffs: each.changes.flatMap(one => source.apply(one))})
        }
      }
      isPrompt = true
      rooms.answer!()
      feeds.forEach(({answer}) => answer?.())
      await vi.advanceTimersByTimeAsync(1000)
      expect(heard, 'the last change is announced').toEqual(look())
      expect(chat.rooms()).toMatchObject(rooms.source.list.filter(isShown).map(one => ({...toRoom(one), quietNews: expect.any(Boolean), newOnlyInThreads: expect.any(Number)})))
      expect(kept.size, 'places left long ago cost nothing: five, and one thread').toBeLessThanOrEqual(6)

      const fresh = open()
      for (const place of PLACES) {
        const [roomId, threadId = null] = split(place)
        const all = async (from: Chat) => {
          for (const one of [roomId as Place, place]) messagesIn(from, one)
          await vi.advanceTimersByTimeAsync(300)
          // The rest hasn't been looked up yet, or was at another time.
          const ofLoaded = messagesIn(from, place).map(({id, replyTo}) => ({id, replyTo: replyTo?.state === 'known' && !replyTo.text.endsWith(FROM_SERVER) ? replyTo : null}))
          loadQuotes(from, place)
          await vi.advanceTimersByTimeAsync(300)
          for (const {eventId, thread} of messagesIn(from, place)) if (thread) expect(thread.unread, `new in ${eventId}`).toBe(from.threads.unread(roomId, eventId!))
          // How many are new depends on what was loaded before, too.
          return {ofLoaded, messages: messagesIn(from, place).map(one => {
            // Only one that was open meanwhile can know what a sent message was called before, and never by another's name.
            if (one.status === 'sent' && one.transactionId !== null) expect(one.transactionId).toBe(`sending ${one.eventId!.slice(1)}`)
            return {...one, transactionId: one.status === 'sent' ? null : one.transactionId, thread: one.thread && {...one.thread, unread: 0}}
          })}
        }
        const seen = await all(chat)
        expect(seen, place).toEqual(await all(fresh))
        const {messages} = seen
        // Beside that a plain reading of the engine's list, for what both could have wrong.
        const inRoom = feeds.get(roomId as Place)!.source.list
        const inPlace = feeds.get(place)!.source.list
        /** A deleted message is only shown where a thread begins. The engine often tells only the room that it's gone. */
        const isStart = ({event_id}: TimelineItemView) => event_id !== null && (threadId === null ? inRoom.some(one => repliesTo(one) === event_id && isMessage(one)) : event_id === threadId)
        // A thread begins with what it's about, also while only the room has that. It stays the same row. But not if the room
        // knows of a reply, or of something that can't be decrypted, that the thread lacks. The newest may be missing, if the thread
        // has others already, or if it's one's own and shows there as being sent.
        const known = inRoom.slice(inRoom.findIndex(isStart) + 1).filter(one => one.event_id !== null && (repliesTo(one) === threadId || isLocked(one)))
        const has = ({event_id}: TimelineItemView) => inPlace.some(one => one.event_id === event_id)
        const lacksNewest = known.length > 0 && !has(known.at(-1)!)
        const mayLack = inPlace.some(({event_id}) => event_id !== null) || (inPlace.length > 0 && known.at(-1)?.is_own)
        const hasGap = known.slice(0, -1).some(one => !has(one)) || (lacksNewest && !mayLack)
        const items = threadId === null ? inPlace.filter(one => repliesTo(one) === null)
          : [...(inPlace.some(isStart) || hasGap ? [] : inRoom.filter(isStart)), ...inPlace].map(one => (isStart(one) ? {...one, id: 'start'} : one))
        const isDeleted = (item: TimelineItemView) => [item, ...(isStart(item) ? inRoom : [])].some(one => one.event_id === item.event_id && one.content.kind === 'redacted')
        /** The two others have the same name, which matters only once both wrote. */
        const isMixedUp = new Set([...inRoom, ...items].flatMap(({sender}) => (sender === ME ? [] : sender))).size > 1
        const named = (one: TimelineItemView) => ({...one, sender_name_ambiguous: isMixedUp && one.sender !== ME})
        expect(messages).toMatchObject(items.flatMap(one => (!isDeleted(one) ? toMessage(named(one), roomId, ME, threadId) ?? [] : isStart(one) ? {eventId: one.event_id, kind: 'deleted'} : [])))
        for (const one of messages.filter(({status}) => status !== 'sent')) {
          await chat.outbox.drop(one)
          expect(cancelSend).toHaveBeenLastCalledWith({room_id: roomId, transaction_id: items.find(item => messageId(item, threadId) === one.id)!.transaction_id})
        }
      }
      fresh.dispose()
      chat.dispose()
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  }))
