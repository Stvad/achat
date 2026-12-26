import {useEffect, useRef, useState, type RefObject} from 'react'

/** Turns true once the element is near the visible part of the conversation, and stays true. */
export const useNearView = <T extends Element>(): [RefObject<T | null>, boolean] => {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), {root: ref.current!.closest('.timeline'), rootMargin: '600px 0px'})
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [near])
  return [ref, near]
}
