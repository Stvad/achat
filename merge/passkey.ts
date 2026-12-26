// Checks what a passkey answers (https://www.w3.org/TR/webauthn-3/#sctn-rp-operations). Little of that
// standard is needed: one kind of key, ES256, which Apple's, Google's and hardware keys all have, and no
// proof of who made the device.
import {fromBase64Url, isEqual, sha256, toBase64Url, toBytes, type Bytes} from './bytes'

/** The page that may ask, and the name that passkeys are bound to. */
export interface Place {
  origin: string
  host: string
}
export interface Passkey {
  id: string
  /** The point on the curve P-256, as Web Crypto takes it. */
  key: string
}

const [PRESENT, VERIFIED, HAS_KEY] = [0x01, 0x04, 0x40]
const HEAD = 37 // the host's hash, flags, and a counter, which passkeys that are synced leave at zero
/** How an ES256 key begins, with the only spelling that authenticators may use. Then x, `Y`, and y. */
const [KEY, Y] = [Uint8Array.of(0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 0x20), Uint8Array.of(0x22, 0x58, 0x20)]

/** What the browser says about the question, if it's an answer to one of ours, asked on our page. */
const readClient = (text: unknown, type: string, {origin}: Place): {bytes: Bytes; challenge: Bytes} | null => {
  const bytes = fromBase64Url(text)
  if (!bytes) return null
  let client: Record<string, unknown>
  try {
    client = Object(JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)))
  } catch {
    return null
  }
  const challenge = fromBase64Url(client.challenge)
  return client.type === type && client.origin === origin && client.crossOrigin !== true && client.topOrigin === undefined && challenge ? {bytes, challenge} : null
}

/** What the device says, if it's for our page, and the owner was there and proved it with a finger, face or code. */
const readDevice = async (text: unknown, {host}: Place): Promise<Bytes | null> => {
  const bytes = fromBase64Url(text)
  if (!bytes || bytes.length < HEAD || !isEqual(bytes.slice(0, 32), await sha256(toBytes(host)))) return null
  return bytes[32] & PRESENT && bytes[32] & VERIFIED ? bytes : null
}

/** A new passkey and the challenge it was made for, or null if anything is wrong. */
export const readNew = async (place: Place, answer: Record<string, unknown>): Promise<{passkey: Passkey; challenge: Bytes} | null> => {
  const client = readClient(answer.clientData, 'webauthn.create', place)
  const device = await readDevice(answer.authenticatorData, place)
  if (!client || !device || !(device[32] & HAS_KEY) || device.length < HEAD + 18) return null
  const start = HEAD + 18 // after the maker's id, and the length of the passkey's
  const idLength = device[start - 2] << 8 | device[start - 1]
  const id = device.slice(start, start + idLength)
  const key = device.slice(start + idLength, start + idLength + KEY.length + 32 + Y.length + 32)
  const [x, y] = [key.slice(KEY.length, KEY.length + 32), key.slice(-32)]
  if (!idLength || y.length < 32 || !isEqual(key.slice(0, KEY.length), KEY) || !isEqual(key.slice(KEY.length + 32, -32), Y)) return null
  const point = Uint8Array.of(4, ...x, ...y)
  // Refuses what isn't on the curve.
  const isKey = await importKey(point).then(() => true, () => false)
  return isKey && answer.id === toBase64Url(id) ? {passkey: {id: toBase64Url(id), key: toBase64Url(point)}, challenge: client.challenge} : null
}

const importKey = (point: Bytes) => crypto.subtle.importKey('raw', point, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify'])

/** Devices sign with two numbers in ASN.1, and Web Crypto wants each in 32 bytes. */
const toRaw = (signature: Bytes): Bytes | null => {
  const raw = new Uint8Array(64)
  let at = 2
  if (signature[0] !== 0x30 || signature[1] !== signature.length - 2) return null
  for (const end of [32, 64]) {
    const length = signature[at + 1]
    const number = signature.slice(at + 2, at + 2 + length)
    if (signature[at] !== 2 || !length || number.length !== length) return null
    const digits = number[0] === 0 ? number.slice(1) : number // one zero says that it isn't negative
    if (digits.length > 32) return null
    raw.set(digits, end - digits.length)
    at += 2 + length
  }
  return at === signature.length ? raw : null
}

/** The challenge that `passkey` has signed, or null if anything is wrong. */
export const readSigned = async (place: Place, passkey: Passkey, answer: Record<string, unknown>): Promise<Bytes | null> => {
  const client = readClient(answer.clientData, 'webauthn.get', place)
  const device = await readDevice(answer.authenticatorData, place)
  const signature = fromBase64Url(answer.signature)
  const [raw, point] = [signature && toRaw(signature), fromBase64Url(passkey.key)]
  if (!client || !device || !raw || !point || answer.id !== passkey.id) return null
  const signed = Uint8Array.of(...device, ...await sha256(client.bytes))
  return await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, await importKey(point), raw, signed) ? client.challenge : null
}
