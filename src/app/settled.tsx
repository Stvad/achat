import {useCallback, type MouseEvent, type ReactNode} from 'react'

/** The second half of a double tap comes within this time. */
export const SECOND_TAP_MS = 400
/** Something that comes and goes all the time, such as from an extension, must not keep the buttons beside it from working. */
const LONGEST_MS = 1200
/** `styles.css` lets nothing in there be tapped meanwhile. */
const SETTLING = 'data-settling'
/** `began` is the first of several changes in a row, and `until` when a tap counts again. */
const settling = new WeakMap<Element, {began: number; last: number; until: number; timer: ReturnType<typeof setTimeout>}>()

/** From now on, what's in there takes no taps for a moment. For what `useSettled` doesn't notice. */
export const settle = (holder: Element) => {
  const [now, before] = [performance.now(), settling.get(holder)]
  const began = before && now - before.last < SECOND_TAP_MS ? before.began : now
  const until = Math.min(now + SECOND_TAP_MS, began + LONGEST_MS)
  clearTimeout(before?.timer)
  holder.toggleAttribute(SETTLING, until > now)
  settling.set(holder, {began, last: now, until, timer: setTimeout(() => holder.removeAttribute(SETTLING), until - now + 10)}) // by the clock, a timer can be a moment early
}
/** Goes by when the finger touched: on a slow device, the page gets to it later. */
export const isTooSoon = (holder: Element, {timeStamp}: Pick<Event, 'timeStamp'>) => timeStamp < (settling.get(holder)?.until ?? -Infinity)

/**
 * For what holds buttons, if the next thing to answer can take the place of the one before: the second half of a double tap
 * would answer that too. So a press right after something in there came or went is dropped. That goes by the direct children
 * of the element, so give what takes the place of another a key of its own. Sheets opened from in there aren't part of it,
 * nor is a child that's a link itself: it leads somewhere, and answers nothing.
 */
export const useSettled = <Holder extends HTMLElement>() => ({
  ref: useCallback((holder: Holder) => {
    settle(holder)
    const watching = new MutationObserver(() => settle(holder))
    watching.observe(holder, {childList: true})
    return () => watching.disconnect()
  }, []),
  /** Also for the keyboard, which the style doesn't stop. */
  onClickCapture: (event: MouseEvent<Holder>) => {
    const [holder, target] = [event.currentTarget, event.target as Element]
    const sheet = target.closest('dialog')
    const isPart = !(sheet && holder.contains(sheet)) && target.closest('a')?.parentElement !== holder
    if (!isPart || !isTooSoon(holder, event)) return
    event.preventDefault()
    event.stopPropagation()
  },
})

const TAPS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'contextmenu', 'click'] as const
/** Nobody hits the same point twice. Farther off it's a tap on something else, however soon. */
const NEAR_PX = 40
type Where = Pick<MouseEvent, 'timeStamp' | 'clientX' | 'clientY'>
type Press = globalThis.MouseEvent
const dropping = new Set<(event: Press) => boolean>()
/** Whether the press that's going on is dropped here. For what listens on the window from the start, and so hears of it before that. */
export const isDropped = (event: Press) => [...dropping].some(drops => drops(event))
const dropTaps = ({timeStamp, clientX, clientY}: Where, goOn: boolean) => {
  let until = timeStamp + SECOND_TAP_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Whether that place was touched again. Until then, what has the same time still belongs to the first tap. */
  let isNext = false
  const isNear = (event: Press) => Math.max(Math.abs(event.clientX - clientX), Math.abs(event.clientY - clientY)) < NEAR_PX
  const drops = (event: Press) => {
    if (isNear(event) && event.type === 'pointerdown') isNext = true
    const isLater = event.timeStamp > timeStamp || (isNext && event.timeStamp === timeStamp)
    return isNear(event) && isLater && event.timeStamp < until
  }
  const drop = (event: Press) => {
    // Who pressed elsewhere in between means the next one here.
    if (!goOn && event.type === 'pointerdown' && !isNear(event)) until = -Infinity
    if (!drops(event)) return
    event.stopImmediatePropagation()
    if (['click', 'mousedown', 'contextmenu'].includes(event.type)) event.preventDefault() // or a link would still lead away, the text box lose the focus, and the browser's own menu open
    if (!goOn) return
    until = event.timeStamp + (event.type === 'pointerdown' ? 2 : 1) * SECOND_TAP_MS // the finger can take its time to lift
    stopLater()
  }
  // Later than it has to be: a slow device gets to a tap late.
  const stopLater = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      dropping.delete(drops)
      TAPS.forEach(name => removeEventListener(name, drop, true))
    }, 5 * SECOND_TAP_MS)
  }
  dropping.add(drops)
  TAPS.forEach(name => addEventListener(name, drop, true))
  stopLater()
}
/** After a tap on something that goes away, or leads elsewhere: whatever lies there then doesn't get the second half of a double tap. */
export const dropSecondTap = (tap: Where) => dropTaps(tap, false)
/** After a double tap: nor does it get a third, or any of those that go on as fast. */
export const dropFurtherTaps = (tap: Where) => dropTaps(tap, true)

/** The same around things that each decide for themselves whether they show, without a box of its own. */
export const Settled = ({children}: {children: ReactNode}) => <div className="settled" {...useSettled<HTMLDivElement>()}>{children}</div>
