import {useEffect, useState} from 'react'

/** Whether something has been so for this long, because what's over in a moment needs no words. */
export const useLasting = (isSo: boolean, ms: number) => {
  const [lasts, setLasts] = useState(false)
  useEffect(() => {
    if (!isSo) return
    const timer = setTimeout(() => setLasts(true), ms)
    return () => {
      clearTimeout(timer)
      setLasts(false)
    }
  }, [isSo, ms])
  return lasts
}
