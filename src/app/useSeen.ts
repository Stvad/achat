import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import type {Message} from '@/chat/api'
import type {Scroller} from './keepPlace'
import {beginAt, look, unseenIn, type Seen} from './seen'
import {rowsAt} from './steadyScroll'

const NOTHING = {below: [], mentions: []}

/** The first and the last message on the screen. One that reaches below it counts too if it begins in the upper half: it can be
 *  longer than the screen. */
const shownIn = (scroller: Element, messages: readonly Message[]): [number, number] | null => {
  const {top, bottom} = scroller.getBoundingClientRect()
  const {rows, first} = rowsAt(scroller, top)
  const cutOff = rowsAt(scroller, bottom).first
  const next = rows.item(cutOff)
  const last = next && next.getBoundingClientRect().top < (top + bottom) / 2 ? cutOff : cutOff - 1
  const [from, to] = [first, last].map(row => {
    const id = rows.item(row)?.dataset.id
    return id === undefined ? -1 : messages.findLastIndex(message => message.id === id)
  })
  return from < 0 || to < from ? null : [from, to]
}

/** Follows what somebody hasn't seen yet: what's below, and mentions of them. Only while it's `ready`, so that nothing counts
 *  that nobody looks at. Call `update` when they scroll. */
export const useSeen = (scroller: Scroller, messages: readonly Message[], {ready, unreadFrom}: {ready: boolean; unreadFrom: string | null}) => {
  const seen = useRef<{from: string | null; now: Seen} | null>(null)
  const [shown, setShown] = useState<Seen | null>(null)
  const latest = useRef(messages)
  const update = useCallback(() => {
    if (!ready || document.visibilityState !== 'visible') return
    const all = latest.current
    // It can be found late, or anew when something was missing.
    if (!seen.current || (unreadFrom !== null && unreadFrom !== seen.current.from)) seen.current = {from: unreadFrom, now: beginAt(all, unreadFrom, seen.current?.now.passed)}
    const rows = shownIn(scroller.current!, all)
    if (rows) seen.current.now = look(all, seen.current.now, ...rows)
    setShown(seen.current.now)
  }, [scroller, ready, unreadFrom])
  // Each time it's drawn: the view may have been moved.
  useLayoutEffect(() => {
    latest.current = messages
    update()
  })
  useEffect(() => {
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [update])
  return {
    ...useMemo(() => (shown ? unseenIn(messages, shown) : NOTHING), [messages, shown]), update,
    /** The first mention that they went past without seeing it, at this moment. */
    firstPassed: useCallback(() => {
      const passed = seen.current?.now.passed
      return passed?.length ? latest.current.find(({eventId}) => eventId !== null && passed.includes(eventId)) ?? null : null
    }, []),
  }
}
