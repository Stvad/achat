import type {ChatApi, RoomSummary} from '@/chat/api'
import {isRefused} from '@/chat/core'
import {AGAIN_MS, isTooOften, quietAfter} from '@/chat/trying'
import type {createOwn} from './own'

type Own = Pick<ReturnType<typeof createOwn>, 'isFollowing'> & {ofRooms: Pick<ReturnType<typeof createOwn>['ofRooms'], 'inUse' | 'opened' | 'toTell' | 'told'>}
type Chat = Pick<ChatApi, 'whoHas' | 'live' | 'room'> & {people: Pick<ChatApi['people'], 'me'>; reading: Pick<ChatApi['reading'], 'sharing'>}

/** What the person has on there, by its id: the message with the version that they have, or null for one that's off. */
type OnThere = ReadonlyMap<string, string | null>
/** Synapse lets nobody send faster than that for long, and the person's own messages count for that, too. Within one conversation, `values.ts` sees to it. */
const BETWEEN_MS = 5000
/** So many conversations at most are asked what they know at once. One that hasn't answered for that long (`values.ts`) makes place for others. */
const [MOST_ASKED, ANSWER_MS] = [5, 30_000]
/** What changes in an open conversation was mostly decided on another device. That one tells it, and this only if it doesn't. */
const OTHERS_FIRST_MS = 10_000
/** Two devices of one person that never hear of each other's decisions could take back what the other tells for ever. */
const MOST_TIMES = 3

const isSame = (one: OnThere | null | undefined, other: OnThere) => one?.size === other.size && [...other].every(([id, eventId]) => one.get(id) === eventId)
/** In threads doesn't count: whatever is told is in the conversation itself. */
const hasUnread = ({unreadInRoom, quietNews, newOnlyInThreads}: RoomSummary) => unreadInRoom > 0 || (quietNews && !newOnlyInThreads)

/**
 * Tells each conversation which of its extensions the person has on, and in which version (docs/decisions/0036-who-has-an-extension-on.md). Of their own it says nothing.
 *
 * It does so once they've decided something there on this device, which is kept until it's told (`toTell`). For those who let others see what they've read, it also looks after
 * each conversation that was opened since achat started: it tells what was on before, and corrects what another device of theirs told that isn't so any more, or never told. It
 * tells only what the conversation doesn't know yet.
 *
 * It waits until nothing there is unread: to the others, whatever somebody sends looks as if they had read all before it. One conversation comes after the other.
 */
export const createTelling = (own: Own, chat: Chat) => {
  /** Conversations that were opened: what was on when this last looked, how often it may still tell that, and from when on. `from` is null while the conversation knows it. */
  const followed = new Map<string, {on: OnThere; left: number; from: number | null}>()
  /** What couldn't be told, how often, and when it's tried again. It may have got there all the same. */
  const tries = new Map<string, {on: OnThere; failed: number; next: number}>()
  /** When each was asked that doesn't say yet what it knows. */
  const askedAt = new Map<string, number>()
  let [isBusy, isOver, wasLive] = [false, false, false]
  /** Until then, nothing goes to another conversation than the last one. */
  let [last, othersFrom, quietUntil] = ['', 0, 0]
  let timer: ReturnType<typeof setTimeout> | undefined

  const mayTellIn = (roomId: string) => {
    const room = chat.room(roomId)
    return !!room && !room.invited && !room.replaced && !hasUnread(room)
  }
  /** Null while that isn't known. */
  const isKnownThere = (roomId: string, on: OnThere): boolean | null => {
    const said = chat.whoHas.in(roomId)
    const mine = said?.get(chat.people.me)
    return said && [...on].every(([id, eventId]) => (mine?.get(id) ?? null) === eventId)
  }
  const follow = (inUse: ReturnType<Own['ofRooms']['inUse']>) => {
    const [opened, {reading}] = [own.ofRooms.opened(), chat.reading.sharing()]
    for (const [roomId, on] of inUse) {
      const before = followed.get(roomId)
      // Whoever reads in private mustn't be seen to open a chat.
      if (on && opened.has(roomId) && !isSame(before?.on, on)) followed.set(roomId, {on, left: reading ? MOST_TIMES : 0, from: before ? Date.now() + OTHERS_FIRST_MS : 0})
    }
  }
  const done = (roomId: string) => {
    const there = followed.get(roomId)
    if (there) there.from = null
    tries.delete(roomId)
    if (own.ofRooms.toTell().includes(roomId)) own.ofRooms.told(roomId)
  }
  const tell = async (roomId: string, on: OnThere) => {
    isBusy = true
    last = roomId
    const there = followed.get(roomId)
    // Asked again at the end: they can begin to read in private meanwhile, and then only what they've decided here goes out.
    const mayStill = () => mayTellIn(roomId) && (own.ofRooms.toTell().includes(roomId) || chat.reading.sharing().reading)
    try {
      await chat.whoHas.tell(roomId, new Map([...on].flatMap(([id, eventId]) => (eventId ? [[id, eventId]] : []))), mayStill)
      if (isOver) return
      tries.delete(roomId)
      if (there) there.left--
      // Or they've decided something else meanwhile, or something came that's unread. What there's no room for (`values.ts`) isn't tried again.
      if (isSame(own.ofRooms.inUse().get(roomId), on) && (isKnownThere(roomId, on) || mayStill())) done(roomId)
    } catch (error) {
      if (isOver || !mayStill()) return
      console.warn('A conversation couldn’t be told which extensions are on', error)
      const now = Date.now()
      quietUntil = now + quietAfter(error)
      const before = tries.get(roomId)
      const failed = before && isSame(before.on, on) ? before.failed : 0
      if (!isTooOften(error)) tries.set(roomId, {on, failed: failed + 1, next: now + (isRefused(error) ? Infinity : AGAIN_MS[failed] ?? Infinity)})
    } finally {
      isBusy = false
      othersFrom = Date.now() + BETWEEN_MS
    }
    look()
  }
  const look = () => {
    if (isOver) return
    const inUse = own.ofRooms.inUse()
    follow(inUse)
    const isLive = own.isFollowing() && chat.live()
    if (isLive && !wasLive) for (const each of tries.values()) if (Number.isFinite(each.next)) each.next = 0
    wasLive = isLive
    if (!isLive) return
    clearTimeout(timer)
    const now = Date.now()
    const asking = [...askedAt.values()].filter(at => at + ANSWER_MS > now)
    let [next, asked] = [Infinity, asking.length]
    const decided = new Set(own.ofRooms.toTell())
    for (const [roomId, on] of inUse) {
      if (isBusy) return // it looks again once that's done. What's done here can also call this
      const there = chat.reading.sharing().reading && followed.get(roomId)
      if (!on || !(decided.has(roomId) || (there && there.left > 0)) || !mayTellIn(roomId)) continue
      if (asked >= MOST_ASKED && !askedAt.has(roomId)) {
        next = Math.min(next, Math.min(now, ...asking) + ANSWER_MS)
        continue
      }
      const [isKnown, before] = [isKnownThere(roomId, on), tries.get(roomId)]
      if (isKnown === null) {
        if (!askedAt.has(roomId)) {
          askedAt.set(roomId, now)
          asked++
        }
        continue // once it's known, this is called again
      }
      askedAt.delete(roomId)
      if (isKnown && !before) {
        done(roomId)
        continue
      }
      if (there) there.from ??= now + OTHERS_FIRST_MS
      const from = Math.max(quietUntil, roomId === last ? 0 : othersFrom, before && isSame(before.on, on) ? before.next : 0, decided.has(roomId) ? 0 : there && there.from || 0)
      if (from <= now) void tell(roomId, on)
      else next = Math.min(next, from)
    }
    if (Number.isFinite(next)) timer = setTimeout(look, next - now)
  }

  return {
    look,
    end: () => {
      isOver = true
      clearTimeout(timer)
    },
  }
}
