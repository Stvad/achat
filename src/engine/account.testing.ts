import {EngineError, type Engine} from './engine'

/** One set of keys. Only the same object is the same key. */
type Keys = object
/** Waits, or fails, wherever the real one talks to the server. */
export type Turn = (call: string) => Promise<void>

/** A Matrix account on its server, as far as encryption goes, behaving as measured with Synapse
 *  1.167 and our engine on 2026-12-26. */
export class Account {
  identity: Keys | null = null
  backup: Keys | null = null
  /** What the current recovery key opens. */
  stored: {key: string; identity: Keys | null; backup: Keys | null} | null = null
  /** Someone approved a replacement a moment ago, so the server asks nothing. */
  replaceable = false
  private made = 0

  opens = (key: string) => this.stored?.key === key && this.identity !== null && this.stored.identity === this.identity
    && this.backup !== null && this.stored.backup === this.backup

  /** Another app set all of it up earlier. */
  static complete = () => {
    const account = new Account()
    account.identity = {}
    account.backup = {}
    account.stored = {key: 'from before', identity: account.identity, backup: account.backup}
    return account
  }

  device(turn: Turn = async () => {}) {
    const device = {identity: null as Keys | null, backup: null as Keys | null, calls: [] as string[]}
    let pending = false
    /** The server does it, or not, and the answer arrives, or not. */
    const ask = async <T>(call: string, act: () => T): Promise<T> => {
      device.calls.push(call)
      await turn(call)
      const answer = act()
      await turn(`${call} answered`)
      return answer
    }
    // Syncing tells a device that its keys were replaced.
    const own = () => (device.identity === this.identity ? device.identity : null)
    const storeKeys = async () => {
      const key = `key ${++this.made}`
      await ask('store', () => { this.stored = {key, identity: own(), backup: device.backup} })
      return key
    }
    const enable = async () => {
      if (!device.backup || device.backup !== this.backup) {
        if (await ask('look for a backup', () => this.backup)) throw new EngineError('enable', '{"code":"backup_exists"}')
        const backup = {}
        await ask('create the backup', () => { this.backup = backup })
        device.backup = backup
      }
      return storeKeys()
    }
    const replace = async (allowed: boolean) => {
      const identity = {}
      const accepted = await ask('upload the identity', () => {
        if (this.identity && !this.replaceable && !allowed) return false
        this.identity = identity
        return true
      })
      if (!accepted) return false
      device.identity = identity
      await ask('delete the backups', () => { this.backup = this.stored = null })
      return true
    }
    const encryption = {
      userSecurity: () => ask('see identity', () => ({verification: !this.identity ? 'unknown' : own() ? 'verified' : 'unverified'})),
      keyBackupStatus: () => ask('see backup', () => ({cloud_keys: this.backup ? 0 : null, can_restore: this.backup !== null && this.backup === device.backup})),
      status: async () => ({verification: !this.identity ? 'unknown' : own() ? 'verified' : 'unverified', cross_signing_ready: own() !== null}),
      resetIdentity: async () => {
        if (await replace(false)) return {step: 'done', recovery_key: await enable()}
        pending = true
        return {step: 'password'}
      },
      cancelIdentityReset: async () => { pending = false },
      continueIdentityReset: async ({password}: {password?: string}) => {
        if (!pending) throw new EngineError('continue', '{"code":"unavailable"}')
        if (password !== 'right') throw new EngineError('continue', '{"code":"denied"}')
        await replace(true)
        pending = false
        return enable()
      },
      enableRecovery: enable,
      resetRecoveryKey: storeKeys,
      recoverIdentity: async ({recovery_key: key}: {recovery_key: string}) => {
        if (!this.opens(key)) throw new EngineError('recover', '{"code":"denied"}')
        ;[device.identity, device.backup] = [this.identity, this.backup]
      },
    }
    const data = () => ask('see recovery key', () => this.stored && {key: this.stored.key})
    return Object.assign(device, {engine: {rpc: {encryption, account: {data}}} as unknown as Engine})
  }
}
