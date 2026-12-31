import {useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData} from './context'
import {allUnread, isKnownIn, isSent, isTooFarBack, look, NOTHING_SEEN, readable, readBefore, type ReadTo, type Seen} from './seen'
import {ASK_AGAIN_MS} from './opening'
import {rowsAt, TOP_GAP_PX, type Scroller} from './steadyScroll'

/** The first and the last message on the screen. Half of one has to be there, or of a long one, half of
 *  what's there after a jump to it. */
const shownIn = (scroller: Element, messages: readonly Message[]): [number, number] | null => {
  const frame = scroller.getBoundingClientRect()
  const {rows, first} = rowsAt(scroller, frame.top)
  const cutOff = rowsAt(scroller, frame.bottom).first
  const isShown = (row: number) => {
    const {top, bottom, height} = rows.item(row)?.getBoundingClientRect() ?? {top: 0, bottom: 0, height: Infinity}
    return Math.min(bottom, frame.bottom) - Math.max(top, frame.top) >= Math.min(height, frame.height - TOP_GAP_PX) / 2
  }
  const [from, to] = [isShown(first) ? first : first + 1, isShown(cutOff) ? cutOff : cutOff - 1].map(row => {
    const id = rows.item(row)?.dataset.id
    return id === undefined ? -1 : messages.findLastIndex(message => message.id === id)
  })
  return from < 0 || to < from ? null : [from, to]
}

/** Not part of what's drawn: it changes with nearly every bit of scrolling, and only the buttons show it. */
const createTracker = () => {
  let now = NOTHING_SEEN
  const listeners = new Set<() => void>()
  return {
    get: () => now,
    set: (next: Seen) => {
      if (next === now) return
      now = next
      listeners.forEach(listener => listener())
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
export type SeenTracker = ReturnType<typeof createTracker>

/** How long it's asked again how far was read, once there's a connection. After that, nobody can say. */
export const GIVE_UP_MS = 10_000

/** Follows what somebody hasn't seen yet: what's below, and mentions of them. What's on the screen counts as seen only while it's
 *  `ready`, so that nothing counts that nobody looks at. A list that has started over is drawn once before the view leaves it
 *  again, and only `isPlaceLost` knows of that. How far was read is asked as soon as it `mayAsk`, because the buttons
 *  say it before anything counts. Call `update` when they scroll. `heldAt` is the first message that can't count as read, and
 *  `unreadFrom` the first unread one that the conversation opened at, if that `isCurrent`. With
 *  another `search`, nothing holds any more that was known about how far they've read. `marks` counts how often it was marked as
 *  unread, and `leaps` how often the view was sent somewhere: what's in between, nobody has passed. */
export const useSeen = (roomId: string, scroller: Scroller, messages: readonly Message[], {ready, isPlaceLost, leaps, mayAsk, unreadFrom, isCurrent, search, marks}: {ready: boolean; isPlaceLost: () => boolean; leaps: RefObject<number>; mayAsk: boolean; unreadFrom: string | null; isCurrent: boolean; search: string; marks: number}) => {
  const chat = useChat()
  const [tracker] = useState(createTracker)
  const [isLost, setIsLost] = useState(false)
  const [heldAt, setHeldAt] = useState<string | null>(null)
  /** What was on the screen before, by the server's ids. */
  const last = useRef<{leaps: number; ids: readonly string[]} | null>(null)
  /** What lies between that and these rows, if somebody scrolled there. */
  const wayTo = ([first, end]: [number, number]): [number, number] => {
    const from = last.current?.leaps === leaps.current ? last.current.ids.map(id => messages.findIndex(({eventId}) => eventId === id)).filter(i => i >= 0) : []
    last.current = {leaps: leaps.current, ids: messages.slice(first, end + 1).flatMap(({eventId}) => eventId ?? [])}
    return [Math.min(first, ...from), Math.max(end, ...from)]
  }
  const update = () => {
    setIsLost(isTooFarBack(messages, tracker.get()))
    setHeldAt(messages[readable(messages, tracker.get())]?.eventId ?? null)
    if (!ready || isPlaceLost() || document.visibilityState !== 'visible') return
    const rows = shownIn(scroller.current!, messages)
    if (rows) tracker.set(look(messages, tracker.get(), ...rows, wayTo(rows)))
  }
  const latest = useRef(update)
  // Each time it's drawn: the view may have been moved.
  useLayoutEffect(() => {
    latest.current = update
    update()
  })
  useEffect(() => {
    const onChange = () => latest.current()
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])

  const {here} = chat.threads
  // Reading on another device changes the count, unless as much has come meanwhile (`isHeld`).
  const unread = useChatData(c => (here === null ? c.room(roomId)?.unreadInRoom : c.threads.unread(roomId, here)) ?? 0, [roomId, here])
  const newest = messages.findLast(isSent)?.eventId
  /** Another device can have read the mention that holds something back, and then nothing else has to change here. */
  const isHeld = mayAsk && heldAt !== null
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (!isHeld) return
    const timer = setInterval(() => { if (document.visibilityState === 'visible') setTurn(now => now + 1) }, ASK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [isHeld])
  /** What `position` said before the last answer. */
  const answeredFor = useRef<string | null>(null)
  /** What was here when it was asked for the first time. */
  const atFirst = useRef<readonly Message[] | null>(null)
  /** Since when nobody can say, though there's a connection. Without one, nothing that's held back could be told either. */
  const refusedSince = useRef<number | null>(null)
  // Something can have come above what was unread before, or have been marked as unread there.
  useLayoutEffect(() => {
    refusedSince.current = null
    tracker.set({...tracker.get(), read: null})
  }, [tracker, search])
  // What was on the screen before the mark isn't read again by that.
  useLayoutEffect(() => {
    last.current = null
    tracker.set({...tracker.get(), passed: NOTHING_SEEN.passed, doneTo: null})
  }, [tracker, marks])
  useEffect(() => {
    if (!mayAsk) return
    let stale = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const learn = (read: ReadTo | null) => {
      if (read) tracker.set({...tracker.get(), read})
      latest.current() // what this lets go is told at once, because they may leave
    }
    // An answer is about the time of the question. What has come since is unread, though nothing asks again as long as the
    // position stays the same.
    const ask = async () => {
      const before = chat.messages(roomId)
      atFirst.current ??= before
      const position = await chat.reading.position(roomId).catch(() => null)
      if (stale) return
      const [now, seen] = [chat.messages(roomId), tracker.get()]
      const isStillTrue = position !== null && position === answeredFor.current && isKnownIn(now, seen)
      if (isStillTrue) return
      await chat.reading.firstUnread(roomId).then(from => {
        if (stale) return
        const read = readBefore(from === null ? before : chat.messages(roomId), from)
        refusedSince.current = null
        answeredFor.current = read && position
        learn(read)
      }, refused)
    }
    const refused = () => {
      if (stale) return
      answeredFor.current = null
      const [now, seen] = [chat.messages(roomId), tracker.get()]
      refusedSince.current = chat.live() ? refusedSince.current ?? Date.now() : null
      const isOver = refusedSince.current !== null && Date.now() - refusedSince.current >= GIVE_UP_MS
      if (!isOver) timer = setTimeout(() => void ask(), ASK_AGAIN_MS)
      // What was known goes on being right, or too careful, also what the conversation opened at.
      if (!seen.read) learn(unreadFrom !== null && (isCurrent || isOver) ? readBefore(now, unreadFrom) : isOver ? readBefore(atFirst.current!, null) : null)
      // If it's before all that's here, all of that is unread.
      else if (isOver && isTooFarBack(now, seen)) learn(allUnread(now))
    }
    // Where it opened is known already. Somebody can go to the end and leave before there's an answer.
    if (!tracker.get().read && unreadFrom !== null && isCurrent) learn(readBefore(chat.messages(roomId), unreadFrom))
    void ask()
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [chat, roomId, tracker, mayAsk, unreadFrom, isCurrent, search, unread, newest, isLost, turn])
  /** They went to the end, or wrote something. */
  const finish = useCallback(() => {
    tracker.set({...tracker.get(), doneTo: chat.messages(roomId).findLast(isSent) ?? null})
    latest.current()
  }, [chat, roomId, tracker])
  return {tracker, update, finish, heldAt}
}
