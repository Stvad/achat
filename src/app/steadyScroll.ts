import {Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'

const NEAR_BOTTOM_PX = 80
/** Enough to see that something comes before, below the day that stays at the top. */
export const TOP_GAP_PX = 60

export type Scroller = RefObject<HTMLElement | null>

export const rowOf = (scroller: Scroller, id: string) => scroller.current!.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)

/** The messages' rows, or others, and which of them is the first to end below `y`. Rows are in order, so few need measuring. */
export const rowsAt = (scroller: Element, y: number, which = '.message') => {
  const rows = scroller.querySelectorAll<HTMLElement>(which)
  let [from, to] = [0, rows.length]
  while (from < to) {
    const middle = (from + to) >> 1
    if (rows[middle].getBoundingClientRect().bottom > y) to = middle
    else from = middle + 1
  }
  return {rows, first: from}
}

/** Where an element is on the page. Not in the conversation, which itself moves when a notice above it comes or goes. */
export const topOf = (element: Element) => element.getBoundingClientRect().top + window.scrollY

/** A message that was on screen, and where, as `topOf` has it. */
export interface Place {
  eventId: string
  top: number
}

const HELD_ROWS = 20
/** A row that was on screen, and where. */
export interface Held {
  element: HTMLElement
  top: number
}
/** One of them may have been deleted, so the first that's still there. */
export const rowIn = (rows: readonly Held[]) => rows.find(({element}) => element.isConnected)

/** The first with a server's id, which can be found again in another list. */
export const placeIn = (rows: readonly Held[]): Place | undefined => {
  const known = rows.find(({element}) => element.dataset.event)
  return known && {eventId: known.element.dataset.event!, top: known.top}
}

/** What the view holds on to when it's sent to a row. The line can move to another message later, and nobody wants to be taken along. */
const heldFor = (row: HTMLElement) => (row.matches('.unread-line') && row.nextElementSibling instanceof HTMLElement ? row.nextElementSibling : row)
/** Where the view was sent, until somebody scrolls. */
interface Goal {
  element: HTMLElement
  /** Where it belongs, as `topOf` has it, if there's enough after it. */
  top: number
  /** How far below the conversation's edge it stays at least, also when a notice above moves that edge down. */
  gap: number
  height: number
  last: Element | null
}
const belowOf = ({scrollHeight, clientHeight, scrollTop}: Element) => scrollHeight - clientHeight - scrollTop
const lastRow = (el: Element) => el.firstElementChild!.lastElementChild
const areGone = (rows: readonly HTMLElement[]) => rows.length > 0 && rows.every(row => !row.isConnected)

/** Beside the conversation, drawn whenever that is: calls `look` right before anything on the page changes, which no hook can. */
export class BeforeDrawing extends Component<{look: () => void}> {
  getSnapshotBeforeUpdate() {
    this.props.look()
    return null
  }
  componentDidUpdate() {} // React wants one with the other
  render() { return null }
}

/** Follows new messages at the bottom. Anywhere else, keeps what's being read in place when messages
 *  are added above or below it, images above finish loading, or a notice above it all comes or goes.
 *  When all rows on screen are gone at once, because the list started over, `lost` is the place to go
 *  back to, until `goTo` or `goToBottom`. Unless it `follows`, the end is like anywhere else: more is loaded
 *  below it, and nobody has read that. While something `mayBeMissed`, the end is followed only as far as what was there before
 *  stays in sight. That lasts (`isStopped`) until the view goes somewhere, somebody scrolls, or `goOn`. */
export const useSteadyScroll = (scroller: RefObject<HTMLDivElement | null>, content: unknown, follows = true, mayBeMissed = false) => {
  const atBottom = useRef(follows)
  const held = useRef<Held[]>([])
  /** The last messages that were there when this was last looked at. */
  const newest = useRef<readonly HTMLElement[]>([])
  /** Those that were the last before something may have been missed. Empty once the view went back to where it was in a new list. */
  const stop = useRef<readonly HTMLElement[] | null>(null)
  /** Whether something might have been missed when this was last looked at. The view can get to the end just when that's over. */
  const mightHave = useRef(mayBeMissed)
  const isStopped = useCallback(() => stop.current !== null, [])
  /** True at once, while `lost` takes until the next drawing. */
  const isLost = useCallback(() => (stop.current?.length ? areGone(stop.current) : !atBottom.current && areGone(held.current.map(({element}) => element))), [])
  const [lost, setLost] = useState<Place | null>(null)
  /** Whether there's more below. */
  const [away, setAway] = useState(!follows)
  const goal = useRef<Goal | null>(null)
  /** How many times the view was sent to a message or the end, and didn't get there by scrolling. */
  const leaps = useRef(0)
  /** Where the view was when it last matched what's remembered, what was below it, and its height. */
  const rested = useRef<{top: number; below: number; height: number} | null>(null)
  /** What was on the screen before the last drawing, if somebody had scrolled there and the event was still to come. */
  const seen = useRef<{top: number; rows: Held[]} | null>(null)
  const rest = useCallback(() => {
    seen.current = null
    const el = scroller.current!
    rested.current = {top: el.scrollTop, below: belowOf(el), height: el.clientHeight}
  }, [scroller])

  /** The rows on screen. */
  const here = useCallback((): Held[] => {
    const {top: edge, bottom} = scroller.current!.getBoundingClientRect()
    const {rows, first} = rowsAt(scroller.current!, edge, '.message, .happened')
    const held: Held[] = []
    for (let i = first; i < Math.min(rows.length, first + HELD_ROWS); i++) {
      if (rows[i].getBoundingClientRect().top > bottom) break
      held.push({element: rows[i], top: topOf(rows[i])})
    }
    return held
  }, [scroller])
  const remember = useCallback(() => {
    // The browser moved the view because the rows were gone. Nobody scrolled.
    if (isLost()) return
    const el = scroller.current!
    atBottom.current = follows && belowOf(el) < NEAR_BOTTOM_PX
    held.current = here()
    rest()
    setAway(!atBottom.current)
  }, [scroller, isLost, here, rest, follows])
  /** From then on, only so much of what comes is followed. Whenever the view gets to the end, and not only when something comes,
   *  because by then nothing may be missed any more. */
  const stopHere = useCallback(() => {
    const isOpen = stop.current ? stop.current.length === 0 : mayBeMissed || mightHave.current
    if (isOpen && atBottom.current && newest.current.length) stop.current = newest.current
  }, [mayBeMissed])
  /** For scroll events. They come a moment after the view was moved from here, and by then something may have grown:
   *  remembering that would take it for somebody scrolling away. Says whether somebody scrolled. */
  const onScroll = useCallback((): boolean => {
    const {scrollTop, clientHeight} = scroller.current!
    // With a new height the browser may have moved the view itself. `settle` comes right after, and tells them apart.
    if (rested.current && (Math.abs(scrollTop - rested.current.top) < 1 || clientHeight !== rested.current.height)) return false
    goal.current = null
    if (!isLost()) stop.current = null
    remember()
    stopHere()
    return true
  }, [scroller, isLost, remember, stopHere])

  /** For `BeforeDrawing`. After it, nobody can know what was on the screen: a line can have come between that and what's held. */
  const look = useCallback(() => {
    seen.current = null
    const el = scroller.current
    const up = el && rested.current ? rested.current.top - el.scrollTop : 0
    if (!el || Math.abs(up) < 1) return
    // What has moved since by more than the scroll, as when an image loaded, still has to be put right.
    const known = rowIn(held.current)
    const pushed = known ? topOf(known.element) - known.top - up : 0
    seen.current = {top: el.scrollTop, rows: here().map(({element, top}) => ({element, top: top - pushed}))}
  }, [scroller, here])

  /** Counts a scroll whose event is still to come, or what's drawn before it would undo the scroll. */
  const catchUp = useCallback(() => {
    if (!rested.current || isLost()) return false
    const el = scroller.current!
    const up = rested.current.top - el.scrollTop
    // The browser moves the view up by itself too: to the end, when there's less below or the view gets taller.
    // Something new may already be below that.
    const upToEnd = el.clientHeight - rested.current.height - rested.current.below
    if (Math.abs(up) < 1 || (up > 0 && (belowOf(el) < 1 || Math.abs(up - upToEnd) < 1))) return false
    goal.current = stop.current = null
    atBottom.current = follows && rested.current.below + up < NEAR_BOTTOM_PX
    if (seen.current?.top === el.scrollTop) {
      held.current = seen.current.rows
      return true
    }
    const moved = held.current.map(({element, top}) => ({element, top: top + up}))
    // What has left the screen by that isn't the measure any more.
    const inSight = moved.filter(({element, top}) => top + element.getBoundingClientRect().height > topOf(el))
    held.current = inSight.length ? inSight : moved
    return true
  }, [scroller, isLost, follows])

  const settle = useCallback(() => {
    const el = scroller.current
    if (!el) return // the observer below can still report once while the conversation closes
    const scrolled = catchUp()
    stopHere()
    if (isLost()) {
      const known = placeIn(held.current)
      if (known) return setLost(now => now ?? known)
      held.current = []
      if (!stop.current) return
      stop.current = null
    }
    newest.current = Array.prototype.slice.call(el.querySelectorAll<HTMLElement>('.message[data-event]'), -HELD_ROWS)
    const tooLow = ({element, top, gap = -Infinity}: {element: HTMLElement; top: number; gap?: number}) => topOf(element) - Math.max(top, topOf(el) + gap)
    const toEnd = belowOf(el)
    const sent = goal.current
    // From the end, new messages and the keyboard are followed. What only grows must not push the goal away, nor must what was missed.
    if (sent && (!sent.element.isConnected || (atBottom.current && (sent.height !== el.clientHeight || (!stop.current && sent.last !== lastRow(el)))))) goal.current = null
    const anchor = rowIn(held.current)
    const before = stop.current?.findLast(row => row.isConnected)
    const shift = goal.current ? Math.min(toEnd, tooLow(goal.current))
      // Never up: what isn't sent yet can be below it, and nobody missed that.
      : before ? Math.max(0, Math.min(toEnd, before.getBoundingClientRect().bottom - el.getBoundingClientRect().top - TOP_GAP_PX)) : atBottom.current ? toEnd : anchor ? tooLow(anchor) : 0
    // Writing scrollTop stops an iPhone's momentum scrolling, so only when it matters.
    if (Math.abs(shift) >= 1) el.scrollTop += shift
    // The browser itself moves the view to the end when it gets taller or messages go.
    if (scrolled || goal.current || before || belowOf(el) < 1) remember()
    else {
      // The anchor stays the measure for as long as it's on the screen. The others are measured anew, because any of them may have
      // gone, come or moved, and once the anchor is deleted, the next one below it takes over, or else the one above.
      // A line for what happened can outlive a list that starts over, so none is added.
      let now = here().filter(({element}) => element.matches('.message') || held.current.some(row => row.element === element))
      const at = now.findIndex(({element}) => element === anchor?.element)
      // Safari only scrolls by whole pixels. What that leaves would add up with each new measure.
      const rounded = anchor ? topOf(anchor.element) - anchor.top : 0
      if (Math.abs(rounded) < 1) now = now.map(({element, top}) => ({element, top: top - rounded}))
      if (at >= 0) held.current = [anchor!, ...now.slice(at + 1), ...now.slice(0, at).reverse()]
      else if (now.length) held.current = now
      rest()
    }
    stopHere()
    mightHave.current = mayBeMissed
  }, [scroller, isLost, here, remember, rest, catchUp, stopHere, mayBeMissed])

  useLayoutEffect(settle, [settle, content])
  useEffect(() => {
    const el = scroller.current!
    const observer = new ResizeObserver(settle) // images load and the keyboard opens later
    observer.observe(el)
    observer.observe(el.firstElementChild!)
    return () => observer.disconnect()
  }, [scroller, settle])

  /** Gives up a lost place. */
  const letGo = useCallback(() => {
    held.current = newest.current = []
    goal.current = stop.current = null
    rested.current = null // whatever was scrolled before doesn't count any more
    setLost(null)
  }, [])
  /** Puts a row in the middle, near the top, or where a `Place` was, and stays there. */
  const goTo = useCallback((row: HTMLElement, where: 'middle' | 'top' | number) => {
    const el = scroller.current!
    const {height} = row.getBoundingClientRect()
    const top = typeof where === 'number' ? where : topOf(el) + (where === 'middle' ? Math.max(TOP_GAP_PX, (el.clientHeight - height) / 2) : TOP_GAP_PX)
    const isBackThere = typeof where === 'number' && stop.current !== null
    letGo()
    leaps.current++
    if (isBackThere) stop.current = []
    const gap = typeof where === 'number' ? -Infinity : TOP_GAP_PX // a place may have begun above the edge
    const element = heldFor(row)
    const offset = topOf(element) - topOf(row)
    goal.current = {element, top: top + offset, gap: gap + offset, height: el.clientHeight, last: lastRow(el)}
    settle()
  }, [scroller, settle, letGo])
  const goToBottom = useCallback(() => {
    letGo()
    leaps.current++
    atBottom.current = true
    settle()
  }, [settle, letGo])

  /** Also when it's further down by now, because a notice above the conversation has gone. */
  const isSentTo = useCallback((row: HTMLElement) => goal.current?.element === heldFor(row), [])

  /** Nothing was missed, or it's below. */
  const goOn = useCallback(() => {
    if (isLost()) {
      // It still has to go back there first, and then it's like anywhere else. A line for what happened can have outlived the list.
      held.current = held.current.filter(({element}) => !element.isConnected)
      if (!held.current.length) setLost(null) // nothing left to go back to
      atBottom.current = false
    }
    stop.current = null
    mightHave.current = false // it can still be true while the place is lost
    remember()
  }, [isLost, remember])

  return {atBottom, leaps, away, lost, isLost, isStopped, isSentTo, settle, look, onScroll, goTo, goToBottom, goOn, here}
}
