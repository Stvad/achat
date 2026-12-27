import {useEffect, useRef, useState} from 'react'

interface Loaded {
  url?: string
  blob?: Blob
  error?: string
  /** There after a failure. */
  retry?(): void
}
const NOT_YET: Loaded = {}

/** An address for what `load` gives, once `key` is set. After failing it tries once more, and again
 *  each time `version` changes: while your own file is on its way, the address the engine keeps it under
 *  changes, and there's a moment when neither works. With `online` also when the connection is back: not
 *  for what plays by itself once it's there. */
export const useBlobUrl = (key: string | null, load: () => Promise<Blob | null>, {version = '', online = false} = {}): Loaded => {
  const [state, setState] = useState<Loaded & {key: string | null}>({key: null})
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  // Stays set once it works: clearing it would load everything again.
  const attempt = failedKey === key ? `${round} ${version}` : null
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
      setState({key, error: error.message, retry: () => {
        setState({key: null}) // so that it shows, and nobody asks twice
        setRound(n => n + 1)
      }})
      setFailedKey(key)
    })
    return () => {
      left = true
      if (!url) return
      URL.revokeObjectURL(url)
      setState({key: null}) // or it would be given out again if the same is wanted later
    }
  }, [key, attempt])
  const {retry} = state
  useEffect(() => {
    if (!retry || !online) return
    addEventListener('online', retry)
    return () => removeEventListener('online', retry)
  }, [retry, online])
  return state.key === key ? state : NOT_YET // the one before is gone already
}
