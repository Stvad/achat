import {useCallback, useEffect, useLayoutEffect, useState, type RefObject} from 'react'
import {useChat, useChatData} from './context'
import {STILL_MS} from './still'
import {TOP_GAP_PX, type useSteadyScroll} from './steadyScroll'

/** How long someone may look at an empty screen. */
export const PATIENCE_MS = 4000
/** For a message to be drawn, once it's loaded. */
export const LANDING_MS = STILL_MS + 200
/** When a thread couldn’t be opened. */
export const ASK_AGAIN_MS = 5000

interface Opening {
  /** Once true it stays so, or the conversation would vanish in front of somebody. */
  showing: boolean
  searching: boolean
  unreadFrom: string | null
  /** Whether `unreadFrom` is from the last search. If that failed or isn't done, what was missed can be above it. */
  isCurrent: boolean
  /** Whether everything above what's on screen is known to have been read. */
  sure: boolean
  /** It was marked as unread while it was open, by another device or in the list. Being in sight here doesn't undo that. */
  marked: boolean
  /** Whether the view is still to go to the first unread message (`onward`: from the line it had), is where it
   *  should be, or stays because the person has done something. */
  view: 'ahead' | 'onward' | 'there' | 'theirs'
}
const SEARCHING: Opening = {showing: false, searching: true, unreadFrom: null, isCurrent: false, sure: false, marked: false, view: 'there'}
const DONE: Opening = {showing: true, searching: false, unreadFrom: null, isCurrent: true, sure: true, marked: false, view: 'theirs'}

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

/** The view still stands where it was sent. */
const isAtLine = (scroller: Element) => {
  const line = scroller.querySelector('.unread-line')
  return !!line && Math.abs(line.getBoundingClientRect().top - scroller.getBoundingClientRect().top - TOP_GAP_PX) < 2
}

/**
 * Finds the first unread message when the room opens, and goes there. After a while, or once the
 * server refuses, it shows the end instead, and still goes there when it's found, unless the person has
 * done anything by then: that only draws the line. What was missed while achat was closed or offline can
 * arrive after the room has opened (`behind`), and then it searches again. So it does when it's marked as unread.
 *
 * `sure` is false until that's settled, after giving up a lost place (`doubt`), and after such a mark: nothing counts as read
 * then until the person does something in the conversation (`vouch`).
 * `ahead` is true while the view is still to go to `unreadFrom`, which has to be drawn for that.
 * `jumping` skips the search, unless the message can't be found.
 */
export const useOpening = (roomId: string, scroller: RefObject<HTMLElement | null>, messages: unknown,
  {goTo, atBottom}: Pick<ReturnType<typeof useSteadyScroll>, 'goTo' | 'atBottom'>, {jumping, failed, isMarked = false}: {jumping: boolean; failed: boolean; isMarked?: boolean}) => {
  const chat = useChat()
  const [missed, setMissed] = useState(() => chat.reading.missed(roomId))
  const [behind, setBehind] = useState(missed !== null)
  // A thread can also fall behind while it's open.
  const isBehind = useChatData(c => c.history.isBehind(roomId), [roomId])
  useEffect(() => {
    const more = isBehind && !behind ? chat.reading.missed(roomId) : null
    if (!more) return
    setMissed(more)
    setBehind(true)
  }, [chat, roomId, isBehind, behind])
  const [opening, setOpening] = useState({...jumping ? DONE : SEARCHING, arrivals: 0, marks: 0})
  const change = useCallback((part: Partial<Opening>) => setOpening(now => ({...now, ...part})), [])
  // Noticed while drawing: in an effect, what came with the mark would count as read first. It has a state of its own, because
  // React drops what's set while drawing if that state has another change waiting, such as from scrolling.
  const [{wasMarked, marks}, setMarks] = useState({wasMarked: isMarked, marks: 0})
  if (isMarked !== wasMarked) setMarks({wasMarked: isMarked, marks: isMarked ? marks + 1 : marks})
  const withMark = useCallback((now: typeof opening): typeof opening =>
    (now.marks === marks ? now : {...now, marks, searching: true, isCurrent: false, sure: false, marked: true, view: jumping ? 'theirs' : 'there'}), [marks, jumping])
  const {showing, searching, unreadFrom, isCurrent, sure, marked, view, arrivals} = withMark(opening)
  useLayoutEffect(() => { if (opening.marks !== marks) setOpening(withMark) }, [opening.marks, marks, withMark])
  /** Another one whenever it has begun anew, because what was found before no longer holds. */
  const search = `${marks} ${arrivals}`

  useEffect(() => {
    let stale = false
    missed?.catch(async () => {
      // A thread that didn't open is still behind, so what follows would ask again at once.
      if (chat.history.isBehind(roomId)) await new Promise(resolve => setTimeout(resolve, ASK_AGAIN_MS))
      return true
    }).then(arrived => {
      if (stale) return
      setBehind(false)
      // What was seen before says nothing about messages that came only then. Without any, what was found stands:
      // another search would begin after what has just been read.
      if (arrived) setOpening(now => ({...now, searching: true, isCurrent: false, sure: false, arrivals: now.arrivals + 1}))
    })
    return () => { stale = true }
  }, [chat, roomId, missed, change])

  useEffect(() => {
    if (!searching) return
    let stale = false
    chat.reading.firstUnread(roomId).then(id => {
      if (stale) return
      if (id === null) change({showing: true, searching: false, unreadFrom: null, isCurrent: true, sure: true})
      else {
        const atLine = isAtLine(scroller.current!)
        setOpening(now => ({...now, searching: false, unreadFrom: id, isCurrent: true,
          view: now.view === 'theirs' ? 'theirs' : atLine && now.unreadFrom !== id ? 'onward' : 'ahead'}))
      }
    }, () => !stale && change({showing: true, searching: behind})) // it can work once there's a connection
    return () => { stale = true }
    // Also again if it isn't done when the news has come: it began with what had been read before.
  }, [chat, roomId, scroller, searching, search, behind, change])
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
    if (failed) change(SEARCHING)
  }, [forJump, jumping, failed, change])

  const mayGo = view !== 'theirs' // also once it's there: a thread can fall behind later
  useTouched(showing && mayGo, useCallback(() => change({view: 'theirs'}), [change]))

  useLayoutEffect(() => {
    const row = unreadFrom && view !== 'there' && scroller.current!.querySelector<HTMLElement>('.unread-line')
    if (!row) return
    if (view === 'onward' || (view === 'ahead' && (atBottom.current || !showing))) {
      goTo(row, 'top')
      return change({showing: true, sure: true, view: 'there'})
    }
    if (view === 'ahead') change({view: 'there'}) // at the line already, or moved without a touch, as by a screen reader
    // Not while it searches again: what was missing in a thread can be above the line it had.
    if (!sure && !searching && isInView(row, scroller.current!)) change({sure: true})
  }, [scroller, unreadFrom, sure, searching, view, showing, messages, goTo, atBottom, change])
  useEffect(() => {
    if (!unreadFrom || (view !== 'ahead' && view !== 'onward')) return
    const timer = setTimeout(() => change({showing: true, view: 'there'}), LANDING_MS) // It was deleted just then.
    return () => clearTimeout(timer)
  }, [unreadFrom, view, change])

  return {
    /** Opened for a jump that still looks. Nobody has seen yet what's unread there. */
    isForJump: forJump && jumping,
    showing, unreadFrom, isCurrent, search, ahead: view === 'ahead', sure: sure && !marked && !behind && !isBehind,
    doubt: useCallback(() => change({...DONE, sure: false}), [change]),
    vouch: useCallback(() => setOpening(now => ((now.sure && !now.marked) || !now.showing ? now : {...now, sure: true, marked: false})), []),
    clear: useCallback(() => change(DONE), [change]),
  }
}
