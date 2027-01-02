import {EngineError, type Engine} from './engine'
import type {EncryptionStatusView, IdentityResetStep, SessionInfo, SigningKeysView} from './generated/protocol'
import {fitsDescription} from './recoveryKey'
import {forgetUnsavedKey, isKeyUnsaved, noteUnsavedKey} from './unsavedKey'

/** Whose keys these are, on this device. */
export interface Me {
  engine: Engine
  session: SessionInfo
}

export type {IdentityResetStep}

export type EncryptionStatus =
  /** This device is verified and can read history from the key backup. */
  | 'ready'
  /** The account has a recovery key; this device needs it. */
  | 'locked'
  /** This device holds the account's keys, but uses no backup: comparing emoji gave it no key for that, or another app
   *  replaced, deleted or turned off the backup. New keys aren't backed up then. */
  | 'unopened'
  /** The account has no keys at all. */
  | 'new'
  /** This device holds the account's keys, but there's no recovery key for them. */
  | 'unfinished'
  /** The account has keys, but neither this device nor a recovery key does. */
  | 'stranded'

/** Null while the engine is still finding out. */
export const toEncryptionStatus = (status: EncryptionStatusView): EncryptionStatus | null => {
  const {verification, recovery, backup_unlocked: readsBackup} = status
  if (recovery === 'unknown') return null
  // An account without an identity has nothing that could be verified.
  if (recovery === 'disabled') return verification === 'unknown' ? 'new' : holdsKeys(status) ? 'unfinished' : 'stranded'
  if (verification === 'unknown') return null
  if (verification === 'verified' && readsBackup) return 'ready'
  return holdsKeys(status) ? 'unopened' : 'locked'
}

/** With all three of the account's signing keys, a device can sign others. */
const canSign = ({master, self_signing, user_signing}: SigningKeysView): boolean => master && self_signing && user_signing

/** Whether this device can verify others, which then get the account's keys from it. */
export const holdsKeys = ({verification, signing_keys}: EncryptionStatusView): boolean => verification === 'verified' && canSign(signing_keys)

/** Whether this device needs the account's keys from another one. A verified one does only if the engine's status names none, because a
 *  comparison ended before they came. The status leaves some out: the key of a backup that was deleted or replaced, those of rooms, and
 *  that of a dehydrated device. Whoever would get them has to show the same emoji first. */
export const lacksKeys = ({verification, backup_unlocked, signing_keys, account_data_key}: EncryptionStatusView): boolean =>
  !canSign(signing_keys) && (verification === 'unverified' || (verification === 'verified' && !backup_unlocked && !account_data_key && !Object.values(signing_keys).some(Boolean)))

/** What the engine says about this device's keys, now and whenever it changes. */
export const watchEncryption = (engine: Engine, report: (status: EncryptionStatusView) => void): (() => void) => {
  let told = false
  const stop = engine.onEvent(event => {
    if (event.type !== 'encryption_status') return
    told = true
    report(event.status)
  })
  // An event that arrives first is newer than this answer.
  engine.rpc.encryption.status().then(status => told || report(status), e => console.warn(e))
  return stop
}
export const watchEncryptionStatus = (engine: Engine, report: (status: EncryptionStatus | null) => void): (() => void) =>
  watchEncryption(engine, status => report(toEncryptionStatus(status)))

const REFUSALS: Partial<Record<string, string>> = {
  denied: 'That recovery key doesn’t match this account.',
  key_storage_out_of_sync: 'The key is right, but the account’s stored keys are incomplete. Element can repair them.',
}

/** How the account's key backup stands to a recovery key that is right otherwise. */
export type Backup =
  | 'opened'
  /** There is one, but this key doesn't open it. It may hold the only copy of some keys. */
  | 'closed'
  /** The account has none. */
  | 'none'
  /** The key opens it, but another app turned it off for the whole account. */
  | 'off'

const recover = async ({rpc}: Engine, key: string, isWanted: boolean): Promise<Backup> => {
  try {
    await rpc.encryption.recoverIdentity({recovery_key: key.trim(), turn_on_backup: isWanted})
  } catch (error) {
    const refusal = error instanceof EngineError && REFUSALS[error.code]
    throw refusal ? new Error(refusal, {cause: error}) : error
  }
  const {cloud_keys: inBackup, can_restore: opens} = await rpc.encryption.keyBackupStatus()
  if (!opens) return inBackup === null ? 'none' : 'closed'
  return await isTurnedOff(rpc) ? 'off' : 'opened'
}

/** The account's own wish, which the engine heeds a moment after it opened the backup. */
const isTurnedOff = async ({account}: Engine['rpc']): Promise<boolean> => {
  const wish = await account.data({event_type: 'm.key_backup'})
  if (wish !== null) return dig(wish, 'enabled') === false
  return dig(await account.data({event_type: 'm.org.matrix.custom.backup_disabled'}), 'disabled') === true
}

/** The engine's own key, which encrypts the reminders and own extensions. */
const ENGINE_KEY = 'dev.zirco.msc4483.account_data.key'
/** Whether the account's recovery key opens that too. One doesn't that another app made, or that was made while the engine couldn't read its key. */
const opensEngineKey = async ({account}: Engine['rpc']): Promise<boolean> => {
  const [current, secret] = await Promise.all(['m.secret_storage.default_key', ENGINE_KEY].map(type => account.data({event_type: type})))
  const id = dig(current, 'key')
  return typeof id === 'string' && dig(secret, 'encrypted', id) !== undefined
}
/** Once they have shown that they have the recovery key. If it doesn't open everything, they still need another.
 *  The note stays if nobody can say, so one lost answer isn't enough for that. */
const forgetIfComplete = async ({engine, session}: Me) => {
  const isComplete = () => opensEngineKey(engine.rpc)
  if (isKeyUnsaved(session.user_id) && await isComplete().catch(isComplete).catch(() => false)) forgetUnsavedKey()
}

/** Verifies this device and connects the key backup, given a recovery key or passphrase. Changes nothing
 *  about the backup: if that isn't `opened`, only the person can decide on a new one. */
export const unlockWithRecoveryKey = async (me: Me, key: string): Promise<Backup> => {
  const backup = await recover(me.engine, key, false)
  if (backup === 'opened' || backup === 'off') await forgetIfComplete(me)
  // With the key, the account has signed this device. The server drops the signature of one that it doesn't know yet, and nothing sends that again.
  // Whatever goes wrong here, the messages are open already.
  const identity = await onceKnown(() => askForIdentity(me).catch(() => null)).catch(() => null)
  if (identity && !identity.signedThisDevice) await recover(me.engine, key, false).catch(error => console.warn('This device couldn’t be signed again', error))
  return backup
}

/** Longer than it takes to make a backup, so that devices that got into each other's way go on one after the other. */
const PAUSE_MS = 4000

/** Turns the backup on. If this recovery key doesn't open it, that takes a new one. The server keeps
 *  the old one, but nothing uses it any more. */
export const turnOnBackup = async (me: Me, key: string): Promise<void> => {
  const {engine, session} = me
  const {encryption, account} = engine.rpc
  const wasUnsaved = isKeyUnsaved(session.user_id)
  /** Whether this device can read the backup, and what the account keeps for the recovery key, sealed as it is. */
  const look = async () => {
    const [{can_restore: opens}, kept] = await Promise.all([encryption.keyBackupStatus(), account.data({event_type: 'm.megolm_backup.v1'})])
    return {opens, kept: JSON.stringify(kept)}
  }
  const before = await look()
  // If it stops half-way, this key may not open the new backup. If this one is open, there won't be a new one.
  if (!before.opens) noteUnsavedKey(session.user_id)
  try {
    const isOn = async (mayMakeOne: boolean) => await recover(engine, key, mayMakeOne) === 'opened'
    // Of two devices at the same moment, the one whose backup is replaced can still store its key for it. The other
    // then has a backup that the recovery key doesn't open. So each looks again, which also puts that right.
    const turnOn = async () => await isOn(true) && await isOn(false).catch(() => isOn(false))
    if (!(await turnOn())) {
      noteUnsavedKey(session.user_id)
      await new Promise(resolve => setTimeout(resolve, PAUSE_MS * (1 + 3 * Math.random())))
      if (!(await turnOn())) throw new Error('The backup isn’t on yet. Try again in a moment.')
    }
    if (wasUnsaved) await forgetIfComplete(me)
    else forgetUnsavedKey()
  } catch (error) {
    const now = await look().catch(() => null)
    const isAsBefore = now && !now.opens && now.kept === before.kept
    if (isAsBefore && !wasUnsaved) forgetUnsavedKey()
    throw error
  }
}

const ANSWER_MS = 30_000
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const dig = (value: unknown, ...path: string[]): unknown => path.reduce((at, name) => (isObject(at) ? at[name] : undefined), value)

const UNCLEAR = 'The server didn’t say what your account has. Try again in a moment.'
/** Right after signing in, this device's own keys can still be on their way to the server. */
const OWN_KEYS_MS = 20_000
const LOOK_AGAIN_MS = 500

/** Asked of the server itself, because the engine answers from what it last heard. Null while the server doesn't know this device's keys. */
const askForIdentity = async ({engine, session: {homeserver, user_id: me, device_id: device}}: Me) => {
  const response = await fetch(new URL('/_matrix/client/v3/keys/query', homeserver), {
    method: 'POST',
    headers: {'Authorization': `Bearer ${await engine.rpc.session.accessToken()}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({device_keys: {[me]: []}}),
    signal: AbortSignal.timeout(ANSWER_MS),
  })
  const answer: unknown = response.ok ? await response.json() : null
  const devices = dig(answer, 'device_keys')
  if (!isObject(devices)) throw new Error(UNCLEAR)
  // Whatever else is missing means that there is none, so be sure that this is an answer.
  const thisDevice = dig(devices, me, device)
  if (!isObject(thisDevice)) return null
  const signingKeys = Object.keys(dig(answer, 'self_signing_keys', me, 'keys') ?? {})
  return {
    exists: dig(answer, 'master_keys', me) !== undefined || signingKeys.length > 0,
    signedThisDevice: signingKeys.some(key => dig(thisDevice, 'signatures', me, key) !== undefined),
  }
}

const lookAtAccount = async (me: Me) => {
  const {encryption, account} = me.engine.rpc
  const [backup, recoveryKey, status] = await Promise.all([
    encryption.keyBackupStatus(), account.data({event_type: 'm.secret_storage.default_key'}), encryption.status(),
  ])
  const identity = await askForIdentity(me) // last, because the calls before it renew the token
  if (!identity) return null
  const hasBackup = backup.cloud_keys !== null
  // Account data can't be deleted, so one that was taken away is an empty object.
  const hasRecoveryKey = recoveryKey !== null && JSON.stringify(recoveryKey) !== '{}'
  const holdsIdentity = holdsKeys(status) && identity.signedThisDevice
  return {
    hasNothing: !identity.exists && !hasBackup && !hasRecoveryKey,
    hasRecoveryKey,
    recoveryKeyId: dig(recoveryKey, 'key'),
    /** Nothing the account has is missing on this device. */
    isAllHere: holdsIdentity && (!hasBackup || backup.can_restore),
    holdsEverything: holdsIdentity && backup.can_restore,
  }
}

/** Looks until the server knows this device. */
const onceKnown = async <T>(look: () => Promise<T | null>, waitsMs = OWN_KEYS_MS): Promise<T> => {
  for (const started = Date.now(); ;) {
    const found = await look()
    if (found) return found
    if (Date.now() - started >= waitsMs) throw new Error(UNCLEAR)
    await new Promise(resolve => setTimeout(resolve, LOOK_AGAIN_MS))
  }
}
/** What the account has, as the server says now. Rejects unless all of it is known: not knowing
 *  must never pass for "there is none". Each look is at everything, so nothing in it is older than the wait. */
const readAccount = (me: Me, {waitsMs = OWN_KEYS_MS} = {}) => onceKnown(() => lookAtAccount(me), waitsMs)

const HAS_KEYS = 'Your account already has encryption keys, perhaps made on another device just now. Nothing was changed.'
const NOT_ALL_HERE = 'This device doesn’t have all of your account’s keys, so it can’t make a new recovery key. Nothing was changed.'
const DOESNT_WORK = 'This key doesn’t open everything in your account. If another of your devices has made a newer one, use that. Otherwise go back and make another here.'

const makeKey = ({session}: Me, make: () => Promise<string>): Promise<string> => {
  noteUnsavedKey(session.user_id)
  return make()
}

const createKeys = async ({rpc}: Engine): Promise<string> => {
  const outcome = await rpc.encryption.resetIdentity()
  if (outcome.step === 'done') return outcome.recovery_key
  // The server asks only before replacing an identity, so there is one since we looked.
  await rpc.encryption.cancelIdentityReset()
  throw new Error(HAS_KEYS)
}

/** Keeps the identity and the backup, or makes a backup if there's none. Only an earlier recovery key stops working. */
const makeKeyForWhatIsHere = (me: Me): Promise<string> =>
  makeKey(me, () => me.engine.rpc.encryption.enableRecovery({resume_backup: true}))

/** For an account without keys, or to finish what was begun on this device. Resolves to the recovery
 *  key, which can't be had again. Never replaces anything. */
export const createRecoveryKey = async (me: Me): Promise<string> => {
  const account = await readAccount(me)
  if (account.hasNothing) return makeKey(me, () => createKeys(me.engine))
  if (account.isAllHere && !account.hasRecoveryKey) return makeKeyForWhatIsHere(me)
  throw new Error(HAS_KEYS)
}

/** A new recovery key for the same keys. The old one stops working. */
export const replaceRecoveryKey = async (me: Me): Promise<string> => {
  const account = await readAccount(me)
  // The engine would also do it with keys missing or outdated, and the new key would open nothing.
  if (!account.isAllHere) throw new Error(NOT_ALL_HERE)
  return makeKeyForWhatIsHere(me)
}

/** What a recovery key has to open. */
const SECRETS = ['m.cross_signing.master', 'm.cross_signing.self_signing', 'm.cross_signing.user_signing', 'm.megolm_backup.v1', ENGINE_KEY]

/** Rejects unless the key opens the account as it is now. Being told that it was made isn't enough:
 *  of two devices that make one at the same moment, both are told so. */
export const confirmKeySaved = async (me: Me, key: string): Promise<void> => {
  const {holdsEverything, recoveryKeyId: id} = await readAccount(me)
  const read = (type: string) => me.engine.rpc.account.data({event_type: type})
  if (!holdsEverything || typeof id !== 'string' || !(await fitsDescription(key, await read(`m.secret_storage.key.${id}`)))
    || !(await Promise.all(SECRETS.map(read))).every(secret => dig(secret, 'encrypted', id) !== undefined)) throw new Error(DOESNT_WORK)
  forgetUnsavedKey()
}

/** For someone who can't find their recovery key. Where this device still has everything, it only
 *  makes a new one. Otherwise it replaces the account's keys and deletes its backup. Unless the
 *  outcome is `done`, nothing happened yet, and `finishStartingOver` goes on. */
export const startOver = async (me: Me): Promise<IdentityResetStep> => {
  const {encryption} = me.engine.rpc
  const account = await readAccount(me, {waitsMs: 0}) // or keys could be replaced when they have left the screen again
  if (account.isAllHere) return {step: 'done', recovery_key: await makeKeyForWhatIsHere(me)}
  const wasUnsaved = isKeyUnsaved(me.session.user_id)
  noteUnsavedKey(me.session.user_id)
  const outcome = await encryption.resetIdentity()
  if (outcome.step !== 'done' && !wasUnsaved) forgetUnsavedKey() // nothing happened yet
  if (outcome.step === 'approve' && !outcome.url.startsWith('https://')) {
    await encryption.cancelIdentityReset()
    throw new Error('The server didn’t say where to approve this.')
  }
  return outcome
}

export class WrongPassword extends Error {}

/** With the password, or while the person approves it on the server's page, for up to two minutes.
 *  After any failure but `WrongPassword`, call `startOver` again: it may have stopped half-way. */
export const finishStartingOver = async (me: Me, password?: string): Promise<string> => {
  const wasUnsaved = isKeyUnsaved(me.session.user_id)
  try {
    return await makeKey(me, () => me.engine.rpc.encryption.continueIdentityReset({password}))
  } catch (error) {
    if (!(error instanceof EngineError) || error.code !== 'denied') throw error
    if (!wasUnsaved) forgetUnsavedKey() // nothing happened yet
    throw new WrongPassword('That password isn’t right.', {cause: error})
  }
}

/** Does nothing when there's nothing to call off. */
export const cancelStartingOver = async ({engine}: Me): Promise<void> => {
  await engine.rpc.encryption.cancelIdentityReset()
}
