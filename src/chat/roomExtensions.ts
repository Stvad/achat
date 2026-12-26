import type {CoreEvent, RoomListItemView, TimelineItemView, VectorDiff} from '@/engine/generated/protocol'
import type {ChatApi, RoomExtension} from './api'
import type {ChatCore} from './core'
import {createPeople} from './people'
import {trustIssueOfSource} from './trust'

/** One state event for each extension, with its id as the key. State is never encrypted, so it only names a message. */
const POINTER = 'dev.achat.room.extension'
/** In the message that has the code. Other apps show the message's text, which says what it is. */
const FIELD = 'dev.achat.extension'
/** An event may have 64 KB, and encrypting makes it a third longer. 48 KB went through, 60 didn't. */
const MOST_BYTES = 45_000

const NONE: readonly RoomExtension[] = []
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

interface Pointer {
  /** The state event itself. The room can go back to an earlier version, and then only this is different. */
  stateId: unknown
  /** Null when it was removed: Matrix can't delete state, so that one names no message. */
  extension: RoomExtension | null
}

const toPointers = (state: readonly unknown[]): Map<string, Pointer> => new Map(state.flatMap(raw => {
  const {type, event_id: stateId, state_key: id, sender, content} = (raw ?? {}) as Record<string, unknown>
  if (type !== POINTER || !isText(id)) return []
  const eventId = (content as {event?: unknown} | null | undefined)?.event
  return [[id, {stateId, extension: isText(sender) && isText(eventId) ? {id, eventId, addedBy: sender} : null}] as const]
}))

interface Carried {
  pointers: ReadonlyMap<string, Pointer>
  /** The same as `pointers`, for showing. */
  list: readonly RoomExtension[]
  /** What the engine answered last. After a gap in syncing it goes on giving what it had, so only something else is news. */
  answers: ReadonlyMap<string, string>
  /** Whether a change may have been missed. */
  stale: boolean
  /** Asking the server failed, so that waits until something is heard of again. */
  resting: boolean
  /** Counts reads, so that a slow one can't undo what a later one found. */
  asked: number
  shown: number
}

/** How long to wait for the engine to hear of a change made here. */
const ARRIVES_MS = 10_000

const inDiffs = <Item,>(diffs: readonly VectorDiff<Item>[]) => diffs.flatMap(diff => ('values' in diff ? diff.values : 'value' in diff ? [diff.value] : []) as Item[])
const hasPointer = (diffs: readonly VectorDiff<TimelineItemView>[]) =>
  inDiffs(diffs).some(({content}) => content.kind === 'state_event' && content.event_type === POINTER)

export const createRoomExtensions = (core: ChatCore): ChatApi['roomExtensions'] => {
  const {engine, changed, rooms, onDispose} = core
  const {room_state, members, messages, timeline} = engine.rpc
  const people = createPeople(core)
  const waiting = new Set<() => void>()
  /** Those of the rooms that were opened. */
  const known = new Map<string, Carried>()
  const carriedIn = (roomId: string) => {
    const carried = known.get(roomId) ?? {pointers: new Map(), list: NONE, answers: new Map(), stale: false, resting: false, asked: 0, shown: 0}
    known.set(roomId, carried)
    return carried
  }

  const show = (carried: Carried, nth: number, pointers: Carried['pointers']) => {
    carried.shown = nth
    carried.pointers = pointers
    const list = [...pointers.values()].flatMap(({extension}) => extension ?? []).sort((a, b) => (a.id < b.id ? -1 : 1))
    if (JSON.stringify(list) !== JSON.stringify(carried.list)) {
      carried.list = list
      void changed()
    }
    waiting.forEach(check => check())
  }
  const read = async (roomId: string) => {
    const carried = carriedIn(roomId)
    const nth = ++carried.asked
    const found = toPointers(await room_state.eventsRaw({room_id: roomId, event_type: POINTER}))
    const before = carried.answers
    carried.answers = new Map([...found].map(([id, pointer]) => [id, JSON.stringify(pointer)]))
    const differs = ([id, pointer]: [string, Pointer]) => JSON.stringify(carried.pointers.get(id)) !== JSON.stringify(pointer)
    const news = [...found].filter(([id, pointer]) => before.get(id) !== JSON.stringify(pointer))
    // Which of two answers is older can't be told if this one is late, or the server was sooner than the engine's first.
    const isLate = nth < carried.shown
    const unsure = new Set(news.filter(each => differs(each) && (isLate || (!before.has(each[0]) && carried.pointers.has(each[0])))))
    if (unsure.size) {
      carried.stale = true
      void changed()
    }
    const sure = isLate ? [] : news.filter(each => !unsure.has(each))
    if (sure.length) show(carried, nth, new Map([...carried.pointers, ...sure]))
  }
  /** Asks the server for all of the room's state, so only after a gap. Nothing smaller gets past what the engine has. */
  const readAgain = async (roomId: string) => {
    const carried = carriedIn(roomId)
    carried.stale = false
    const nth = ++carried.asked
    try {
      const pointers = toPointers(await room_state.fullState({room_id: roomId}))
      if (nth >= carried.shown) return show(carried, nth, pointers)
      carried.stale = true // something newer came meanwhile, but not necessarily all of it
      void changed()
    } catch (error) {
      carried.stale = carried.resting = true
      throw error
    }
  }
  const unread = (error: unknown) => console.warn('A room’s extensions couldn’t be read', error)
  const refresh = (roomId: string) => {
    carriedIn(roomId).resting = false
    void read(roomId).catch(unread)
  }

  /** The engine has no event for this kind of state. An open conversation shows it, and the list of rooms tells of
   *  most other changes. What neither tells of is read when the room opens. */
  const toldOf = (event: CoreEvent): Iterable<string> => {
    if (event.type === 'timeline_diff') return hasPointer(event.diffs) ? known.keys() : []
    return event.type === 'room_list_diff' ? inDiffs<RoomListItemView>(event.diffs).map(({room_id}) => room_id) : []
  }
  /** When more happened than one sync brings, a conversation starts over, and nobody says what state was left out. */
  const isGap = (event: CoreEvent) => event.type === 'timeline_diff' && event.diffs.some(({op}) => op === 'clear' || op === 'reset')
  let connected = true
  const isBack = (event: CoreEvent) => {
    if (event.type !== 'sync_status') return false
    const wasGone = !connected
    connected = event.state === 'live'
    return connected && wasGone
  }
  onDispose(engine.onEvent(event => {
    for (const roomId of new Set(toldOf(event))) if (known.has(roomId)) refresh(roomId)
    const [gap, back] = [isGap(event), isBack(event)]
    if (!known.size || !(gap || back)) return
    for (const carried of known.values()) {
      // Conversations that aren't open have no gap to tell of. It matters most that an old version stops.
      if (gap || carried.list.length) carried.stale = true
      carried.resting = false
    }
    void changed() // so that the room on the screen asks again
  }))

  const needed = async (roomId: string) => {
    const {events, state_default} = await members.powerLevels({room_id: roomId})
    return events[POINTER] ?? state_default
  }
  /** Null takes it away. Resolves once that shows, or the old version would still be offered here. */
  const point = async (roomId: string, id: string, event: string | null) => {
    await room_state.sendEvent({room_id: roomId, event_type: POINTER, state_key: id, content: event ? {event} : {}})
    const arrived = () => (known.get(roomId)?.list.find(extension => extension.id === id)?.eventId ?? null) === event
    await new Promise<void>(resolve => {
      const end = () => {
        clearTimeout(limit)
        waiting.delete(check)
        resolve()
      }
      const check = () => { if (arrived()) end() }
      const limit = setTimeout(end, ARRIVES_MS)
      waiting.add(check)
      refresh(roomId)
      check()
    })
    await changed()
  }

  return {
    list: roomId => {
      const carried = known.get(roomId)
      if (carried?.stale && !carried.resting) void readAgain(roomId).catch(unread)
      return carried?.list ?? NONE
    },
    refresh,
    load: async (roomId, {eventId, addedBy}) => {
      const found = await timeline.eventSource({room_id: roomId, event_id: eventId, include_original: true})
      const {sender, content} = JSON.parse(found.source) as {sender?: unknown; content?: Record<string, {source?: unknown} | undefined>}
      const source = content?.[FIELD]?.source
      if (!isText(sender) || !isText(source)) throw new Error('Its code can’t be read. It was deleted, or this device has no key to that message.')
      const [there, level] = await Promise.all([people.inRoom(roomId), needed(roomId)])
      const find = (id: string) => there.find(person => person.id === id)
      const nameOf = (id: string) => find(id)?.name ?? id
      return {
        source, writtenBy: nameOf(sender), addedBy: addedBy === sender ? null : nameOf(addedBy),
        mayStillChange: [sender, addedBy].every(id => (find(id)?.level ?? -Infinity) >= level),
        // Where nothing is encrypted, saying so about one message would mean nothing.
        trustIssue: rooms().find(({room_id}) => room_id === roomId)?.encrypted === false ? null : trustIssueOfSource(found, {strict: true}),
      }
    },
    mayChange: async roomId => {
      const [{own_power_level}, level] = await Promise.all([members.permissions({room_id: roomId}), needed(roomId)])
      return own_power_level >= level
    },
    put: async (roomId, {name, source}, id = crypto.randomUUID()) => {
      const isNew = !known.get(roomId)?.list.some(extension => extension.id === id)
      const content = {
        msgtype: 'm.notice', [FIELD]: {source},
        body: `${isNew ? 'Added' : 'Changed'} the extension “${name}” of this conversation. Everyone who uses achat can look at its code and turn it on for themselves.`,
      }
      const length = new TextEncoder().encode(JSON.stringify(content)).length
      if (length > MOST_BYTES) throw new Error(`This is too long to send as a message: ${Math.ceil(length / 1000)} KB, and ${MOST_BYTES / 1000} KB is the most.`)
      const event = await messages.sendRawEvent({room_id: roomId, event_type: 'm.room.message', content})
      await point(roomId, id, event)
    },
    remove: (roomId, id) => point(roomId, id, null),
  }
}
