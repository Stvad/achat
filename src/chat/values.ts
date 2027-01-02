import {EngineError, type Engine} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {MARK} from './answers'
import type {ChatApi, PersonValue} from './api'
import {isRefused, type ChatCore} from './core'
import {handOut} from './handedOut'
import {fieldsOf, type Raw} from './raw'
import {within} from './until'

export const VALUE = 'dev.achat.value'
/**
 * What each points at is the event that made the room, so the server can find them without reading them. It says that they
 * replace something, because people's push rules keep quiet about that, also where it's encrypted
 * (docs/decisions/0028-values-that-people-share.md).
 */
const RELATION = 'm.replace'
/** The engine takes whatever somebody sends for having read all before it, except with this (`answers.ts`). One of these can go out while nobody reads. */
const READS_NOTHING = {[MARK]: {}}
const PAGE = 100
const [LONGEST_NAME, LONGEST_VALUE] = [100, 1000]
/** What achat says itself begins with this (`whoHas.ts`). No extension may set or read it, or one could pass its own words off as achat's. Of each person, only their own word
 *  counts, and nobody passes it on for them. */
const OURS = 'dev.achat.'
const isOurs = (name: unknown) => typeof name === 'string' && name.startsWith(OURS)
const LONGEST_OF_OURS = 4000
/** An event may have 64 KB, and encrypting makes it a third longer. */
const MOST_BYTES = 45_000
/** Synapse lets nobody send faster than that for long, and messages count for that, too. */
const BETWEEN_MS = 5000
/** The engine sets no limit. */
const [ANSWER_MS, SEND_MS] = [30_000, 60_000]
const [FIRST_WAIT_MS, LONGEST_WAIT_MS] = [30_000, 600_000]
/** The engine gets a key only once it couldn't read something, and doesn't tell. */
const KEY_WAITS_MS = [1000, 4000]

type Value = PersonValue['value']
/** What somebody set. `at` goes up with each change, so the order in which these arrive doesn't matter. */
interface Known {
  at: number
  value: Value
  /** They said so themselves. Otherwise somebody who knew it did. */
  isOwnWord: boolean
}
/** By the name, and then by the person. */
type Values = Map<string, Map<string, Known>>

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isName = (value: unknown): value is string => isText(value) && value.length <= LONGEST_NAME
const longestOf = (name: string) => (isOurs(name) ? LONGEST_OF_OURS : LONGEST_VALUE)
const isValueOf = (name: string, value: unknown): value is Value => (typeof value === 'string' ? value.length <= longestOf(name) : typeof value === 'boolean' || Number.isFinite(value))

/** As JSON in a text, because an event can't have a number such as 1.5. */
const written = ({at, value}: Known) => JSON.stringify([at, value])
const read = (name: string, text: unknown): Pick<Known, 'at' | 'value'> | null => {
  try {
    const [at, value] = JSON.parse(text as string) as unknown[]
    return Number.isSafeInteger(at) && isValueOf(name, value) ? {at: at as number, value} : null
  } catch {
    return null
  }
}

const isNewer = (one: Known, other: Known) => {
  if (one.isOwnWord !== other.isOwnWord) return one.isOwnWord
  if (one.at !== other.at) return one.at > other.at
  return written(one) > written(other) // set by two devices at the same moment: all have to agree on one
}
const learn = (values: Values, name: string, person: string, known: Known) => {
  const byPerson = values.get(name) ?? new Map<string, Known>()
  const before = byPerson.get(person)
  if (!before || isNewer(known, before)) values.set(name, byPerson.set(person, known))
}
/** Adds what an event says. Everything in it may be anything. */
export const learnFrom = (values: Values, event: unknown) => {
  const {type, sender, content} = fieldsOf(event)
  if (type !== VALUE || !isText(sender)) return
  for (const [name, byPerson] of Object.entries(fieldsOf(fieldsOf(content).values))) {
    if (!isName(name)) continue
    for (const [person, text] of Object.entries(fieldsOf(byPerson))) {
      const found = person === sender || !isOurs(name) ? read(name, text) : null
      if (found) learn(values, name, person, {...found, isOwnWord: person === sender})
    }
  }
}

const lengthOf = (text: string) => new TextEncoder().encode(text).length
/** All of one's own, and of what's known of others the newest that fits, so that nobody can fill it up for the rest. What achat says itself takes no room from extensions. */
export const toContent = (values: Values, me: string): Raw => {
  const all = [...values].flatMap(([name, byPerson]) => [...byPerson].flatMap(([person, known]) => (person !== me && isOurs(name) ? [] : [{name, person, known, rank: person !== me ? 2 : isOurs(name) ? 1 : 0}])))
  const content: Record<string, Record<string, string>> = {}
  let bytes = 0
  for (const {name, person, known, rank} of all.toSorted((one, other) => one.rank - other.rank || other.known.at - one.known.at)) {
    const text = written(known)
    const length = lengthOf(JSON.stringify([name, person, text])) + 10
    if (bytes + length > MOST_BYTES) {
      if (rank === 1) continue
      if (rank === 0) throw new Error('Your extensions keep too much in this chat already.')
      break
    }
    bytes += length
    // Also for a name such as `__proto__`.
    if (!Object.hasOwn(content, name)) Object.defineProperty(content, name, {value: {}, enumerable: true})
    Object.defineProperty(content[name], person, {value: text, enumerable: true})
  }
  return {values: content}
}

/** By the room. It never changes, and the engine may ask the server for all of the room's state. */
const beginnings = new WeakMap<Engine['rpc'], Map<string, string>>()
const beginningOf = async ({rpc}: Engine, roomId: string): Promise<string> => {
  const known = beginnings.get(rpc) ?? new Map<string, string>()
  beginnings.set(rpc, known)
  if (known.has(roomId)) return known.get(roomId)!
  const [event] = await rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.room.create'})
  const {event_id: id} = fieldsOf(event)
  if (!isText(id)) throw new Error('This device doesn’t know the beginning of this conversation yet.')
  known.set(roomId, id)
  return id
}
/** The events that have them, newest first, also those that can't be decrypted. */
export const askForValues = async (engine: Engine, roomId: string, from: string | null = null) =>
  engine.rpc.timeline.roomEventRelations({room_id: roomId, event_id: await beginningOf(engine, roomId), rel_type: RELATION, limit: PAGE, from})

interface Room {
  values: Values
  /** Whether that's all there is, as far as the server says. */
  isKnown: boolean
  /** This device can't read what this person set last, which may be more than it knows of. */
  isOwnLocked: boolean
  looking: Promise<void> | null
  failures: number
  /** After a failure, before it's tried again by itself. */
  isWaiting: boolean
  /** This person's own that aren't sent yet. */
  own: Map<string, {value: Value; may?: () => boolean}>
  /** Everything put until it begins goes out with it. */
  next: Promise<void> | null
  last: Promise<void>
  shown: ReadonlyMap<string, readonly PersonValue[]> | null
}
const NONE: readonly PersonValue[] = handOut([])

/** `may` is asked right before it goes out, which can be a while after. If it says no, that one stays unsent. */
type Put = (...given: [...Parameters<ChatApi['values']['put']>, may?: () => boolean]) => Promise<void>

export const createValues = (core: ChatCore): Pick<ChatApi['values'], 'of'> & {put: Put; opened(roomId: string): void; heard(roomId: string, items: readonly TimelineItemView[]): void} => {
  const {engine, userId, changed, onDispose, onGap} = core
  const {messages, timeline, widgets} = engine.rpc
  const rooms = new Map<string, Room>()
  let isOver = false
  onDispose(() => { isOver = true })
  const after = (ms: number, act: () => void) => void setTimeout(() => { if (!isOver) act() }, ms)

  const show = (room: Room) => {
    room.shown = null
    void changed()
  }
  const newestIn = async (roomId: string): Promise<readonly unknown[]> => {
    try {
      return (await askForValues(engine, roomId)).chunk
    } catch (error) {
      // Someone who joined later may not be allowed to see how the room began.
      if (isRefused(error)) return timeline.events({room_id: roomId, event_type: VALUE, limit: PAGE})
      throw error
    }
  }
  /** Resolves once this person's own are known, or it's clear that they can't be read. */
  const look = (roomId: string, room: Room): Promise<void> => {
    const isNewest = () => room.looking === looking
    const readAll = async () => {
      for (const wait of [...KEY_WAITS_MS, null]) {
        const events = await within(ANSWER_MS, newestIn(roomId), 'The server didn’t answer in time.')
        const given = events.map(fieldsOf)
        const isLocked = ({type}: Raw) => type === 'm.room.encrypted'
        // The newest first, and each has all of its sender's own.
        const isOwnLocked = given.filter(({sender}) => sender === userId).slice(0, 1).some(isLocked)
        events.forEach(event => learnFrom(room.values, event))
        if (isNewest() && (wait === null || !isOwnLocked)) Object.assign(room, {isKnown: true, isOwnLocked, failures: 0})
        show(room)
        if (wait === null || !given.some(isLocked)) return
        await new Promise<void>(resolve => after(wait, resolve))
      }
    }
    const looking = Promise.resolve().then(readAll).finally(() => { if (isNewest()) room.looking = null })
    room.looking = looking
    looking.catch(error => {
      if (room.isKnown || room.looking) return
      console.warn('What people share in a room couldn’t be read', error)
      room.isWaiting = true
      const wait = Math.min(FIRST_WAIT_MS * 2 ** room.failures++, LONGEST_WAIT_MS)
      after(Math.max(wait, (error instanceof EngineError && error.retryAfterMs) || 0), () => {
        room.isWaiting = false
        show(room) // whoever shows it asks again
      })
    })
    return looking
  }

  let hears: Promise<unknown> | null = null
  const follow = (roomId: string): Room => {
    const room = rooms.get(roomId) ?? {values: new Map(), isKnown: false, isOwnLocked: false, looking: null, failures: 0, isWaiting: false, own: new Map(), next: null, last: Promise.resolve(), shown: null}
    rooms.set(roomId, room)
    hears ??= widgets.setWidgetFeed({enabled: true}).catch(error => {
      hears = null
      console.warn('What others share won’t show at once', error)
    })
    return room
  }
  /** Something may have been missed, also from another device of this person. Only what's still shown is asked for again. */
  const forget = (roomId: string) => {
    const room = rooms.get(roomId)
    if (!room) return
    Object.assign(room, {isKnown: false, looking: null, failures: 0, isWaiting: false})
    show(room)
  }
  onGap(forget)
  const hear = (roomId: string, event: unknown) => {
    const room = fieldsOf(event).type === VALUE ? rooms.get(roomId) : undefined
    if (!room) return
    learnFrom(room.values, event)
    show(room)
  }
  let wasLive = true
  onDispose(engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state !== 'syncing') {
      const isLive = event.state === 'live'
      if (isLive && !wasLive) [...rooms.keys()].forEach(forget)
      wasLive = isLive
    }
    if (event.type === 'widget_room_event') hear(fieldsOf(event.event).room_id as string, event.event)
  }))

  const send = async (roomId: string, room: Room) => {
    const put = [...room.own] // now, because what's put from here on goes out with the next one
    try {
      while (!room.isKnown) await (room.looking ?? look(roomId, room)) // or it could go back to something older
      if (isOver) throw new Error('achat was closed or signed out.')
      const sent = put.filter(([, {may}]) => may?.() ?? true)
      if (!sent.length) throw new Error('This isn’t to be sent any more.')
      // It would take the place of that one, and what's only in there would be lost. What the person does is worth that, but not what achat tells by itself.
      if (room.isOwnLocked && sent.every(([name]) => isOurs(name))) {
        room.isKnown = false // the key may come
        throw new Error('This device can’t read yet what you share in this chat.')
      }
      const values: Values = new Map([...room.values].map(([name, byPerson]) => [name, new Map(byPerson)]))
      for (const [name, {value}] of sent) {
        const byPerson = values.get(name) ?? new Map<string, Known>()
        const before = byPerson.get(userId)
        // By the clock, too, for a device that can't read what was there.
        values.set(name, byPerson.set(userId, {at: Math.max(Date.now(), before?.isOwnWord ? before.at + 1 : 0), value, isOwnWord: true}))
      }
      const content = toContent(values, userId)
      const relation = {rel_type: RELATION, event_id: await beginningOf(engine, roomId)}
      await within(SEND_MS, messages.sendRawEvent({room_id: roomId, event_type: VALUE, content: {...content, 'm.relates_to': relation, ...READS_NOTHING}}), 'This couldn’t be sent in time.')
      learnFrom(room.values, {type: VALUE, sender: userId, content})
    } finally {
      // Unless there's a newer one meanwhile. After a failure, what was there before shows again.
      for (const [name, each] of put) if (room.own.get(name) === each) room.own.delete(name)
      show(room)
    }
  }

  return {
    of: (roomId, name) => {
      const room = follow(roomId)
      if (!room.isKnown) {
        if (!room.looking && !room.isWaiting) void look(roomId, room)
        return null
      }
      room.shown ??= new Map([...new Set([...room.values.keys(), ...room.own.keys()])].map(each => {
        const byPerson = new Map([...room.values.get(each) ?? []].map(([person, {value}]) => [person, value]))
        const own = room.own.get(each)
        if (own) byPerson.set(userId, own.value)
        return [each, handOut([...byPerson].map(([personId, value]) => ({personId, value})))]
      }))
      return room.shown.get(name) ?? NONE
    },
    put: async (roomId, name, value, may) => {
      if (!isName(name)) throw new Error(`A value needs a name of at most ${LONGEST_NAME} characters.`)
      if (!isValueOf(name, value)) throw new Error(`Only a number, true, false or a text of at most ${longestOf(name)} characters can be shared.`)
      const room = follow(roomId)
      room.own.set(name, {value, may})
      show(room)
      room.next ??= room.last.then(() => {
        room.next = null
        const sending = send(roomId, room)
        room.last = Promise.allSettled([sending]).then(() => new Promise<void>(resolve => after(BETWEEN_MS, resolve)))
        return sending
      })
      return room.next
    },
    opened: forget,
    // The feed above leaves out what can't be decrypted yet, and never tells of it again.
    heard: (roomId, items) => {
      for (const {sender, content} of items) if (content.kind === 'hidden_event') hear(roomId, {type: content.event_type, sender, content: content.content})
    },
  }
}

/** What extensions get of it: all but what achat says itself. */
export const withoutOurs = ({of, put}: Pick<ReturnType<typeof createValues>, 'of' | 'put'>): ChatApi['values'] => ({
  of: (roomId, name) => {
    const there = of(roomId, name)
    return there && isOurs(name) ? NONE : there
  },
  put: async (roomId, name, value) => {
    if (isOurs(name)) throw new Error(`A name that begins with “${OURS}” is only for achat itself.`)
    await put(roomId, name, value)
  },
})
