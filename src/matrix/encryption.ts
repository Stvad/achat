import {Method, type MatrixClient, type SecretStorage} from 'matrix-js-sdk'
import type {CryptoBackend} from 'matrix-js-sdk/lib/common-crypto/CryptoBackend'
import {CryptoEvent, decodeRecoveryKey, deriveRecoveryKeyFromPassphrase, type CryptoCallbacks} from 'matrix-js-sdk/lib/crypto-api'

export type EncryptionStatus =
  /** This device is verified and can read history from the key backup. */
  | 'ready'
  /** The account has a recovery key; this device needs it. */
  | 'locked'
  /** The account never set up recovery. Element can do that; achat can't yet. */
  | 'no-recovery'

/** Holds the secret-storage key only while an unlock is running. */
export class RecoveryKeyHolder {
  private held: {id: string; key: Uint8Array<ArrayBuffer>} | null = null

  readonly callbacks: CryptoCallbacks = {
    getSecretStorageKey: async ({keys}) => (this.held && this.held.id in keys ? [this.held.id, this.held.key] : null),
  }

  async using<T>(id: string, key: Uint8Array<ArrayBuffer>, run: () => Promise<T>): Promise<T> {
    this.held = {id, key}
    try {
      return await run()
    } finally {
      this.held = null
    }
  }
}

export const encryptionStatus = async (client: MatrixClient): Promise<EncryptionStatus> => {
  const crypto = client.getCrypto()!
  const device = await crypto.getDeviceVerificationStatus(client.getSafeUserId(), client.getDeviceId()!)
  if (device?.crossSigningVerified && (await crypto.getSessionBackupPrivateKey())) return 'ready'
  return (await client.secretStorage.getDefaultKeyId()) ? 'locked' : 'no-recovery'
}

/** Reports the status now and whenever it may have changed. Unlocking finishes before the
 *  server has echoed this device's new signature, so a single check would still say `locked`. */
export const watchEncryptionStatus = (client: MatrixClient, report: (status: EncryptionStatus) => void): (() => void) => {
  let latest = 0
  const check = async () => {
    const mine = ++latest
    const status = await encryptionStatus(client)
    if (mine === latest) report(status)
  }
  const events = [CryptoEvent.DevicesUpdated, CryptoEvent.UserTrustStatusChanged, CryptoEvent.KeysChanged, CryptoEvent.KeyBackupStatus] as const
  events.forEach(event => client.on(event, check))
  void check()
  return () => {
    latest = Infinity
    events.forEach(event => client.off(event, check))
  }
}

const toKey = async (input: string, info: SecretStorage.SecretStorageKeyDescription): Promise<Uint8Array<ArrayBuffer> | null> => {
  try {
    return decodeRecoveryKey(input)
  } catch {
    const {passphrase} = info
    return passphrase
      ? deriveRecoveryKeyFromPassphrase(input, passphrase.salt, passphrase.iterations, passphrase.bits)
      : null
  }
}

/** Verifies this device and connects the key backup, given a recovery key or passphrase. */
export const unlockWithRecoveryKey = async (client: MatrixClient, holder: RecoveryKeyHolder, input: string): Promise<void> => {
  const stored = await client.secretStorage.getKey()
  if (!stored) throw new Error('This account has no recovery key set up.')
  const [id, info] = stored
  const key = await toKey(input.trim(), info)
  if (!key || !(await client.secretStorage.checkKey(key, info))) throw new Error('That recovery key doesn’t match this account.')
  const crypto = client.getCrypto()!
  // Right after signing in, the account's own public keys may not have arrived yet, and importing
  // the private ones fails without them.
  await crypto.userHasCrossSigningKeys(client.getSafeUserId(), true)
  await holder.using(id, key, async () => {
    await crypto.bootstrapCrossSigning({})
    await crypto.loadSessionBackupPrivateKeyFromSecretStorage()
  })
  await crypto.checkKeyBackupAndEnable()
}

type BackupSessions = Parameters<Awaited<ReturnType<CryptoBackend['getBackupDecryptor']>>['decryptSessions']>[0]

/** Gets every backed-up key of one room in a single request. Left alone, the SDK asks for keys
 *  one by one from a queue shared by all rooms, so the room being read waits behind the rest.
 *  False means the backup isn't unlocked yet. */
export const fetchRoomKeys = async (client: MatrixClient, roomId: string): Promise<boolean> => {
  const crypto = client.getCrypto() as CryptoBackend
  const privateKey = await crypto.getSessionBackupPrivateKey()
  const info = privateKey && (await crypto.getKeyBackupInfo())
  if (!privateKey || !info?.version) return false
  const {sessions} = await client.http.authedRequest<{sessions: BackupSessions}>(
    Method.Get, `/room_keys/keys/${encodeURIComponent(roomId)}`, {version: info.version})
  const decryptor = await crypto.getBackupDecryptor(info, privateKey)
  try {
    const keys = await decryptor.decryptSessions(sessions)
    await crypto.importBackedUpRoomKeys(keys.map(key => ({...key, room_id: roomId})), info.version)
  } finally {
    decryptor.free()
  }
  return true
}
