import type {RoomListItemView} from '@/engine/generated/protocol'
import {REACTS_TO} from '../../shared/reactions'
import type {ChatApi, NewReaction, Quote, RoomSummary} from './api'
import {isRefused, namesIn, type ChatCore} from './core'
import {createKeptReactions, type KeptReaction} from './keptReactions'
import {fieldsOf, redactedBy, type Raw} from './raw'
import {within} from './until'
import {plainLine} from './words'

/** The newest ones of a room that are on this device. */
const NEARBY = 100
/** The engine sets no limit, and may ask the server. */
const ANSWER_MS = 20_000
const LONGEST_KEY = 30

const isId = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** What somebody else's reaction says. Everything in it may be anything. Null if it isn't one, or says that it's for somebody else's message. */
const toReaction = (event: Raw, me: string): Pick<KeptReaction, 'id' | 'eventId' | 'key' | 'by' | 'at'> | null => {
  const {event_id: id, type, sender: by, origin_server_ts: at} = event
  const content = fieldsOf(event.content)
  const {rel_type: relation, event_id: eventId, key} = fieldsOf(content['m.relates_to'])
  if (type !== 'm.reaction' || relation !== 'm.annotation' || by === me || typeof at !== 'number' || (isId(content[REACTS_TO]) && content[REACTS_TO] !== me)) return null
  return isId(id) && isId(eventId) && isId(key) && isId(by) ? {id, eventId, key, by, at} : null
}

/** An emoji, or a few words. Not a picture of somebody's own: its address says nothing. */
const keyInWords = (key: string): string => (key.startsWith('mxc:') ? '' : [...plainLine(key) ?? ''].slice(0, LONGEST_KEY).join(''))

interface Read {
  /** The server's id of what was read last. */
  id: string
  at: number
}
const covers = (read: Read | null, {id, at}: Pick<KeptReaction, 'id' | 'at'>) => read !== null && (id === read.id || at <= read.at)

/**
 * Reactions of others to this person's messages that they haven't seen (decision 28). The engine tells of each as it arrives, whichever app
 * sent it. Those among more than it gets for a room at once are found when that room is opened.
 *
 * In the list, one is new until the room is opened here, or read further elsewhere. In the conversation, it's new until its message
 * was on the screen. Opening a room counts it as read, so from then on only this device knows of it.
 */
export const createNewReactions = (core: ChatCore, {quote, load, changed}: {
  /** One of this person's messages, as far as that's known. `load` finds it out. */
  quote: (roomId: string, eventId: string) => Pick<Quote, 'state' | 'text' | 'trustIssue'>
  load: (roomId: string, eventId: string) => Promise<void>
  changed: () => void
}) => {
  const {engine, userId, onDispose} = core
  const {timeline, widgets} = engine.rpc
  const kept = createKeptReactions(userId)
  let waiting = kept.waiting()
  /** Also those that turned out to be for somebody else. */
  const handled = new Set([...kept.done(), ...waiting.map(({id}) => id)])
  const deleted = new Set<string>()
  /** The room on the screen. */
  let here: string | null = null
  const byRoom = new Map<string, readonly NewReaction[]>()
  const put = (now: readonly KeptReaction[]) => {
    const left = new Set(now.map(({id}) => id))
    kept.save(now, waiting.map(({id}) => id).filter(id => !left.has(id)))
    waiting = now
    byRoom.clear()
    changed()
  }
  const drop = (isOver: (one: KeptReaction) => boolean) => {
    const left = waiting.filter(one => !isOver(one))
    if (left.length < waiting.length) put(left)
  }

  const stored = async (roomId: string, type: string) => (await timeline.events({room_id: roomId, event_type: type, limit: NEARBY})).map(fieldsOf)
  /** On this device if possible. Otherwise the server is asked. */
  const find = async (roomId: string, eventId: string): Promise<Raw> => {
    const near = await Promise.all(['m.room.message', 'm.reaction'].map(type => stored(roomId, type)))
    return near.flat().find(event => event.event_id === eventId) ?? fieldsOf(JSON.parse((await timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})).source))
  }

  const readLast = new Map<string, {id: string; at: Promise<number>}>()
  /** Asked for before it's needed, so a failure is for whoever needs it. */
  const receiptIn = (roomId: string): Promise<string | null> => {
    const receipt = timeline.unreadDiagnostics({room_id: roomId, thread_roots: []}).then(({main}) => main.receipt_event_id)
    receipt.catch(() => {})
    return receipt
  }
  /** Goes by the time, because nothing here says what comes after what. */
  const readAt = async (roomId: string, id: string | null): Promise<Read | null> => {
    if (id === null) return null
    let last = readLast.get(roomId)
    if (last?.id !== id) {
      last = {id, at: find(roomId, id).then(({origin_server_ts: at}) => Number(at) || 0)}
      readLast.set(roomId, last)
    }
    const {at} = last
    return {id, at: await at.catch(error => {
      if (readLast.get(roomId)?.at === at) readLast.delete(roomId)
      throw error
    })}
  }

  /** One after the other: many can come at once, and the engine has more important things to do. */
  let line: Promise<unknown> = Promise.resolve()
  const inTurn = (work: () => Promise<void>): Promise<void> => {
    const mine = line.then(() => within(ANSWER_MS, work(), 'The engine didn’t answer'))
    line = mine.catch(() => {})
    return mine
  }
  /** What couldn't be found out, for the next connection. */
  let failed: (() => void)[] = []
  /** `lastRead` is asked for at once: with this room on the screen, this device soon says itself that it was read. */
  const take = (roomId: string, event: Raw, lastRead?: Promise<string | null>) => {
    const reaction = toReaction(event, userId)
    if (!reaction || reaction.at <= kept.since || handled.has(reaction.id)) return
    const {id, eventId} = reaction
    handled.add(id)
    const receipt = lastRead ?? receiptIn(roomId)
    inTurn(async () => {
      const {sender, content, unsigned} = await find(roomId, eventId)
      if (sender !== userId || fieldsOf(unsigned).redacted_because) return
      const isRead = covers(await readAt(roomId, await receipt), reaction)
      if (isRead || deleted.has(id) || deleted.has(eventId) || waiting.some(one => one.id === id)) return // the last if an earlier try only took too long
      const {rel_type: relation, event_id: thread} = fieldsOf(fieldsOf(content)['m.relates_to'])
      put([...waiting, {...reaction, roomId, threadId: relation === 'm.thread' && isId(thread) ? thread : null, opened: here === roomId}])
    }).catch(error => {
      if (isRefused(error)) return
      handled.delete(id)
      failed.push(() => take(roomId, event, lastRead))
      console.warn('A reaction couldn’t be looked at', error)
    })
  }

  // The one way to hear of those that no list on the screen has. Turned on before the first answer of the server, which has what came meanwhile.
  widgets.setWidgetFeed({enabled: true}).catch(error => console.warn('New reactions won’t show in the list', error))
  onDispose(engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state === 'live') {
      asked.clear()
      const again = failed
      failed = []
      again.forEach(act => act())
    }
    if (event.type !== 'widget_room_event') return
    const heard = fieldsOf(event.event)
    const ids = redactedBy(heard)
    if (ids.length) {
      ids.forEach(id => deleted.add(id))
      drop(({id, eventId}) => deleted.has(id) || deleted.has(eventId))
    } else if (isId(heard.room_id)) take(heard.room_id, heard)
  }))

  /** Rooms that are open: what had been read last before, and for which `loads` that was looked at. */
  const opened = new Map<string, {readBefore: Promise<string | null>; loads: number}>()
  const look = async (roomId: string, readBefore: Promise<string | null>) => {
    const events = await stored(roomId, 'm.reaction')
    const gone = new Set(events.filter(({unsigned}) => fieldsOf(unsigned).redacted_because).map(({event_id: id}) => id))
    drop(({id}) => gone.has(id))
    for (const event of events) take(roomId, event, readBefore)
  }

  const names = new Map<string, ReadonlyMap<string, string> | null>()
  /** Whose words were asked for since there was a connection, and whether there was an answer. */
  const asked = new Map<string, boolean>()
  const nameIn = (roomId: string, id: string): string | null => {
    const known = names.get(roomId)
    if (known === undefined) {
      names.set(roomId, null)
      void namesIn(engine, roomId).then(found => {
        names.set(roomId, found)
        changed()
      })
    }
    return known ? known.get(id) ?? id : null
  }
  /** Null for a moment, while that's being found out. */
  const wordsOf = ({roomId, eventId}: KeptReaction): string | null => {
    const {state, text, trustIssue} = quote(roomId, eventId)
    if (state !== 'unknown') return state === 'known' && trustIssue?.level !== 'warning' ? text : ''
    if (!asked.has(eventId)) {
      asked.set(eventId, false)
      load(roomId, eventId).catch(error => console.warn('What somebody reacted to isn’t known', error)).finally(() => {
        asked.set(eventId, true)
        changed()
      })
    }
    return asked.get(eventId) ? '' : null
  }
  const views = new Map<string, RoomListItemView>()
  /** Somebody can have read it on another device. The engine lists the room anew then. */
  const askWhetherRead = (view: RoomListItemView) => {
    const {room_id: roomId} = view
    if (views.get(roomId) === view) return
    views.set(roomId, view)
    receiptIn(roomId).then(id => readAt(roomId, id)).then(
      read => drop(one => one.roomId === roomId && !one.opened && covers(read, one)),
      error => console.warn('Couldn’t tell whether reactions were seen elsewhere', error),
    )
  }
  const newestIn = (roomId: string) => waiting.filter(one => one.roomId === roomId && !one.opened).reduce<KeptReaction | null>((last, one) => (last && last.at > one.at ? last : one), null)
  /** The same object each time, or everything would be drawn again. */
  const summaries = new WeakMap<RoomSummary, RoomSummary>()

  const api: ChatApi['newReactions'] = {
    unseen: roomId => {
      const known = byRoom.get(roomId) ?? waiting.filter(one => one.roomId === roomId).toSorted((one, other) => other.at - one.at)
        .map(({eventId, threadId, key, by, at}) => ({eventId, threadId, key, by, at}))
      byRoom.set(roomId, known)
      return known
    },
    seen: (roomId, eventId) => drop(one => one.roomId === roomId && one.eventId === eventId),
    lookingAt: roomId => {
      here = roomId
      const isOpened = (one: KeptReaction) => one.roomId === roomId && !one.opened
      if (waiting.some(isOpened)) put(waiting.map(one => (isOpened(one) ? {...one, opened: true} : one)))
    },
  }
  return {
    api,
    /** Looks once for each value of `loads` for those that came in between. Before anything there counts as read. */
    follow: (roomId: string, {loads}: {loads: number}) => {
      const room = opened.get(roomId) ?? {readBefore: receiptIn(roomId), loads: -1}
      opened.set(roomId, room)
      if (room.loads === loads) return
      room.loads = loads
      look(roomId, room.readBefore).catch(error => {
        console.warn('Reactions may be missing', error)
        if (opened.get(roomId) === room) opened.delete(roomId) // so the next change tries again
      })
    },
    forget: (roomId: string) => void opened.delete(roomId),
    addTo: (view: RoomListItemView, summary: RoomSummary): RoomSummary => {
      const newest = newestIn(view.room_id)
      if (!newest) return summary
      askWhetherRead(view)
      const [who, text] = [nameIn(newest.roomId, newest.by), wordsOf(newest)]
      if (who === null || text === null) return summary
      const newReaction = {who, key: keyInWords(newest.key), text, at: newest.at}
      const before = summaries.get(summary)
      if (before && JSON.stringify(before.newReaction) === JSON.stringify(newReaction)) return before
      const now = {...summary, newReaction}
      summaries.set(summary, now)
      return now
    },
  }
}
