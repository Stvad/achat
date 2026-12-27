import {useCallback, useLayoutEffect, useMemo, useRef, useState} from 'react'
import type {Message} from '@/chat/api'

type Known = Pick<Message, 'id' | 'eventId'>

/** Far more than fit on a screen, so that scrolling up a little finds them there. */
export const AT_FIRST = 60
const MORE = 60
/** Enough for a message to be anywhere on the screen. */
const BEFORE_IT = 30

/** To draw from so many messages before this one on. */
export interface Wish {
  /** Its `id` or `eventId`. */
  id: string
  before: number
}

/** Where to begin drawing. Never later than what's `drawn` already, or what someone reads could vanish. */
export const beginningOf = (all: readonly Known[], drawn: readonly Known[], wishes: readonly (Wish | null)[]): number => {
  const ids = new Set(drawn.map(({id}) => id))
  const known = all.findIndex(({id}) => ids.has(id)) // the first may have been deleted
  const wished = wishes.filter(wish => wish !== null).map(wish => {
    const at = all.findIndex(({id, eventId}) => id === wish.id || eventId === wish.id)
    return at < 0 ? Infinity : at - wish.before
  })
  return Math.max(0, Math.min(all.length - AT_FIRST, known < 0 ? Infinity : known, ...wished))
}

/** The newest of a conversation's messages, as far back as anyone has looked since it was opened. A phone takes
 *  seconds to draw some thousand. */
export const useDrawnPart = (all: readonly Message[]) => {
  const drawn = useRef<readonly Message[]>([])
  // Two, because the message that someone wants to go to may show up only after more was drawn.
  const [target, setTarget] = useState<Wish | null>(null)
  const [more, setMore] = useState<Wish | null>(null)
  const beginning = useMemo(() => beginningOf(all, drawn.current, [target, more]), [all, target, more])
  const part = useMemo(() => (beginning === 0 ? all : all.slice(beginning)), [all, beginning])
  useLayoutEffect(() => {
    const before = new Set(drawn.current.map(({id}) => id))
    drawn.current = part
    if (before.size === 0 || part.some(({id}) => before.has(id))) return
    // The list has started anew. An old wish would draw everything up to there again, once that's loaded. One for
    // something in this list is drawn by now.
    setMore(null)
    setTarget(null)
  }, [part])
  const [rest, setRest] = useState<readonly Message[]>([])
  const isSame = rest.length === beginning && rest.every((message, i) => message === all[i])
  // So that a new message doesn't go through thousands of others.
  if (!isSame) setRest(all.slice(0, beginning))
  return {
    part, rest,
    /** Those that haven't been loaded yet too, once they are. */
    drawMore: useCallback(() => {
      const [first] = drawn.current
      if (first) setMore({id: first.id, before: MORE})
    }, []),
    /** Takes a message's `id` or `eventId`. */
    drawBackTo: useCallback((id: string) => setTarget({id, before: BEFORE_IT}), []),
  }
}
