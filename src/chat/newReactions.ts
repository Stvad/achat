import type {RoomListItemView} from '@/engine/generated/protocol'
import {REACTS_TO} from '../../shared/reactions'
import type {ChatApi, NewReaction, Quote, RoomSummary} from './api'
import {isRefused, namesIn, remembered, sourceOf, type ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {createKeptReactions, type KeptReaction} from './keptReactions'
import {threadIn} from './lockedReplies'
import {fieldsOf, isId, isRedacted, reactionIn, redactedBy, type Raw} from './raw'
import {within} from './until'
import {plainLine} from './words'

/** The newest ones of a room that are on this device. */
const NEARBY = 100
/** The engine sets no limit, and may ask the server. */
const ANSWER_MS = 20_000
const READ_ANSWER_MS = 10_000
/** On the screen, one is seen in less time than this. */
const JUST_NOW_MS = 1000
const LONGEST_KEY = 30
/** What somebody sends can have any length, and this is kept. */
const MOST_KEPT_KEY = 500

/** What somebody else's reaction says. Null if it isn't one, or says that it's for somebody else's message. */
const toReaction = (event: Raw, me: string): Pick<KeptReaction, 'id' | 'eventId' | 'key' | 'by' | 'at'> | null => {
  const [reaction, at, about] = [reactionIn(event), event.origin_server_ts, fieldsOf(event.content)[REACTS_TO]]
  if (!reaction || reaction.sender === me || reaction.key.length > MOST_KEPT_KEY || typeof at !== 'number' || (isId(about) && about !== me)) return null
  const {id, eventId, key, sender: by} = reaction
  return {id, eventId, key, by, at}
}

/** An emoji, or a few words. Not a picture of somebody's own: its address says nothing. */
const keyInWords = (key: string): string => (key.startsWith('mxc:') ? '' : [...plainLine(key) ?? ''].slice(0, LONGEST_KEY).join(''))

interface Read {
  /** The server's id of what was read last. */
  id: string
  at: number
}
const covers = (read: Read | null, {id, at}: Pick<KeptReaction, 'id' | 'at'>) => read !== null && (id === read.id || at <= read.at)

const quietly = <T>(work: Promise<T>): Promise<T> => {
  work.catch(() => {})
  return work
}

/** Reactions of others to this person's messages that they haven't seen (decision 28). In the list, one is new until its room is opened here, or
 *  read further elsewhere. In the conversation, it's new until its message was on the screen, and only this device knows of that. */
export const createNewReactions = (core: ChatCore, {quote, load, changed}: {
  /** One of this person's messages, as far as that's known. `load` finds it out. */
  quote: (roomId: string, eventId: string) => Pick<Quote, 'state' | 'text' | 'trustIssue'>
  load: (roomId: string, eventId: string) => Promise<void>
  changed: () => void
}) => {
  const {engine, userId, onDispose} = core
  const {timeline, widgets} = engine.rpc
  const kept = createKeptReactions(userId)
  let {waiting} = kept
  /** Also those that turned out to be for somebody else. */
  const handled = new Set([...kept.done, ...waiting.map(({id}) => id)])
  const deleted = new Set<string>()
  /** The room on the screen, and how often each was. */
  let here: string | null = null
  const visits = new Map<string, number>()
  /** Those that came just now, with their room on the screen. */
  const justNow = new Map<string, ReturnType<typeof setTimeout>>()
  onDispose(() => justNow.forEach(clearTimeout))
  const byRoom = new Map<string, readonly NewReaction[]>()
  const tell = () => {
    byRoom.clear()
    changed()
  }
  const put = (now: readonly KeptReaction[]) => {
    const left = new Set(now.map(({id}) => id))
    kept.save(now, waiting.map(({id}) => id).filter(id => !left.has(id)))
    waiting = now
    tell()
  }
  const drop = (isOver: (one: KeptReaction) => boolean) => {
    const left = waiting.filter(one => !isOver(one))
    if (left.length < waiting.length) put(left)
  }

  const stored = async (roomId: string, type: string) => (await timeline.events({room_id: roomId, event_type: type, limit: NEARBY})).map(fieldsOf)
  /** On this device if possible. Otherwise the server is asked. */
  const find = async (roomId: string, eventId: string): Promise<Raw> => {
    const near = await Promise.all(['m.room.message', 'm.reaction'].map(type => stored(roomId, type)))
    return near.flat().find(event => event.event_id === eventId) ?? sourceOf(engine, roomId, eventId)
  }

  /** Whether a message is this person's, and then in which thread it is. Many can react to one. */
  const messages = new Map<string, Promise<{threadId: string | null} | null>>()
  const ownMessage = (roomId: string, eventId: string) => {
    const place = `${roomId} ${eventId}`
    const message = messages.get(place) ?? find(roomId, eventId).then(event => (event.sender === userId && !isRedacted(event) ? {threadId: threadIn(fieldsOf(event.content))} : null))
    messages.set(place, message)
    return message
  }

  /** Asked for before it's needed, so a failure is for whoever needs it. */
  const receiptIn = (roomId: string): Promise<string | null> =>
    quietly((async () => (await timeline.unreadDiagnostics({room_id: roomId, thread_roots: []})).main.receipt_event_id)())
  const readLast = new Map<string, {id: string; at: Promise<number>}>()
  /** Goes by the time, because nothing here says what comes after what. */
  const readAt = async (roomId: string, id: string | null): Promise<Read | null> => {
    if (id === null) return null
    let last = readLast.get(roomId)
    if (last?.id !== id) {
      const at = within(READ_ANSWER_MS, find(roomId, id), 'What was read last wasn’t found in time').then(event => Number(event.origin_server_ts) || 0, error => {
        if (isRefused(error)) return 0 // nobody can say when that was
        readLast.delete(roomId)
        throw error
      })
      last = {id, at}
      readLast.set(roomId, last)
    }
    return {id, at: await last.at}
  }

  /** One after the other: many can come at once, and the engine has more important things to do. */
  const inTurn = fewAtOnce(1, ANSWER_MS)
  /** What couldn't be found out, for the next connection. */
  let failed: (() => void)[] = []
  /** `lastRead` is asked for at once: with this room on the screen, this device soon says itself that it was read. */
  const take = (roomId: string, event: Raw, lastRead?: Promise<string | null>) => {
    const reaction = toReaction(event, userId)
    if (!reaction || reaction.at <= kept.since || handled.has(reaction.id)) return
    const {id, eventId} = reaction
    handled.add(id)
    const receipt = lastRead ?? receiptIn(roomId)
    const [isHere, visit] = [here === roomId, visits.get(roomId)]
    inTurn(async () => {
      if (covers(await readAt(roomId, await receipt), reaction)) return
      const message = await ownMessage(roomId, eventId)
      if (!message || deleted.has(id) || deleted.has(eventId) || waiting.some(one => one.id === id)) return // the last if an earlier try only took too long
      if (here === roomId) {
        justNow.set(id, setTimeout(() => {
          justNow.delete(id)
          tell()
        }, JUST_NOW_MS))
      }
      put([...waiting, {...reaction, roomId, threadId: message.threadId, opened: isHere || here === roomId || visits.get(roomId) !== visit}])
    }).catch(error => {
      messages.delete(`${roomId} ${eventId}`)
      if (isRefused(error)) return
      handled.delete(id)
      failed.push(() => take(roomId, event, quietly(receipt.catch(() => receiptIn(roomId)))))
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
  const followed = new Map<string, {readBefore: Promise<string | null>; loads: number}>()
  const look = async (roomId: string, readBefore: Promise<string | null>) => {
    const events = await stored(roomId, 'm.reaction')
    const gone = new Set(events.filter(isRedacted).map(({event_id: id}) => id))
    drop(({id}) => gone.has(id))
    for (const event of events) take(roomId, event, readBefore)
  }

  /** What was asked for since there was a connection, and what there ever was an answer about, or none to be had. */
  const [asked, answered] = [new Set<string>(), new Set<string>()]
  const isAnswered = (question: string, ask: () => Promise<unknown>): boolean => {
    if (!asked.has(question)) {
      asked.add(question)
      within(ANSWER_MS, ask(), 'The engine didn’t answer').catch(error => console.warn('What to say of a reaction isn’t known', error)).finally(() => {
        answered.add(question)
        changed()
      })
    }
    return answered.has(question)
  }
  const names = new Map<string, ReadonlyMap<string, string>>()
  /** Null for a moment, while that's being found out. The words too. */
  const nameIn = (roomId: string, id: string): string | null => {
    const name = names.get(roomId)?.get(id)
    if (name !== undefined) return name
    return isAnswered(`${roomId} ${id}`, async () => {
      const found = await namesIn(engine, roomId)
      if (found.size) names.set(roomId, found)
    }) ? id : null
  }
  const wordsOf = ({roomId, eventId}: KeptReaction): string | null => {
    const {state, text, trustIssue} = quote(roomId, eventId)
    if (state !== 'unknown') return state === 'known' && trustIssue?.level !== 'warning' ? text : ''
    return isAnswered(`${roomId} ${eventId}`, () => load(roomId, eventId)) ? '' : null
  }
  /** Somebody can have read it on another device. The engine lists the room anew then. */
  const askWhetherRead = remembered(({room_id: roomId}: RoomListItemView) => {
    receiptIn(roomId).then(id => readAt(roomId, id)).then(
      read => drop(one => one.roomId === roomId && !one.opened && covers(read, one)),
      error => console.warn('Couldn’t tell whether reactions were seen elsewhere', error),
    )
  })
  const newestIn = (roomId: string) => waiting.filter(one => one.roomId === roomId && !one.opened).reduce<KeptReaction | null>((last, one) => (last && last.at > one.at ? last : one), null)
  /** The same object each time, or everything would be drawn again. */
  const summaries = new WeakMap<RoomSummary, RoomSummary>()

  const api: ChatApi['newReactions'] = {
    unseen: roomId => {
      const known = byRoom.get(roomId) ?? waiting.filter(one => one.roomId === roomId).toSorted((one, other) => other.at - one.at)
        .map(({id, eventId, threadId, key, by, at}) => ({eventId, threadId, key, by, at, isJustNow: justNow.has(id)}))
      byRoom.set(roomId, known)
      return known
    },
    seen: (roomId, eventId) => drop(one => one.roomId === roomId && one.eventId === eventId),
    lookingAt: roomId => {
      here = roomId
      if (roomId === null) return
      visits.set(roomId, (visits.get(roomId) ?? 0) + 1)
      const isStillNew = (one: KeptReaction) => one.roomId === roomId && !one.opened
      if (waiting.some(isStillNew)) put(waiting.map(one => (isStillNew(one) ? {...one, opened: true} : one)))
    },
  }
  return {
    api,
    /** Looks once for each value of `loads` for those that came in between. Before anything there counts as read. */
    follow: (roomId: string, {loads}: {loads: number}) => {
      const room = followed.get(roomId) ?? {readBefore: receiptIn(roomId), loads: -1}
      followed.set(roomId, room)
      if (room.loads === loads) return
      room.loads = loads
      look(roomId, room.readBefore).catch(error => {
        console.warn('Reactions may be missing', error)
        if (followed.get(roomId) === room) followed.delete(roomId) // so the next change tries again
      })
    },
    forget: (roomId: string) => void followed.delete(roomId),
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
