import {useEffect} from 'react'

export const RETRY_MS = 5000

/** After a `failure`, calls `again` a little later, or as soon as there's a connection. Two failures in a row need different
 *  values, or a falsy one between them. */
export const useTryAgain = (failure: unknown, again: () => void) => useEffect(() => {
  if (!failure) return
  const timer = setTimeout(again, RETRY_MS)
  addEventListener('online', again)
  return () => {
    clearTimeout(timer)
    removeEventListener('online', again)
  }
}, [failure, again])
