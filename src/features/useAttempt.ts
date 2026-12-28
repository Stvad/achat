import {useState} from 'react'

/** Anything can be thrown, also nothing. */
export interface Failure {
  thrown: unknown
}

/** Runs something that can fail, one at a time as far as `busy` is heeded, and keeps the reason. */
export const useAttempt = () => {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  /** Resolves to whether it worked. */
  const attempt = async (act: () => Promise<void>): Promise<boolean> => {
    setBusy(true)
    setFailure(null)
    try {
      await act()
      return true
    } catch (thrown) {
      setFailure({thrown})
      return false
    } finally {
      setBusy(false)
    }
  }
  const error = failure ? (failure.thrown as Error | null | undefined)?.message || 'It didn’t work.' : ''
  return {busy, error, failure, attempt}
}
