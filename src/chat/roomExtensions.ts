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

/** Matrix can't delete state, so one that was removed names no message. */
const toExtension = (raw: unknown): RoomExtension[] => {
  const {state_key: id, sender, content} = (raw ?? {}) as Record<string, unknown>
  const eventId = (content as {event?: unknown} | null | undefined)?.event
  return isText(id) && isText(sender) && isText(eventId) ? [{id, eventId, addedBy: sender}] : []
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
  const known = new Map<string, {list: readonly RoomExtension[]; asked: number; answered: number}>()

  const refresh = async (roomId: string) => {
    const entry = known.get(roomId) ?? {list: NONE, asked: 0, answered: 0}
    known.set(roomId, entry)
    const mine = ++entry.asked
    const found = (await room_state.eventsRaw({room_id: roomId, event_type: POINTER})).flatMap(toExtension).sort((a, b) => (a.id < b.id ? -1 : 1))
    if (mine < entry.answered) return
    entry.answered = mine
    queueMicrotask(() => waiting.forEach(check => check()))
    if (JSON.stringify(found) === JSON.stringify(entry.list)) return
    entry.list = found
    void changed()
  }
  const refreshQuietly = (roomId: string) => void refresh(roomId).catch(error => console.warn('A room’s extensions couldn’t be read', error))

  /** The engine has no event for this kind of state. An open conversation shows it, and the list of rooms tells of
   *  most other changes. What neither tells of is read when the room opens. */
  const toldOf = (event: CoreEvent): Iterable<string> => {
    if (event.type === 'timeline_diff') return hasPointer(event.diffs) ? known.keys() : []
    return event.type === 'room_list_diff' ? inDiffs<RoomListItemView>(event.diffs).map(({room_id}) => room_id) : []
  }
  onDispose(engine.onEvent(event => {
    for (const roomId of new Set(toldOf(event))) if (known.has(roomId)) refreshQuietly(roomId)
  }))

  const needed = async (roomId: string) => {
    const {events, state_default} = await members.powerLevels({room_id: roomId})
    return events[POINTER] ?? state_default
  }
  /** Null takes it away. Resolves once the engine knows, or the old version would still be offered here. */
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
      refreshQuietly(roomId)
    })
  }

  return {
    list: roomId => known.get(roomId)?.list ?? NONE,
    refresh: refreshQuietly,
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
