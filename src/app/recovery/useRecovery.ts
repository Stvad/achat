import {useEffect, useState, useSyncExternalStore} from 'react'
import {EngineError, type Engine} from '@/engine/engine'
import {watchEncryptionStatus, type EncryptionStatus} from '@/engine/recovery'
import {isKeyUnsaved, watchUnsavedKey} from '@/engine/unsavedKey'

/** Whom the recovery screens are about. */
export interface Me {
  engine: Engine
  userId: string
}

/** `unsaved`: it all works, but nobody has shown that they have the recovery key. */
export type RecoveryState = EncryptionStatus | 'unsaved'

/** Null while the engine is still finding out. */
export const useRecovery = ({engine, userId}: Me): RecoveryState | null => {
  const [status, setStatus] = useState<EncryptionStatus | null>(null)
  useEffect(() => watchEncryptionStatus(engine, setStatus), [engine])
  const unsaved = useSyncExternalStore(watchUnsavedKey, () => isKeyUnsaved(userId))
  return status === 'ready' && unsaved ? 'unsaved' : status
}

/** Runs something that can fail, and keeps the reason, in words for the person. The engine's own are for the log. */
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
      setError(e instanceof EngineError ? 'That didn’t work. Check your connection and try again.' : (e as Error).message)
    }
    setBusy(false)
  }
  return {busy, error, attempt}
}
