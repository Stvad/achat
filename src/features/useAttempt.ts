import {useState} from 'react'

/** Runs something that can fail, one at a time as far as `busy` is heeded, and keeps the reason: `failure` is what was thrown, `error` its message. */
export const useAttempt = () => {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  /** Resolves to whether it worked. */
  const attempt = async (act: () => Promise<void>): Promise<boolean> => {
    setBusy(true)
    setFailure(null)
    try {
      await act()
      return true
    } catch (e) {
      setFailure(e)
      return false
    } finally {
      setBusy(false)
    }
  }
  const error = failure === null ? '' : (failure as Error).message || 'It didn’t work.'
  return {busy, error, failure, attempt}
}
