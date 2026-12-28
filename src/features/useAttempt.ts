import {useState} from 'react'

/** Runs something that can fail, one at a time as far as `busy` is heeded, and keeps the reason. */
export const useAttempt = () => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** Resolves to whether it worked. */
  const attempt = async (act: () => Promise<void>): Promise<boolean> => {
    setBusy(true)
    setError('')
    try {
      await act()
      return true
    } catch (e) {
      setError((e as Error).message || 'It didn’t work.')
      return false
    } finally {
      setBusy(false)
    }
  }
  return {busy, error, attempt}
}
