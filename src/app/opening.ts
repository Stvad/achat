import {useCallback, useEffect, useLayoutEffect, useState, type RefObject} from 'react'
import {useChat} from './context'
import type {useSteadyScroll} from './steadyScroll'

/** How long someone may look at an empty screen. */
export const PATIENCE_MS = 4000
/** For a message to be drawn, once it's loaded. */
export const LANDING_MS = 1000

interface Opening {
  /** Once true it stays so, or the conversation would vanish in front of somebody. */
  showing: boolean
  /** Goes on after showing the end instead. */
  searching: boolean
  /** Whether there may be messages that haven't arrived yet, because achat was closed or offline. */
  behind: boolean
  unreadFrom: string | null
  /** Whether everything above what's on screen is known to have been read. */
  sure: boolean
  /** Whether the person has done anything since it shows. Then the view stays where it is. */
  touched: boolean
  /** Whether the view has gone to the first unread message. */
  landed: boolean
}
const SEARCHING = {showing: false, searching: true, unreadFrom: null, sure: false, touched: false, landed: false}
const DONE = {showing: true, searching: false, unreadFrom: null, sure: true, touched: false, landed: true}

const TOUCHES = ['pointerdown', 'wheel', 'keydown'] as const

/**
 * Finds the first unread message once, when the room opens, and goes there. After a while it shows the
 * end instead, and still goes there when it's found, unless the person has done anything by then: that
 * only draws the line. What was missed while achat was closed can arrive after the room has opened. So
 * it searches again then, and `sure` is false before.
 *
 * `sure` is also false until the message is found, and after giving up a lost place (`doubt`): nothing
 * counts as read then until the person does something in the conversation (`vouch`).
 * `jumping` skips the search, unless the message can't be found.
 */
export const useOpening = (roomId: string, scroller: RefObject<HTMLElement | null>, messages: unknown,
  {goTo, atBottom}: Pick<ReturnType<typeof useSteadyScroll>, 'goTo' | 'atBottom'>, {jumping, failed}: {jumping: boolean; failed: boolean}) => {
  const chat = useChat()
  const [missed] = useState(() => chat.reading.missed(roomId))
  const [{showing, searching, behind, unreadFrom, sure, touched, landed}, setOpening] = useState<Opening>({...(jumping ? DONE : SEARCHING), behind: missed !== null})
  const change = useCallback((part: Partial<Opening>) => setOpening(now => ({...now, ...part})), [])

  useEffect(() => {
    let stale = false
    missed?.then(arrived => {
      if (stale) return
      // What they did before says nothing about messages that came below it only then.
      change({behind: false, ...(arrived && {landed: false, ...(atBottom.current && {sure: false})})})
    }, () => !stale && change({behind: false, sure: false}))
    return () => { stale = true }
  }, [missed, atBottom, change])

  useEffect(() => {
    if (!searching) return
    let stale = false
    const timer = setTimeout(() => change({showing: true}), PATIENCE_MS)
    chat.reading.firstUnread(roomId).then(id => {
      if (stale) return
      if (id !== null) change({searching: behind, unreadFrom: id})
      else setOpening(now => (behind ? {...now, showing: true} : {...now, ...DONE, unreadFrom: now.unreadFrom}))
    }, () => !stale && change({searching: behind, showing: true}))
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [chat, roomId, searching, behind, change])

  const [forJump, setForJump] = useState(jumping)
  useEffect(() => {
    if (!forJump || jumping) return
    setForJump(false)
    if (failed) change(SEARCHING)
  }, [forJump, jumping, failed, change])

  // Anywhere on the page: they may be writing, or following a quote from the thread beside it.
  const mayGo = (searching || !landed) && !touched
  useEffect(() => {
    if (!showing || !mayGo) return
    const touch = () => change({touched: true})
    TOUCHES.forEach(type => addEventListener(type, touch, {capture: true, passive: true}))
    return () => TOUCHES.forEach(type => removeEventListener(type, touch, {capture: true}))
  }, [showing, mayGo, change])

  useLayoutEffect(() => {
    const row = unreadFrom && !landed && !touched && scroller.current!.querySelector<HTMLElement>('.unread-line')
    if (!row) return
    if (showing && !atBottom.current) return change({landed: true}) // at the line already, or moved without a touch, as by a screen reader
    goTo(row, 'top')
    change({showing: true, landed: true, sure: true})
  }, [scroller, unreadFrom, touched, landed, showing, messages, goTo, atBottom, change])
  useEffect(() => {
    if (!unreadFrom || landed) return
    const timer = setTimeout(() => change({showing: true, landed: true}), LANDING_MS) // It was deleted just then.
    return () => clearTimeout(timer)
  }, [unreadFrom, landed, change])

  return {
    showing, unreadFrom, sure: sure && !behind,
    doubt: useCallback(() => change({...DONE, sure: false}), [change]),
    vouch: useCallback(() => setOpening(now => (now.sure || !now.showing ? now : {...now, sure: true})), []),
    clear: useCallback(() => change(DONE), [change]),
  }
}
