import {useState} from 'react'

/** Runs something that can fail, one at a time as far as `busy` is heeded, and keeps the reason. */
export const useAttempt = () => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const attempt = async (act: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await act()
    } catch (e) {
      setError((e as Error).message || 'It didn’t work.')
    } finally {
      setBusy(false)
    }
  }
  return {busy, error, attempt}
}
