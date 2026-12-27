import type {TimelineItemView} from '@/engine/generated/protocol'
import {EngineError} from '@/engine/engine'
import type {ChatApi, ThreadSummary} from './api'
import {isRefused} from './core'
import {isLocked, isMessage, messageId, repliesTo} from './message'
import type {News} from './threadNews'
import type {ThreadIn} from './threads'
import {possibleTime} from './time'
import {placeOf, type Timeline} from './timeline'

/** Which old message a room's list is around. Null for the usual one, which goes up to the newest. */
export type AroundIn = (roomId: string) => string | null
export const NOT_AROUND: AroundIn = () => null

/** Names the list, as `placeOf` does. No thread's id has a space in it either. */
export const placeAround = (roomId: string, eventId: string) => placeOf(roomId, `around ${eventId}`)
/** The engine counts items from the start again in every list. */
export const idAround = (id: string, eventId: string) => `around ${eventId} ${id}`

/** The room's messages, those next to `eventId` first. */
export const nearest = (items: readonly TimelineItemView[], eventId: string): {id: string; far: number; item: TimelineItemView}[] => {
  const middle = items.findIndex(({event_id}) => event_id === eventId)
  if (middle < 0) return []
  return items.flatMap((item, i) => (item.event_id !== null && isMessage(item) && repliesTo(item) === null ? [{id: item.event_id, far: Math.abs(i - middle), item}] : []))
    .sort((a, b) => a.far - b.far)
}

/** Farther than that, a message may not be among those the engine gets around its neighbour. */
const NEIGHBOURS = 15

/**
 * The engine keeps a list around a message until achat ends, but nothing changes in it once it's closed. Opened again,
 * it would show what was deleted since. So each is opened only once, and after that the one around a neighbour, which
 * has the same messages.
 */
export const createCentres = () => {
  const used = new Set<string>()
  const neighbours = new Map<string, readonly string[]>()
  return {
    /** What to open to see this message. */
    take: (eventId: string): string => {
      const free = [eventId, ...neighbours.get(eventId) ?? []].find(id => !used.has(id)) ?? eventId
      used.add(free)
      return free
    },
    /** It couldn't be opened, so the engine has kept nothing. */
    giveBack: (centre: string) => void used.delete(centre),
    learn: (centre: string, items: readonly TimelineItemView[]) => {
      // Around a reply in a thread, the engine would show the thread. Those aren't in here, except where nobody can tell.
      neighbours.set(centre, nearest(items, centre).flatMap(({id, far, item}) => (far > 0 && far <= NEIGHBOURS && !isLocked(item) ? [id] : [])))
    },
  }
}

/** The replies are elsewhere, so this is what the server said about them. `newer` are those the room has loaded. */
export const summaryAround = ({thread_summary: summary, timestamp}: TimelineItemView, newer: readonly TimelineItemView[], {unread, mayBeFewer}: Pick<News, 'unread' | 'mayBeFewer'>): ThreadSummary | null => {
  const {num_replies: known = 0, latest_timestamp: latest} = summary ?? {}
  const since = newer.filter(item => item.timestamp > (latest ?? 0))
  const replies = known + since.length
  return replies === 0 ? null : {replies, lastAt: possibleTime(since.at(-1)?.timestamp ?? latest ?? timestamp), unread, mayBeFewer, failed: false, people: [], last: null}
}

const GONE = 'That message isn’t there any more.'
/** Looking elsewhere wouldn't help. */
class Gone extends Error {
  constructor(options?: ErrorOptions) {
    super(GONE, options)
  }
}
const isMissing = (error: unknown) => isRefused(error) || (error instanceof EngineError && error.code === 'failed' && /could not be found/.test(error.message))

interface Where {
  threadIn: ThreadIn
  aroundIn: AroundIn
}
interface Lists {
  usual: (roomId: string) => Timeline
  around: (roomId: string, eventId: string) => Timeline
}

/** The part of `ChatApi.history` that gets to a message. `loadBackTo` is that of a list that goes up to the newest. */
export const createFinding = ({usual, around}: Lists, {threadIn, aroundIn}: Where, loadBackTo: ChatApi['history']['loadBackTo']): Pick<ChatApi['history'], 'find' | 'loadBackTo'> => {
  const idIn = (list: Timeline, eventId: string, place: string | null): string | null => {
    const item = list.items.find(({event_id}) => event_id === eventId)
    if (!item) return null
    if (!isMessage(item) || repliesTo(item) !== null) throw new Gone()
    return place === null ? messageId(item, null) : idAround(item.id, place)
  }
  const inUsual = (roomId: string, eventId: string) => {
    const id = idIn(usual(roomId), eventId, null)
    return id === null ? null : {id, around: null}
  }
  const inAround = async (roomId: string, eventId: string, place: string) => {
    const list = around(roomId, place)
    await list.opened
    const id = idIn(list, eventId, place)
    return id === null ? null : {id, around: place}
  }
  return {
    find: async (roomId, eventId) => {
      const here = aroundIn(roomId)
      if (threadIn(roomId) !== null) return {id: await loadBackTo(roomId, eventId), around: null}
      if (here !== null) {
        const found = await inAround(roomId, eventId, here).catch(error => {
          if (error instanceof Gone) throw error
          return null
        })
        if (found) return found
      }
      await usual(roomId).opened.catch(() => {})
      const loaded = inUsual(roomId, eventId)
      if (loaded) return loaded
      try {
        const found = await inAround(roomId, eventId, eventId)
        if (!found) throw new Gone() // such as a reaction, which no list shows
        // Something else can have loaded it meanwhile.
        return inUsual(roomId, eventId) ?? found
      } catch (error) {
        if (error instanceof Gone) throw error
        if (isMissing(error)) throw new Gone({cause: error})
        // Loading all in between would only ask the server for far more.
        if (!(error instanceof EngineError && error.isUnreachable)) throw error
        console.warn('The messages around that one didn’t load', error)
      }
      // Without a connection, what this device has saved is only in the usual list.
      return {id: await loadBackTo(roomId, eventId), around: null}
    },
    loadBackTo: async (roomId, eventId) => {
      const here = aroundIn(roomId)
      if (here === null) return loadBackTo(roomId, eventId)
      const found = await inAround(roomId, eventId, here)
      if (!found) throw new Gone()
      return found.id
    },
  }
}

/** Nothing counts as read among old messages, and what's new isn't there. */
export const readingAround = (reading: ChatApi['reading'], aroundIn: AroundIn): ChatApi['reading'] => {
  const isAround = (roomId: string) => aroundIn(roomId) !== null
  return {
    ...reading,
    firstUnread: async roomId => (isAround(roomId) ? null : reading.firstUnread(roomId)),
    missed: roomId => (isAround(roomId) ? null : reading.missed(roomId)),
    markRead: async (roomId, upTo) => { if (!isAround(roomId)) await reading.markRead(roomId, upTo) },
  }
}

/** Calls `look` with the first listener, and what that gives after the last one. Only what's on screen listens. */
const whileHeard = (subscribe: ChatApi['subscribe'], look: () => () => void): ChatApi['subscribe'] => {
  const listening = new Set<object>()
  let stop = () => {}
  return listener => {
    const [mine, end] = [{}, subscribe(listener)]
    if (!listening.size) stop = look()
    listening.add(mine)
    return () => {
      end()
      if (listening.delete(mine) && !listening.size) stop()
    }
  }
}

/** Makes the chat objects that show a room around one message. `whole` is only there once all of the chat is. `look` begins
 *  what's to be done while somebody looks there. */
export const createAround = (whole: () => ChatApi, viewOf: (aroundIn: AroundIn) => Pick<ChatApi, 'messages' | 'history' | 'reading'>, look: (roomId: string, eventId: string) => () => void): ChatApi['around'] => {
  const known = new Map<string, ChatApi>()
  const around: ChatApi['around'] = {
    here: null,
    in: (roomId, eventId) => {
      const place = placeAround(roomId, eventId)
      const chat = known.get(place) ?? {
        ...whole(), ...viewOf(id => (id === roomId ? eventId : null)), around: {...around, here: eventId},
        subscribe: whileHeard(whole().subscribe, () => look(roomId, eventId)),
      }
      known.set(place, chat)
      return chat
    },
  }
  return around
}
