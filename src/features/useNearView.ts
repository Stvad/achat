import {useEffect, useRef, useState, type RefObject} from 'react'

/** Turns true once the element is near the visible part of the conversation or the list, and stays true, unless it `leaves`
 *  again: for so many pictures that they shouldn't all be kept. */
export const useNearView = <T extends Element>({leaves = false} = {}): [RefObject<T | null>, boolean] => {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near && !leaves) return
    // A slow device reports several changes at once, and the last is what's true.
    const observer = new IntersectionObserver(entries => setNear(entries.at(-1)!.isIntersecting), {root: ref.current!.closest('.timeline, .shared-files'), rootMargin: '600px 0px'})
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [near, leaves])
  return [ref, near]
}
