import {useCallback, type MouseEvent, type ReactNode} from 'react'

/** The second half of a double tap comes within this time. */
export const SECOND_TAP_MS = 400
/** `styles.css` lets nothing in there be tapped meanwhile. */
const SETTLING = 'data-settling'
const settledSince = new WeakMap<Element, {time: number; timer: ReturnType<typeof setTimeout>}>()

/** From now on, what's in there takes no taps for a moment. For what `useSettled` doesn't notice. */
export const settle = (holder: Element) => {
  clearTimeout(settledSince.get(holder)?.timer)
  holder.setAttribute(SETTLING, '')
  settledSince.set(holder, {time: performance.now(), timer: setTimeout(() => holder.removeAttribute(SETTLING), SECOND_TAP_MS)})
}
/** Goes by when the finger touched: on a slow device, the page gets to it later. */
export const isTooSoon = (holder: Element, {timeStamp}: MouseEvent) => timeStamp - (settledSince.get(holder)?.time ?? -Infinity) < SECOND_TAP_MS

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

/** The same around things that each decide for themselves whether they show, without a box of its own. */
export const Settled = ({children}: {children: ReactNode}) => <div className="settled" {...useSettled<HTMLDivElement>()}>{children}</div>
