import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData} from './context'
import type {Scroller} from './keepPlace'
import {allUnread, isSent, isTooFarBack, look, NOTHING_SEEN, readable, readBefore, type ReadTo, type Seen} from './seen'
import {rowsAt, TOP_GAP_PX} from './steadyScroll'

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

/** Follows what somebody hasn't seen yet: what's below, and mentions of them. Only while it's `ready`, so that nothing counts
 *  that nobody looks at. Call `update` when they scroll. `isKnown` is false until the server has said how far they've read, and
 *  `heldAt` changes with the message that nothing counts as read from. */
export const useSeen = (roomId: string, scroller: Scroller, messages: readonly Message[], ready: boolean) => {
  const chat = useChat()
  const [tracker] = useState(createTracker)
  const [isLost, setIsLost] = useState(false)
  const [heldAt, setHeldAt] = useState<string | null>(null)
  const update = () => {
    setIsLost(isTooFarBack(messages, tracker.get()))
    setHeldAt(messages[readable(messages, tracker.get())]?.eventId ?? null)
    if (!ready || document.visibilityState !== 'visible') return
    const rows = shownIn(scroller.current!, messages)
    if (rows) tracker.set(look(messages, tracker.get(), ...rows))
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

  const [isKnown, setIsKnown] = useState(false)
  const {here} = chat.threads
  // Reading on another device changes the count, unless as much has come meanwhile.
  const unread = useChatData(c => (here === null ? c.room(roomId)?.unreadInRoom : c.threads.unread(roomId, here)) ?? 0, [roomId, here])
  const newest = messages.findLast(isSent)?.eventId
  useEffect(() => {
    if (!ready) return
    let stale = false
    const learn = (read: ReadTo | null) => {
      if (read) tracker.set({...tracker.get(), read})
      setIsKnown(true)
    }
    chat.reading.firstUnread(roomId).then(from => { if (!stale) learn(readBefore(chat.messages(roomId), from)) }, () => {
      if (stale) return
      const [now, seen] = [chat.messages(roomId), tracker.get()]
      // What was known goes on being right, or too careful. If it's before all that's here, all of that is unread. If it was
      // never known, the conversation has opened as if there was nothing unread, and this does the same.
      learn(!seen.read ? readBefore(now, null) : isTooFarBack(now, seen) ? allUnread(now) : null)
    })
    return () => { stale = true }
  }, [chat, roomId, tracker, ready, unread, newest, isLost])
  return {tracker, update, isKnown, heldAt}
}
