import {useEffect, useRef, useState} from 'react'

interface Loaded {
  url?: string
  blob?: Blob
  error?: string
}
const NOT_YET: Loaded = {}

/** An address for what `load` gives, once `key` is set. After failing it tries once more, and again when
 *  there's a connection after there was none, and each time `version` changes: while your own file is on
 *  its way, the address the engine keeps it under changes, and there's a moment when neither works. */
export const useBlobUrl = (key: string | null, load: () => Promise<Blob | null>, version = ''): Loaded => {
  const [state, setState] = useState<Loaded & {key: string | null}>({key: null})
  const [failedKey, setFailedKey] = useState<string | null>(null)
  // Stays set once it works: clearing it would load everything again.
  const [connections, setConnections] = useState(0)
  const attempt = failedKey === key ? `${version} ${connections}` : null
  const loading = useRef(load)
  useEffect(() => void (loading.current = load))
  useEffect(() => {
    if (key === null) return
    let url: string | undefined
    let left = false
    const again = () => setConnections(n => n + 1)
    addEventListener('online', again)
    loading.current().then(blob => {
      if (left) return
      removeEventListener('online', again)
      url = blob ? URL.createObjectURL(blob) : undefined
      setState({key, url, blob: blob ?? undefined})
    }, (error: Error) => {
      if (left) return
      setState({key, error: error.message})
      setFailedKey(key)
    })
    return () => {
      left = true
      removeEventListener('online', again)
      if (url) URL.revokeObjectURL(url)
    }
  }, [key, attempt])
  return state.key === key ? state : NOT_YET // the one before is gone already
}
