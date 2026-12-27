import {useCallback, useRef, useState} from 'react'
import {topOf, type Held, type useSteadyScroll} from './steadyScroll'

const rowIn = (place: readonly Held[]) => place.find(({element}) => element.isConnected)
/** Whether the view is still above it. Without its rows, the list has started over, and there's no going back. */
const isBelow = (place: readonly Held[]) => {
  const row = rowIn(place)
  return !!row && topOf(row.element) - row.top >= 1
}

/**
 * Where somebody was each time they followed a quote, until they're back there: by `goBack`, by scrolling, or because
 * they've gone to the newest message.
 */
export const useWaysBack = ({atBottom, here, goTo}: Pick<ReturnType<typeof useSteadyScroll>, 'atBottom' | 'here' | 'goTo'>) => {
  const places = useRef<readonly (readonly Held[])[]>([])
  const [canGoBack, setCanGoBack] = useState(false)
  /** Forgets those that have been reached. */
  const look = useCallback(() => {
    places.current = atBottom.current ? [] : places.current.filter(isBelow)
    setCanGoBack(places.current.length > 0)
  }, [atBottom])
  /** Goes somewhere else in this conversation, by `go`, so that there's a way back from there. */
  const leaveFor = useCallback((go: () => void) => {
    const place = here()
    go()
    places.current = [...places.current, place]
    look()
  }, [here, look])
  const goBack = useCallback(() => {
    const row = rowIn(places.current.at(-1) ?? [])
    places.current = places.current.slice(0, -1)
    if (row) goTo(row.element, row.top)
    look()
  }, [goTo, look])
  return {canGoBack, leaveFor, goBack, look}
}
