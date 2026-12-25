import {EngineError, type Engine} from './engine'
import type {EncryptionStatusView} from './generated/protocol'

export type EncryptionStatus =
  /** This device is verified and can read history from the key backup. */
  | 'ready'
  /** The account has a recovery key; this device needs it. */
  | 'locked'
  /** The account never set up recovery. Element can do that; achat can't yet. */
  | 'no-recovery'

/** Null while the engine is still finding out. */
export const toEncryptionStatus = ({verification, recovery, backup_unlocked}: EncryptionStatusView): EncryptionStatus | null => {
  if (verification === 'verified' && backup_unlocked) return 'ready'
  if (verification === 'unknown' || recovery === 'unknown') return null
  return recovery === 'disabled' ? 'no-recovery' : 'locked'
}

export const watchEncryptionStatus = (engine: Engine, report: (status: EncryptionStatus | null) => void): (() => void) => {
  let told = false
  const stop = engine.onEvent(event => {
    if (event.type !== 'encryption_status') return
    told = true
    report(toEncryptionStatus(event.status))
  })
  // An event that arrives first is newer than this answer.
  engine.rpc.encryption.status().then(status => told || report(toEncryptionStatus(status)), e => console.warn(e))
  return stop
}

const REFUSALS: Partial<Record<string, string>> = {
  denied: 'That recovery key doesn’t match this account.',
  key_storage_out_of_sync: 'The key is right, but the account’s stored keys are incomplete. Element can repair them.',
}

/** Verifies this device and connects the key backup, given a recovery key or passphrase. */
export const unlockWithRecoveryKey = async (engine: Engine, key: string): Promise<void> => {
  try {
    await engine.rpc.encryption.recoverIdentity({recovery_key: key.trim()})
  } catch (error) {
    const refusal = error instanceof EngineError && REFUSALS[error.code]
    throw refusal ? new Error(refusal, {cause: error}) : error
  }
}
