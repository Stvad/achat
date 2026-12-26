// Tells whether a recovery key fits what the account keeps about its current one, without changing
// anything. https://spec.matrix.org/v1.16/client-server-api/#msecret_storagev1aes-hmac-sha2-1

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const PREFIX = [0x8b, 0x01]
const KEY_BYTES = 32

/** Null when it isn't a recovery key, or has a typing mistake. */
export const decodeRecoveryKey = (text: string): Uint8Array<ArrayBuffer> | null => {
  let number = 0n
  for (const character of text.replace(/\s/g, '')) {
    const digit = ALPHABET.indexOf(character)
    if (digit < 0) return null
    number = number * 58n + BigInt(digit)
  }
  const bytes: number[] = []
  for (; number; number >>= 8n) bytes.unshift(Number(number & 0xffn))
  const parity = bytes.reduce((sum, byte) => sum ^ byte, 0)
  if (bytes.length !== PREFIX.length + KEY_BYTES + 1 || parity !== 0 || PREFIX.some((byte, i) => bytes[i] !== byte)) return null
  return new Uint8Array(bytes.slice(PREFIX.length, -1))
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), character => character.charCodeAt(0))
const withoutPadding = (text: string) => text.replace(/=+$/, '')

/** What the account keeps, for checking a key: 32 zeros encrypted and signed with keys made from it. */
export const checkValue = async (key: Uint8Array<ArrayBuffer>, iv: string): Promise<string> => {
  const {subtle} = crypto
  const bits = await subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new Uint8Array()},
    await subtle.importKey('raw', key, 'HKDF', false, ['deriveBits']), 512)
  const aes = await subtle.importKey('raw', bits.slice(0, 32), 'AES-CTR', false, ['encrypt'])
  const hmac = await subtle.importKey('raw', bits.slice(32), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign'])
  const encrypted = await subtle.encrypt({name: 'AES-CTR', counter: fromBase64(iv), length: 64}, aes, new Uint8Array(32))
  return btoa(String.fromCharCode(...new Uint8Array(await subtle.sign('HMAC', hmac, encrypted))))
}

/** `description` is the account's `m.secret_storage.key.<id>`. */
export const fitsDescription = async (text: string, description: unknown): Promise<boolean> => {
  const key = decodeRecoveryKey(text)
  const {iv, mac} = (description ?? {}) as {iv?: unknown; mac?: unknown}
  if (!key || typeof iv !== 'string' || typeof mac !== 'string') return false
  return withoutPadding(await checkValue(key, iv)) === withoutPadding(mac)
}
