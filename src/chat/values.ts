import type {ChatApi, PersonValue} from './api'
import {isRefused, type ChatCore} from './core'
import {handOut} from './handedOut'
import {fieldsOf, type Raw} from './raw'
import {within} from './until'

const TYPE = 'dev.achat.value'
/**
 * What each points at is the event that made the room, so the server can find them without reading them. It says that they
 * replace something, because people's push rules keep quiet about that, also where it's encrypted
 * (docs/decisions/0028-values-that-people-share.md).
 */
const RELATION = 'm.replace'
const PAGE = 100
const [LONGEST_NAME, LONGEST_VALUE] = [100, 1000]
/** An event may have 64 KB, and encrypting makes it a third longer. */
const MOST_BYTES = 45_000
/** Synapse lets nobody send faster than that for long, and messages count for that, too. */
const BETWEEN_MS = 5000
const ANSWER_MS = 30_000
const TRY_AGAIN_MS = 30_000

type Value = PersonValue['value']
/** By the name, and then by the person. */
type Values = ReadonlyMap<string, ReadonlyMap<string, Value>>
/** All that its sender knew when they sent it, so the newest few have everything. */
interface Entry {
  sender: string
  values: Values
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isName = (value: unknown): value is string => isText(value) && value.length <= LONGEST_NAME
const isValue = (value: unknown): value is Value => (typeof value === 'string' ? value.length <= LONGEST_VALUE : typeof value === 'boolean' || Number.isFinite(value))

/** As JSON in a text, because an event can't have a number such as 1.5. */
const readValue = (text: unknown): [Value] | [] => {
  try {
    const value: unknown = JSON.parse(text as string)
    return typeof text === 'string' && isValue(value) ? [value] : []
  } catch {
    return []
  }
}
const toEntry = (event: unknown): Entry | null => {
  const {type, sender, content} = fieldsOf(event)
  if (type !== TYPE || !isText(sender)) return null
  return {sender, values: new Map(Object.entries(fieldsOf(fieldsOf(content).values)).filter(([name]) => isName(name)).map(([name, byPerson]) =>
    [name, new Map(Object.entries(fieldsOf(byPerson)).flatMap(([person, text]) => readValue(text).map(value => [person, value] as const)))]))}
}
const toContent = (values: Values): Raw => ({
  values: Object.fromEntries([...values].map(([name, byPerson]) => [name, Object.fromEntries([...byPerson].map(([person, value]) => [person, JSON.stringify(value)]))])),
})

/** The last of each person, in the same order. */
const lastOfEach = (entries: readonly Entry[]) => {
  const last = new Map(entries.map(entry => [entry.sender, entry]))
  return entries.filter(entry => last.get(entry.sender) === entry)
}
/** `entries` has the newest last. What somebody says of themselves counts, and what others say of them only if they aren't in there. */
export const together = (entries: readonly Entry[]): Values => {
  const all = new Map<string, Map<string, Value>>()
  const speaking = new Set(entries.map(({sender}) => sender))
  for (const {sender, values} of lastOfEach(entries)) {
    for (const [name, byPerson] of values) {
      const known = all.get(name) ?? new Map<string, Value>()
      byPerson.forEach((value, person) => { if (person === sender || !speaking.has(person)) known.set(person, value) })
      all.set(name, known)
    }
  }
  return all
}

interface Room {
  entries: readonly Entry[]
  isKnown: boolean
  /** Counts what was asked of the server. Only the newest answer counts. */
  asked: number
  /** What came in since then. The answer may be from before. */
  heard: Entry[]
  looking: Promise<void> | null
  /** This person's own that aren't sent yet. */
  own: Map<string, Value>
  /** Everything put until it begins goes out with it. */
  next: Promise<void> | null
  last: Promise<void>
  shown: Map<string, readonly PersonValue[]>
}

export const createValues = (core: ChatCore): ChatApi['values'] & {opened(roomId: string): void} => {
  const {engine, userId, changed, onDispose, onGap} = core
  const {messages, room_state, timeline, widgets} = engine.rpc
  const rooms = new Map<string, Room>()
  const waits = new Set<ReturnType<typeof setTimeout>>()
  let isOver = false
  onDispose(() => {
    isOver = true
    waits.forEach(clearTimeout)
  })
  const after = (ms: number, act: () => void) => {
    const timer = setTimeout(() => {
      waits.delete(timer)
      act()
    }, ms)
    waits.add(timer)
  }

  const show = (room: Room) => {
    room.shown.clear()
    void changed()
  }
  const take = (room: Room, entry: Entry) => {
    room.entries = lastOfEach([...room.entries, entry])
    room.heard.push(entry)
    show(room)
  }
  const beginningOf = async (roomId: string): Promise<string> => {
    const [event] = await room_state.eventsRaw({room_id: roomId, event_type: 'm.room.create'})
    const {event_id: id} = fieldsOf(event)
    if (!isText(id)) throw new Error('This device doesn’t know the beginning of this conversation yet.')
    return id
  }
  /** Newest first, as the server gives them. */
  const newestIn = async (roomId: string): Promise<readonly unknown[]> => {
    try {
      return (await within(ANSWER_MS, timeline.roomEventRelations({room_id: roomId, event_id: await beginningOf(roomId), rel_type: RELATION, limit: PAGE}), 'The server didn’t answer in time.')).chunk
    } catch (error) {
      // Someone who joined later may not be allowed to see how the room began.
      if (isRefused(error)) return timeline.events({room_id: roomId, event_type: TYPE, limit: PAGE})
      throw error
    }
  }
  const look = (roomId: string, room: Room): Promise<void> => {
    const nth = ++room.asked
    room.heard = []
    const looking = newestIn(roomId).then(events => {
      if (nth !== room.asked) return room.looking ?? undefined
      room.entries = lastOfEach([...room.entries, ...events.flatMap(event => toEntry(event) ?? []).toReversed(), ...room.heard])
      room.isKnown = true
      show(room)
    })
    room.looking = looking
    looking.catch(error => {
      if (nth !== room.asked) return
      console.warn('What people share in a room couldn’t be read', error)
      room.looking = null
      after(TRY_AGAIN_MS, () => { if (nth === room.asked) void look(roomId, room) })
    })
    return looking
  }

  let hears: Promise<unknown> | null = null
  const follow = (roomId: string): Room => {
    const known = rooms.get(roomId)
    if (known) return known
    const room: Room = {entries: [], isKnown: false, asked: 0, heard: [], looking: null, own: new Map(), next: null, last: Promise.resolve(), shown: new Map()}
    rooms.set(roomId, room)
    hears ??= widgets.setWidgetFeed({enabled: true}).catch(error => console.warn('What others share won’t show at once', error))
    void look(roomId, room)
    return room
  }
  const lookAgain = (roomId: string) => {
    const room = rooms.get(roomId)
    if (room) void look(roomId, room)
  }
  onGap(lookAgain)
  let wasLive = true
  onDispose(engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state !== 'syncing') {
      const isLive = event.state === 'live'
      if (isLive && !wasLive) [...rooms.keys()].forEach(lookAgain)
      wasLive = isLive
    }
    if (event.type !== 'widget_room_event') return
    const room = rooms.get(fieldsOf(event.event).room_id as string)
    const entry = room && toEntry(event.event)
    if (entry) take(room, entry)
  }))

  const valuesIn = ({entries, own}: Room): Values => {
    const all = new Map(together(entries))
    own.forEach((value, name) => all.set(name, new Map(all.get(name)).set(userId, value)))
    return all
  }
  const send = async (roomId: string, room: Room) => {
    if (!room.isKnown) await (room.looking ?? look(roomId, room)) // or it could go back to an older one of theirs
    const sent = [...room.own]
    try {
      const content = toContent(valuesIn(room))
      if (new TextEncoder().encode(JSON.stringify(content)).length > MOST_BYTES) throw new Error('The extensions of this conversation keep too much in it already.')
      await messages.sendRawEvent({room_id: roomId, event_type: TYPE, content: {...content, 'm.relates_to': {rel_type: RELATION, event_id: await beginningOf(roomId)}}})
      take(room, {sender: userId, values: toEntry({type: TYPE, sender: userId, content})!.values})
    } finally {
      // Unless there's a newer one meanwhile. After a failure, what was there before shows again.
      for (const [name, value] of sent) if (room.own.get(name) === value) room.own.delete(name)
      show(room)
    }
  }

  return {
    of: (roomId, name) => {
      const room = follow(roomId)
      if (!room.isKnown) return null
      const shown = room.shown.get(name) ?? handOut([...valuesIn(room).get(name) ?? []].map(([personId, value]) => ({personId, value})))
      room.shown.set(name, shown)
      return shown
    },
    put: async (roomId, name, value) => {
      if (!isName(name)) throw new Error(`A value needs a name of at most ${LONGEST_NAME} characters.`)
      if (!isValue(value)) throw new Error(`Only a number, true, false or a text of at most ${LONGEST_VALUE} characters can be shared.`)
      const room = follow(roomId)
      room.own.set(name, value)
      show(room)
      room.next ??= room.last.then(() => {
        room.next = null
        const sending = send(roomId, room)
        room.last = Promise.allSettled([sending]).then(() => new Promise<void>(resolve => { if (!isOver) after(BETWEEN_MS, resolve) }))
        return sending
      })
      return room.next
    },
    opened: lookAgain,
  }
}
