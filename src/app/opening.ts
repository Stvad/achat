import {useCallback, useEffect, useLayoutEffect, useState, type RefObject} from 'react'
import {useChat, useChatData} from './context'
import type {useSteadyScroll} from './steadyScroll'

/** How long someone may look at an empty screen. */
export const PATIENCE_MS = 4000
/** For a message to be drawn, once it's loaded. */
export const LANDING_MS = 1000

interface Opening {
  /** Once true it stays so, or the conversation would vanish in front of somebody. */
  showing: boolean
  searching: boolean
  unreadFrom: string | null
  /** Whether everything above what's on screen is known to have been read. */
  sure: boolean
  /** Whether the view is still to go to the first unread message, is where it should be, or stays because
   *  the person has done something. */
  view: 'ahead' | 'there' | 'theirs'
}
const SEARCHING: Opening = {showing: false, searching: true, unreadFrom: null, sure: false, view: 'there'}
const DONE: Opening = {showing: true, searching: false, unreadFrom: null, sure: true, view: 'theirs'}

const TOUCHES = ['pointerdown', 'wheel', 'keydown', 'input'] as const // dictating is only `input`
/** Tells when the person does something, anywhere on the page: they may be writing, or following a quote from
 *  the thread beside it. */
export const useTouched = (listens: boolean, tell: () => void) => useEffect(() => {
  if (!listens) return
  TOUCHES.forEach(type => addEventListener(type, tell, {capture: true, passive: true}))
  return () => TOUCHES.forEach(type => removeEventListener(type, tell, {capture: true}))
}, [listens, tell])

const isInView = (row: Element, scroller: Element) => {
  const [{top, bottom}, frame] = [row.getBoundingClientRect(), scroller.getBoundingClientRect()]
  return top >= frame.top && bottom <= frame.bottom
}

/**
 * Finds the first unread message when the room opens, and goes there. After a while, or once the
 * server refuses, it shows the end instead, and still goes there when it's found, unless the person has
 * done anything by then: that only draws the line. What was missed while achat was closed or offline can
 * arrive after the room has opened (`behind`), and then it searches again.
 *
 * `sure` is false until that's settled, and after giving up a lost place (`doubt`): nothing counts as read
 * then until the person does something in the conversation (`vouch`).
 * `ahead` is true while the view is still to go to `unreadFrom`, which has to be drawn for that.
 * `jumping` skips the search, unless the message can't be found.
 */
export const useOpening = (roomId: string, scroller: RefObject<HTMLElement | null>, messages: unknown,
  {goTo, atBottom}: Pick<ReturnType<typeof useSteadyScroll>, 'goTo' | 'atBottom'>, {jumping, failed}: {jumping: boolean; failed: boolean}) => {
  const chat = useChat()
  const [missed] = useState(() => chat.reading.missed(roomId))
  const [behind, setBehind] = useState(missed !== null)
  const [{showing, searching, unreadFrom, sure, view}, setOpening] = useState(jumping ? DONE : SEARCHING)
  const change = useCallback((part: Partial<Opening>) => setOpening(now => ({...now, ...part})), [])

  useEffect(() => {
    let stale = false
    missed?.catch(() => true).then(arrived => {
      if (stale) return
      setBehind(false)
      // What was seen before says nothing about messages that came only then. Without any, what was found stands:
      // another search would begin after what has just been read.
      if (arrived) change({searching: true, sure: false})
    })
    return () => { stale = true }
  }, [missed, change])

  useEffect(() => {
    if (!searching) return
    let stale = false
    chat.reading.firstUnread(roomId).then(id => {
      if (stale) return
      if (id === null) change({showing: true, searching: false, unreadFrom: null, sure: true})
      else setOpening(now => ({...now, searching: false, unreadFrom: id, view: now.view === 'theirs' ? 'theirs' : 'ahead'}))
    }, () => !stale && change({showing: true, searching: behind})) // it can work once there's a connection
    return () => { stale = true }
    // Also again if it isn't done when the news has come: it began with what had been read before.
  }, [chat, roomId, searching, behind, change])
  useEffect(() => {
    if (showing) return
    const timer = setTimeout(() => change({showing: true}), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [showing, change])

  const isHeldUp = useChatData(c => c.history.isHeldUp(roomId), [roomId])
  useEffect(() => { if (searching && isHeldUp) change({showing: true}) }, [searching, isHeldUp, change])

  const [forJump, setForJump] = useState(jumping)
  useEffect(() => {
    if (!forJump || jumping) return
    setForJump(false)
    if (failed) setOpening(SEARCHING)
  }, [forJump, jumping, failed])

  const mayGo = view === 'ahead' || (view === 'there' && (searching || behind))
  useTouched(showing && mayGo, useCallback(() => change({view: 'theirs'}), [change]))

  useLayoutEffect(() => {
    const row = unreadFrom && view !== 'there' && scroller.current!.querySelector<HTMLElement>('.unread-line')
    if (!row) return
    if (view === 'ahead' && (atBottom.current || !showing)) {
      goTo(row, 'top')
      return change({showing: true, sure: true, view: 'there'})
    }
    if (view === 'ahead') change({view: 'there'}) // at the line already, or moved without a touch, as by a screen reader
    if (!sure && isInView(row, scroller.current!)) change({sure: true})
  }, [scroller, unreadFrom, sure, view, showing, messages, goTo, atBottom, change])
  useEffect(() => {
    if (!unreadFrom || view !== 'ahead') return
    const timer = setTimeout(() => change({showing: true, view: 'there'}), LANDING_MS) // It was deleted just then.
    return () => clearTimeout(timer)
  }, [unreadFrom, view, change])

  return {
    showing, unreadFrom, ahead: view === 'ahead', sure: sure && !behind,
    doubt: useCallback(() => setOpening({...DONE, sure: false}), []),
    vouch: useCallback(() => setOpening(now => (now.sure || !now.showing ? now : {...now, sure: true})), []),
    clear: useCallback(() => setOpening(DONE), []),
  }
}
