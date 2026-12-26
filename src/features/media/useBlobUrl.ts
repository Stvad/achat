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

interface Loaded {
  url?: string
  blob?: Blob
  error?: string
}
const NOT_YET: Loaded = {}

/** An address for what `load` gives, once `key` is set. After failing it tries once more, and again
 *  each time `version` changes: while your own file is on its way, the address the engine keeps it
 *  under changes, and there's a moment when neither works. */
export const useBlobUrl = (key: string | null, load: () => Promise<Blob | null>, version = ''): Loaded => {
  const [state, setState] = useState<Loaded & {key: string | null}>({key: null})
  const [failedKey, setFailedKey] = useState<string | null>(null)
  // Stays set once it works: clearing it would load everything again.
  const attempt = failedKey === key ? version : null
  const loading = useRef(load)
  useEffect(() => void (loading.current = load))
  useEffect(() => {
    if (key === null) return
    let url: string | undefined
    let left = false
    loading.current().then(blob => {
      if (left) return
      url = blob ? URL.createObjectURL(blob) : undefined
      setState({key, url, blob: blob ?? undefined})
    }, (error: Error) => {
      if (left) return
      setState({key, error: error.message})
      setFailedKey(key)
    })
    return () => {
      left = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [key, attempt])
  return state.key === key ? state : NOT_YET // the one before is gone already
}
