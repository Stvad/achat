import {useCallback, useLayoutEffect, useRef, useState} from 'react'
import {rowIn, topOf, type Held, type useSteadyScroll} from './steadyScroll'

/** Whether the view is still above it. Once all its rows are gone, there's no going back. */
const isBelow = (place: readonly Held[]) => {
  const row = rowIn(place)
  return !!row && topOf(row.element) - row.top >= 1
}

/**
 * Where somebody was each time they followed a quote, until they're back there: by `goBack`, by scrolling, or because
 * they've gone to the newest message. `content` is what's drawn: messages can be deleted.
 */
export const useWaysBack = ({atBottom, here, goTo, goToBottom}: Pick<ReturnType<typeof useSteadyScroll>, 'atBottom' | 'here' | 'goTo' | 'goToBottom'>, content: unknown) => {
  const places = useRef<readonly (readonly Held[])[]>([])
  const [canGoBack, setCanGoBack] = useState(false)
  const forgetReached = useCallback(() => {
    places.current = atBottom.current ? [] : places.current.filter(isBelow)
    setCanGoBack(places.current.length > 0)
  }, [atBottom])
  useLayoutEffect(forgetReached, [forgetReached, content])
  /** Goes to another row of this conversation, with a way back from there. With `goesOn` that's still the one from before. */
  const leaveFor = useCallback((row: HTMLElement, goesOn = false) => {
    if (!goesOn || places.current.length === 0) places.current = [...places.current, here()]
    goTo(row, 'middle')
    forgetReached()
  }, [here, goTo, forgetReached])
  const goBack = useCallback(() => {
    const row = rowIn(places.current.at(-1) ?? [])
    places.current = places.current.slice(0, -1)
    if (row) goTo(row.element, row.top)
    // What came meanwhile may be just below the edge, where nothing would tell of it.
    if (atBottom.current) goToBottom()
    forgetReached()
  }, [atBottom, goTo, goToBottom, forgetReached])
  return {canGoBack, leaveFor, goBack, forgetReached}
}
