import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {EngineError} from '@/engine/engine'
import {toEncryptionStatus, watchEncryption, watchEncryptionStatus, type EncryptionStatus, type Me} from '@/engine/recovery'
import {isKeyUnsaved, watchUnsavedKey} from '@/engine/unsavedKey'

/** `unsaved`: it all works, but nobody has shown that they have the recovery key. */
export type RecoveryState = EncryptionStatus | 'unsaved'

/** Null while the engine is still finding out. */
export const useRecovery = ({engine, session}: Me): RecoveryState | null => {
  const [status, setStatus] = useState<EncryptionStatus | null>(null)
  useEffect(() => watchEncryptionStatus(engine, setStatus), [engine])
  const unsaved = useSyncExternalStore(watchUnsavedKey, () => isKeyUnsaved(session.user_id))
  return status === 'ready' && unsaved ? 'unsaved' : status
}

/** Unlocked by another app's device, which gives all keys but the one that only the recovery key has: the engine's own, for reminders. */
export const useLacksReminderKey = ({engine}: Me): boolean => {
  const [lacks, setLacks] = useState(false)
  useEffect(() => watchEncryption(engine, status => setLacks(toEncryptionStatus(status) === 'ready' && !status.account_data_key)), [engine])
  return lacks
}

/** Keeps what's shown while something goes on that changes the state, or its error and what comes next would go with it. */
export const useHeld = <T>(state: T): [shown: T, hold: (on: boolean) => void] => {
  const [held, setHeld] = useState<{state: T} | null>(null)
  const latest = useRef(state)
  useEffect(() => { latest.current = state })
  const hold = useCallback((on: boolean) => setHeld(on ? {state: latest.current} : null), [])
  return [held ? held.state : state, hold]
}

/** What to tell the person. The engine's own words are for the log. */
const inWords = (error: unknown) =>
  error instanceof Error && !(error instanceof EngineError || error instanceof TypeError || error instanceof DOMException)
    ? error.message : 'That didn’t work. Check your connection and try again.'

/** Runs something that can fail, and keeps the reason. */
export const useAttempt = () => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const attempt = async (act: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await act()
    } catch (e) {
      console.warn('Recovery', e)
      setError(inWords(e))
    }
    setBusy(false)
  }
  return {busy, error, attempt, clear: () => setError('')}
}
