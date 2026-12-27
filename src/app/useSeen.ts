import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import type {Message} from '@/chat/api'
import {useChat, useChatData} from './context'
import type {Scroller} from './keepPlace'
import {beginAt, look, readable, type Seen} from './seen'
import {rowsAt} from './steadyScroll'

/** The first and the last message on the screen. Half of one has to be there, or half a screen of a long one. */
const shownIn = (scroller: Element, messages: readonly Message[]): [number, number] | null => {
  const frame = scroller.getBoundingClientRect()
  const {rows, first} = rowsAt(scroller, frame.top)
  const cutOff = rowsAt(scroller, frame.bottom).first
  const isShown = (row: number) => {
    const {top, bottom, height} = rows.item(row)?.getBoundingClientRect() ?? {top: 0, bottom: 0, height: Infinity}
    return Math.min(bottom, frame.bottom) - Math.max(top, frame.top) >= Math.min(height, frame.height) / 2
  }
  const [from, to] = [isShown(first) ? first : first + 1, isShown(cutOff) ? cutOff : cutOff - 1].map(row => {
    const id = rows.item(row)?.dataset.id
    return id === undefined ? -1 : messages.findLastIndex(message => message.id === id)
  })
  return from < 0 || to < from ? null : [from, to]
}

/** Not part of what's drawn: it changes with nearly every bit of scrolling, and only the buttons show it. */
const createTracker = () => {
  let now: Seen | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => now,
    set: (next: Seen | null) => {
      if (next === now) return
      now = next
      listeners.forEach(listener => listener())
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** How many of these may count as read. */
    readable: (messages: readonly Message[]) => (now ? readable(messages, now) : messages.length),
  }
}
export type SeenTracker = ReturnType<typeof createTracker>

/** Follows what somebody hasn't seen yet: what's below, and mentions of them. Only while it's `ready`, so that nothing counts
 *  that nobody looks at. Call `update` when they scroll. */
export const useSeen = (roomId: string, scroller: Scroller, messages: readonly Message[], {ready, unreadFrom}: {ready: boolean; unreadFrom: string | null}) => {
  const [tracker] = useState(createTracker)
  const from = useRef<string | null>(null)
  const update = () => {
    if (!ready || document.visibilityState !== 'visible') return
    const before = tracker.get()
    // The first unread message can be found late, or anew when something was missing.
    const isNew = unreadFrom !== null && unreadFrom !== from.current
    if (isNew) from.current = unreadFrom
    const seen = !before || isNew ? beginAt(messages, unreadFrom, before?.passed) : before
    const rows = shownIn(scroller.current!, messages)
    tracker.set(rows ? look(messages, seen, ...rows) : seen)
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

  const {here} = useChat().threads
  const unread = useChatData(c => (here === null ? c.room(roomId)?.unreadInRoom : c.threads.unread(roomId, here)) ?? 0, [roomId, here])
  const unreadBefore = useRef(unread)
  useEffect(() => {
    const isOver = unreadBefore.current > 0 && unread === 0
    unreadBefore.current = unread
    // Somebody has said that they've read it all: with “Mark as read”, by writing something, or on another device. achat itself
    // says so only up to a mention that they went past, and that goes on being counted.
    if (isOver && tracker.get()?.passed.length) tracker.set(beginAt(messages, null))
  }, [tracker, unread, messages])
  return {tracker, update}
}

/** Where the unread messages begin in a conversation that opened at a certain message, as from a link. Nothing goes there, so
 *  that isn't known otherwise. `isKnown` is false while somebody still has to find out. */
export const useSkipped = (roomId: string, isJumping: boolean, failed: boolean): {isKnown: boolean; from: string | null} => {
  const chat = useChat()
  const [skipped, setSkipped] = useState({isKnown: !isJumping, from: null as string | null})
  const isLooking = !skipped.isKnown && !isJumping
  useEffect(() => {
    if (!isLooking) return
    if (failed) return setSkipped({isKnown: true, from: null}) // then it opens as usual
    let stale = false
    chat.reading.firstUnread(roomId).catch(() => null).then(from => { if (!stale) setSkipped({isKnown: true, from}) })
    return () => { stale = true }
  }, [chat, roomId, isLooking, failed])
  return skipped
}
