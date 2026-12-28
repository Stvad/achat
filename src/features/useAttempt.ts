import {useState} from 'react'

/** Runs something that can fail, one at a time as far as `busy` is heeded, and keeps the reason. */
export const useAttempt = () => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** Resolves to whether it worked. `act` gives false if it was given up. */
  const attempt = async (act: () => Promise<void | boolean>): Promise<boolean> => {
    setBusy(true)
    setError('')
    try {
      return await act() !== false
    } catch (e) {
      setError((e as Error).message || 'It didn’t work.')
      return false
    } finally {
      setBusy(false)
    }
  }
  return {busy, error, attempt}
}
