// What a passkey is asked to sign: one action, for five minutes. It says itself what it's for, and has
// our mark, so opening the page writes nothing down. Whoever acts on it notes `once`, so that it counts once.
import {toBase64Url, toBytes, type Bytes} from './bytes'

export type Action =
  /** Exactly this: a commit, what merging it changes, and what the pull request says about itself. */
  | {do: 'merge'; pull: number; sha: string; changes: string; words: string}
  /** Shows them. */
  | {do: 'devices'}
  /** Lets another device add a passkey. */
  | {do: 'invite'}
  | {do: 'remove'; passkey: string}
  /** `invitation`: the hash of the code that allows it. */
  | {do: 'add'; invitation: string}

export const LASTS = 5 * 60_000
const MARK = 32
const MIN_SECRET = 32

const keyOf = (secret: string) => {
  if (secret.length < MIN_SECRET) throw new Error('The secret for challenges is too short')
  return crypto.subtle.importKey('raw', toBytes(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify'])
}

export const createChallenge = async (secret: string, action: Action, now: number): Promise<Bytes> => {
  const text = toBytes(JSON.stringify({...action, until: now + LASTS, once: toBase64Url(crypto.getRandomValues(new Uint8Array(16)))}))
  return Uint8Array.of(...new Uint8Array(await crypto.subtle.sign('HMAC', await keyOf(secret), text)), ...text)
}

interface Asked {
  action: Action
  once: string
  /** When `once` can be forgotten. */
  until: number
}
/** What a challenge is for, if it's ours. It may be too old to count. */
export const readOurs = async (secret: string, challenge: Bytes): Promise<Asked | null> => {
  const [mark, text] = [challenge.slice(0, MARK), challenge.slice(MARK)]
  if (!await crypto.subtle.verify('HMAC', await keyOf(secret), mark, text)) return null
  const {once, until, ...action} = JSON.parse(new TextDecoder().decode(text)) as Action & {once: string; until: number}
  return {action, once, until}
}
/** The action, if the challenge is ours and still counts. */
export const readChallenge = async (secret: string, challenge: Bytes, now: number): Promise<Asked | null> => {
  const asked = await readOurs(secret, challenge)
  return asked && now < asked.until ? asked : null
}
