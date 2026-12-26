import {useCallback, useEffect, useLayoutEffect, useRef, type RefObject} from 'react'

const NEAR_BOTTOM_PX = 80
/** Enough to see that something comes before. */
const TOP_GAP_PX = 60

/** The messages' rows, and which of them is the first to end below `y`. Rows are in order, so few need measuring. */
export const rowsAt = (scroller: Element, y: number) => {
  const rows = scroller.querySelectorAll<HTMLElement>('.message')
  let [from, to] = [0, rows.length]
  while (from < to) {
    const middle = (from + to) >> 1
    if (rows[middle].getBoundingClientRect().bottom > y) to = middle
    else from = middle + 1
  }
  return {rows, first: from}
}

/** Follows new messages at the bottom, if `follows`. Anywhere else, keeps what's being read in place
 *  when messages are added above or below it, or images above finish loading. */
export const useSteadyScroll = (scroller: RefObject<HTMLDivElement | null>, content: unknown, follows: boolean) => {
  const atBottom = useRef(true)
  const anchor = useRef<{element: Element; top: number} | null>(null)

  const remember = useCallback(() => {
    const el = scroller.current!
    atBottom.current = follows && el.scrollHeight - el.clientHeight - el.scrollTop < NEAR_BOTTOM_PX
    const edge = el.getBoundingClientRect().top
    const {rows, first} = rowsAt(el, edge)
    const element = rows.item(first)
    anchor.current = element ? {element, top: element.getBoundingClientRect().top - edge} : null
  }, [scroller, follows])

  const settle = useCallback(() => {
    const el = scroller.current!
    const shift = atBottom.current ? el.scrollHeight - el.clientHeight - el.scrollTop
      : anchor.current?.element.isConnected ? anchor.current.element.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.current.top : 0
    // Writing scrollTop stops an iPhone's momentum scrolling, so only when it matters.
    if (Math.abs(shift) >= 1) el.scrollTop += shift
  }, [scroller])

  useLayoutEffect(settle, [settle, content])
  useEffect(() => {
    const el = scroller.current!
    const observer = new ResizeObserver(settle) // images load and the keyboard opens later
    observer.observe(el)
    observer.observe(el.firstElementChild!)
    return () => observer.disconnect()
  }, [scroller, settle])

  /** Puts a row where it's easy to read, and stays there. */
  const goTo = useCallback((row: Element, where: 'middle' | 'top') => {
    const el = scroller.current!
    const {top, height} = row.getBoundingClientRect()
    const space = where === 'top' ? TOP_GAP_PX : Math.max(0, (el.clientHeight - height) / 2)
    el.scrollTop += top - el.getBoundingClientRect().top - space
    remember()
  }, [scroller, remember])
  const goToBottom = useCallback(() => {
    atBottom.current = true
    settle()
  }, [settle])

  return {atBottom, remember, goTo, goToBottom}
}
