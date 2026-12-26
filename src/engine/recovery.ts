import {EngineError, type Engine} from './engine'
import type {EncryptionStatusView, IdentityResetStep} from './generated/protocol'
import {forgetUnsavedKey, noteUnsavedKey} from './unsavedKey'

export type EncryptionStatus =
  /** This device is verified and can read history from the key backup. */
  | 'ready'
  /** The account has a recovery key; this device needs it. */
  | 'locked'
  /** The account has no keys at all. */
  | 'new'
  /** This device holds the account's keys, but there's no recovery key for them. */
  | 'unfinished'
  /** The account has keys, but neither this device nor a recovery key does. */
  | 'stranded'

/** Null while the engine is still finding out. */
export const toEncryptionStatus = (status: EncryptionStatusView): EncryptionStatus | null => {
  const {verification, recovery, cross_signing_ready: holdsKeys, backup_unlocked: readsBackup} = status
  if (recovery === 'unknown') return null
  // An account without an identity has nothing that could be verified.
  if (recovery === 'disabled') return verification === 'unknown' ? 'new' : verification === 'verified' && holdsKeys ? 'unfinished' : 'stranded'
  if (verification === 'unknown') return null
  return verification === 'verified' && readsBackup ? 'ready' : 'locked'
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
  forgetUnsavedKey() // they have one that works
}

/** What the account has, asked of the server now. Rejects unless all of it is known: not knowing
 *  must never pass for "there is none". */
const readAccount = async ({rpc}: Engine, userId: string) => {
  const [{verification}, backup, recoveryKey, status] = await Promise.all([
    rpc.encryption.userSecurity({user_id: userId}),
    rpc.encryption.keyBackupStatus(),
    rpc.account.data({event_type: 'm.secret_storage.default_key'}),
    rpc.encryption.status(),
  ])
  const hasIdentity = verification !== 'unknown'
  const hasBackup = backup.cloud_keys !== null
  // Account data can't be deleted, so one that was taken away is an empty object.
  const hasRecoveryKey = recoveryKey !== null && JSON.stringify(recoveryKey) !== '{}'
  const holdsIdentity = status.verification === 'verified' && status.cross_signing_ready
  return {
    hasNothing: !hasIdentity && !hasBackup && !hasRecoveryKey,
    lacksOnlyRecoveryKey: holdsIdentity && !hasRecoveryKey && (!hasBackup || backup.can_restore),
    /** The account's keys are the ones on this device. */
    isOurs: holdsIdentity && hasRecoveryKey && backup.can_restore,
  }
}

const HAS_KEYS = 'Your account already has encryption keys, perhaps made on another device just now. Nothing was changed.'
const NOT_OURS = 'Another of your devices set this up at the same time, so this key doesn’t work. Use the one from there.'
const NOT_ALL_HERE = 'This device doesn’t have all of your account’s keys, so it can’t make a new recovery key. Nothing was changed.'

/** Two devices can both be told that they created the keys, while only the last one did. */
const makeKey = async (engine: Engine, userId: string, make: () => Promise<string>): Promise<string> => {
  noteUnsavedKey(userId)
  const key = await make()
  // Without an answer the key may still be good, and `confirmKeySaved` asks again.
  const now = await readAccount(engine, userId).catch(() => null)
  if (now && !now.isOurs) throw new Error(NOT_OURS)
  return key
}

const createKeys = async ({rpc}: Engine): Promise<string> => {
  const outcome = await rpc.encryption.resetIdentity()
  if (outcome.step === 'done') return outcome.recovery_key
  // The server asks only before replacing an identity, so there is one since we looked.
  await rpc.encryption.cancelIdentityReset()
  throw new Error(HAS_KEYS)
}

/** For an account without keys, or to finish what was begun on this device. Resolves to the recovery
 *  key, which can't be had again. Never replaces anything. */
export const createRecoveryKey = async (engine: Engine, userId: string): Promise<string> => {
  const {hasNothing, lacksOnlyRecoveryKey} = await readAccount(engine, userId)
  if (hasNothing) return makeKey(engine, userId, () => createKeys(engine))
  if (lacksOnlyRecoveryKey) return makeKey(engine, userId, () => engine.rpc.encryption.enableRecovery({resume_backup: true}))
  throw new Error(HAS_KEYS)
}

/** A new recovery key for the same keys. The old one stops working. */
export const replaceRecoveryKey = async (engine: Engine, userId: string): Promise<string> => {
  // The engine would also do it with keys missing or outdated, and the new key would open nothing.
  if (!(await readAccount(engine, userId)).isOurs) throw new Error(NOT_ALL_HERE)
  return makeKey(engine, userId, () => engine.rpc.encryption.resetRecoveryKey({}))
}

/** Rejects when the key turns out not to be the account's. */
export const confirmKeySaved = async (engine: Engine, userId: string): Promise<void> => {
  if (!(await readAccount(engine, userId)).isOurs) throw new Error(NOT_OURS)
  forgetUnsavedKey()
}

/** Replaces the account's keys and deletes its backup, for someone who has lost every way to them.
 *  Unless it's `done`, nothing happened yet, and `finishStartingOver` goes on. */
export const startOver = async (engine: Engine, userId: string): Promise<IdentityResetStep> => {
  noteUnsavedKey(userId)
  const outcome = await engine.rpc.encryption.resetIdentity()
  if (outcome.step === 'approve' && !outcome.url.startsWith('https://')) {
    await engine.rpc.encryption.cancelIdentityReset()
    throw new Error('The server didn’t say where to approve this.')
  }
  return outcome
}

/** With the password, or while the person approves it on the server's page, for up to two minutes.
 *  After a failure it can be called again. */
export const finishStartingOver = async (engine: Engine, userId: string, password?: string): Promise<string> => {
  try {
    return await makeKey(engine, userId, () => engine.rpc.encryption.continueIdentityReset({password}))
  } catch (error) {
    if (error instanceof EngineError && error.code === 'denied') throw new Error('That password isn’t right.', {cause: error})
    throw error
  }
}

export const cancelStartingOver = async ({rpc}: Engine): Promise<void> => {
  await rpc.encryption.cancelIdentityReset()
}
