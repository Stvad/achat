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
/** So many conversations at most are asked what they know at once. */
const MOST_ASKED = 5

const isSame = (one: OnThere | null | undefined, other: OnThere) => one?.size === other.size && [...other].every(([id, eventId]) => one.get(id) === eventId)
/** In threads doesn't count: whatever is told is in the conversation itself. */
const hasUnread = ({unreadInRoom, quietNews, newOnlyInThreads}: RoomSummary) => unreadInRoom > 0 || (quietNews && !newOnlyInThreads)

/**
 * Tells each conversation which of its extensions the person has on, and in which version (docs/decisions/0036-who-has-an-extension-on.md). Of their own it says nothing.
 *
 * It does so once they've decided something there on this device, which is kept until it's told (`toTell`). For those who let others see what they've read, it also looks when a
 * conversation is opened for the first time since achat started, and when what's on there changes while it's open. It tells only what the conversation doesn't know yet, or all
 * devices of a person would tell it. They go by the same list, so if one of them tells something old, it tells the newer once it hears of that.
 *
 * It waits until nothing there is unread: to the others, whatever somebody sends looks as if they had read all before it. One conversation comes after the other.
 */
export const createTelling = (own: Own, chat: Chat) => {
  /** By the conversation, once it was opened: what was on when this last looked. */
  const seen = new Map<string, OnThere>()
  const news = new Set<string>()
  /** What couldn't be told, how often, and when it's tried again. It may have got there all the same. */
  const tries = new Map<string, {on: OnThere; failed: number; next: number}>()
  let [isBusy, isOver, wasLive] = [false, false, false]
  /** Until then, nothing goes to another conversation than the last one. */
  let [last, othersFrom, quietUntil] = ['', 0, 0]
  let timer: ReturnType<typeof setTimeout> | undefined

  const note = (inUse: ReturnType<Own['ofRooms']['inUse']>) => {
    const opened = own.ofRooms.opened()
    for (const [roomId, on] of inUse) {
      if (!on || !opened.has(roomId) || isSame(seen.get(roomId), on)) continue
      seen.set(roomId, on)
      // Whoever reads in private mustn't be seen to open a chat.
      if (chat.reading.sharing().reading) news.add(roomId)
    }
  }
  const done = (roomId: string) => {
    news.delete(roomId)
    tries.delete(roomId)
    if (own.ofRooms.toTell().includes(roomId)) own.ofRooms.told(roomId)
  }
  const tell = async (roomId: string, on: OnThere) => {
    isBusy = true
    last = roomId
    try {
      await chat.whoHas.tell(roomId, new Map([...on].flatMap(([id, eventId]) => (eventId ? [[id, eventId]] : []))))
      if (isOver) return
      tries.delete(roomId)
      if (isSame(own.ofRooms.inUse().get(roomId), on)) done(roomId) // or they've decided something else meanwhile
    } catch (error) {
      if (isOver) return
      console.warn('A conversation couldn’t be told which extensions are on', error)
      const now = Date.now()
      quietUntil = now + quietAfter(error)
      const failed = tries.get(roomId)?.failed ?? 0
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
    note(inUse)
    const isLive = own.isFollowing() && chat.live()
    if (isLive && !wasLive) for (const each of tries.values()) if (Number.isFinite(each.next)) each.next = 0
    wasLive = isLive
    if (!isLive) return
    clearTimeout(timer)
    const now = Date.now()
    let [next, asked] = [Infinity, 0]
    const decided = new Set(own.ofRooms.toTell())
    for (const [roomId, on] of inUse) {
      if (isBusy) return // it looks again once that's done. What's done here can also call this
      if (!on || !(decided.has(roomId) || (news.has(roomId) && chat.reading.sharing().reading))) continue
      const room = chat.room(roomId)
      if (!room || room.invited || room.replaced || hasUnread(room)) continue
      const before = tries.get(roomId)
      const from = Math.max(quietUntil, roomId === last ? 0 : othersFrom, before && isSame(before.on, on) ? before.next : 0)
      if (from > now) {
        next = Math.min(next, from)
        continue
      }
      if (asked === MOST_ASKED) continue
      const said = chat.whoHas.in(roomId)
      if (!said) {
        asked++ // once it's known, this is called again
        continue
      }
      const mine = said.get(chat.people.me)
      if (!before && [...on].every(([id, eventId]) => (mine?.get(id) ?? null) === eventId)) done(roomId)
      else void tell(roomId, on)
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
