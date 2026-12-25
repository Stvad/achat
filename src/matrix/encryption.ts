import type {MatrixClient, SecretStorage} from 'matrix-js-sdk'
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
  await holder.using(id, key, async () => {
    await crypto.bootstrapCrossSigning({})
    await crypto.loadSessionBackupPrivateKeyFromSecretStorage()
  })
  await crypto.checkKeyBackupAndEnable()
}
