import {EngineError, type Engine} from './engine'
import type {Me} from './recovery'
import {checkValue} from './recoveryKey'
import {signingKeys} from './status.testing'

/** One set of keys. Only the same object is the same key. */
type Keys = object
const names = new WeakMap<Keys, string>()
let named = 0
const nameOf = (keys: Keys | null) => {
  if (keys && !names.has(keys)) names.set(keys, `sealed ${++named}`)
  return keys && names.get(keys)
}
/** Waits, or fails, wherever the real one talks to the server. */
export type Turn = (call: string) => Promise<void>

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const makeRecoveryKey = async (n: number) => {
  const bytes = new Uint8Array(32).fill(n + 1)
  const all = [0x8b, 0x01, ...bytes]
  let number = [...all, all.reduce((sum, byte) => sum ^ byte, 0)].reduce((sum, byte) => sum * 256n + BigInt(byte), 0n)
  let text = ''
  for (; number; number /= 58n) text = ALPHABET[Number(number % 58n)] + text
  const iv = btoa('0123456789abcdef')
  return {text, id: `id${n}`, description: {iv, mac: await checkValue(bytes, iv)}}
}
/** Recovery keys, and what an account keeps about them. Made beforehand, or making one would take a
 *  moment that no test can see coming. */
const recoveryKeys = await Promise.all(Array.from({length: 12}, (_, n) => makeRecoveryKey(n)))

/** A Matrix account on its server, as far as encryption goes, behaving like Synapse 1.167 and our engine. */
export class Account {
  identity: Keys | null = null
  backup: Keys | null = null
  /** The id of the current recovery key. */
  current: string | null = null
  /** What each recovery key opens, by its id. */
  secrets = {identity: {} as Record<string, Keys | null>, backup: {} as Record<string, Keys | null>}
  private readonly descriptions: Record<string, object> = {}
  private readonly ids: Record<string, string> = {}
  private readonly devices: {signedBy: Keys | null; ask: <T>(call: string, act: () => T) => Promise<T>}[] = []
  /** Someone approved a replacement a moment ago, so the server asks nothing. */
  replaceable = false
  /** Another app turned the backup off, for the whole account. */
  isBackupOff = false
  /** Keys of backups that the account uses no more, which the recovery key still opens. */
  readonly keptAside = new Set<Keys>()
  private made = 0

  opens(text: string) {
    return this.opensIdentity(text) && !!this.backup && this.secrets.backup[this.ids[text]] === this.backup
  }
  private opensIdentity(text: string) {
    const id = this.ids[text]
    return id !== undefined && id === this.current && !!this.identity && this.secrets.identity[id] === this.identity
  }

  /** Another app sets all of it up, or replaces it. Resolves to its recovery key. */
  async setUpElsewhere() {
    ;[this.identity, this.backup] = [{}, {}]
    return this.replaceKeyElsewhere()
  }
  async replaceKeyElsewhere() {
    const {text, id, description} = recoveryKeys[++this.made]
    this.ids[text] = id
    this.descriptions[id] = description
    ;[this.secrets.identity[id], this.secrets.backup[id], this.current] = [this.identity, this.backup, id]
    return text
  }

  /** Stands in for `fetch`: the server's own answer about identities. */
  readonly fetch = async (_url: URL, {headers}: {headers: {Authorization: string}}) => {
    const n = Number(headers.Authorization.split(' ').at(-1))
    const {ask, signedBy} = this.devices[n]
    return Response.json(await ask('see identity', () => ({
      device_keys: {'@me:x': {[`D${n}`]: {signatures: {'@me:x': signedBy && signedBy === this.identity ? {ssk: 'signature'} : {}}}}},
      ...(this.identity && {master_keys: {'@me:x': {keys: {}}}, self_signing_keys: {'@me:x': {keys: {ssk: 'key'}}}}),
    })))
  }

  /** It hears nothing of what others do, except by asking. The server drops the signature of a device whose own keys it doesn't have yet. */
  device(turn: Turn = async () => {}, isKnown = () => true) {
    const calls: string[] = []
    /** The server does it, or not, and the answer arrives, or not. */
    const ask = async <T>(call: string, act: () => T): Promise<T> => {
      calls.push(call)
      await turn(call)
      const answer = act()
      await turn(`${call} answered`)
      return answer
    }
    const here = {identity: null as Keys | null, backup: null as Keys | null}
    const known = {signedBy: null as Keys | null, ask}
    const n = this.devices.push(known) - 1
    let pending = false

    const storeSecret = async (kind: 'identity' | 'backup', id: string) => {
      const others = await ask('read a secret', () => ({...this.secrets[kind]}))
      await ask('store', () => { this.secrets[kind] = {...others, [id]: here[kind]} })
    }
    const enable = async () => {
      if (!here.backup) {
        if (await ask('look for a backup', () => this.backup)) throw new EngineError('enable', '{"code":"backup_exists"}')
        const backup = {}
        await ask('create the backup', () => { this.backup = backup })
        here.backup = backup
      }
      const {text, id, description} = recoveryKeys[++this.made]
      await ask('store', () => { this.descriptions[id] = description; this.ids[text] = id })
      await storeSecret('identity', id)
      await storeSecret('backup', id)
      await ask('switch the recovery key', () => { this.current = id })
      return text
    }
    const replace = async (allowed: boolean) => {
      const identity = {}
      const accepted = await ask('upload the identity', () => {
        if (this.identity && !this.replaceable && !allowed) return false
        this.identity = identity
        return true
      })
      if (!accepted) return false
      here.identity = known.signedBy = identity
      await ask('delete the backups', () => { this.backup = this.current = null })
      here.backup = null
      return true
    }
    const encryption = {
      keyBackupStatus: () => ask('see backup', () => {
        if (here.backup !== this.backup) here.backup = null
        return {cloud_keys: this.backup ? 0 : null, can_restore: here.backup !== null}
      }),
      status: async () => ({verification: here.identity ? 'verified' : 'unverified', signing_keys: signingKeys(here.identity !== null), backup_unlocked: here.backup !== null}),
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
      enableRecovery: async (how: object) => {
        if (JSON.stringify(how) !== '{"resume_backup":true}') throw new Error('That could delete a backup, or leave one turned off')
        return enable()
      },
      recoverIdentity: async ({recovery_key: key, turn_on_backup: isWanted}: {recovery_key: string; turn_on_backup: boolean}) => {
        if (!this.opensIdentity(key)) throw new EngineError('recover', '{"code":"denied"}')
        here.identity = this.identity
        if (isKnown()) known.signedBy = this.identity
        const id = this.ids[key]
        const stored = await ask('see the backup key', () => this.secrets.backup[id])
        if (stored && stored === this.backup) {
          here.backup = stored
          if (isWanted) this.isBackupOff = false
          return
        }
        if (here.backup !== this.backup) here.backup = null
        if (!here.backup && !isWanted) return
        if (stored) await ask('keep the old backup key', () => { this.keptAside.add(stored) })
        if (!here.backup) {
          const backup = {}
          await ask('create the backup', () => { this.backup = backup })
          here.backup = backup
        }
        await storeSecret('backup', id)
      },
    }
    const secret = (kind: 'identity' | 'backup') => ({encrypted: Object.fromEntries(Object.entries(this.secrets[kind]).map(([id, keys]) => [id, {ciphertext: nameOf(keys)}]))})
    const data = ({event_type: type}: {event_type: string}) => ask(type === 'm.secret_storage.default_key' ? 'see recovery key' : 'see secrets', () => {
      if (type === 'm.secret_storage.default_key') return this.current ? {key: this.current} : this.made ? {} : null
      if (type === 'm.key_backup') return {enabled: !this.isBackupOff}
      if (type.startsWith('m.secret_storage.key.')) return this.descriptions[type.slice('m.secret_storage.key.'.length)] ?? null
      return secret(type === 'm.megolm_backup.v1' ? 'backup' : 'identity')
    })
    const engine = {rpc: {encryption, account: {data}, session: {accessToken: async () => String(n)}}} as unknown as Engine
    const session = {account_id: 'a', user_id: '@me:x', device_id: `D${n}`, homeserver: 'https://x', needs_reauth: false}
    return {calls, me: {engine, session} satisfies Me}
  }
}
