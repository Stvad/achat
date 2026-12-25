// The browser's half of worker/webpush.ts, so tests can read what was sent. Written from
// RFC 8291 rather than sharing code, so one mistake can't cancel itself out. Node runs this
// file directly (scripts/push-test.mjs), so it must stay free of imports and enums.
type Bytes = Uint8Array<ArrayBuffer>

const text = (value: string): Bytes => new TextEncoder().encode(value)
export const fromBase64Url = (value: string): Bytes => new Uint8Array(Buffer.from(value, 'base64url'))
export const toBase64Url = (value: Bytes): string => Buffer.from(value).toString('base64url')

const hkdf = async (salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> => {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info}, key, length * 8))
}

export interface Phone {
  privateKey: CryptoKey
  publicKey: Bytes
  auth: Bytes
  /** What the browser would hand the server. */
  keys: {p256dh: string; auth: string}
}

export const createPhone = async (): Promise<Phone> => {
  const pair = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, false, ['deriveBits'])
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const auth = crypto.getRandomValues(new Uint8Array(16))
  return {privateKey: pair.privateKey, publicKey, auth, keys: {p256dh: toBase64Url(publicKey), auth: toBase64Url(auth)}}
}

export const decrypt = async (body: Bytes, phone: Phone): Promise<string> => {
  const salt = body.slice(0, 16)
  const senderEnd = 21 + body[20]
  const sender = body.slice(21, senderEnd)
  const senderKey = await crypto.subtle.importKey('raw', sender, {name: 'ECDH', namedCurve: 'P-256'}, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({name: 'ECDH', public: senderKey}, phone.privateKey, 256))
  const secret = await hkdf(phone.auth, shared, new Uint8Array([...text('WebPush: info\0'), ...phone.publicKey, ...sender]), 32)
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, text('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt'])
  const iv = await hkdf(salt, secret, text('Content-Encoding: nonce\0'), 12)
  const padded = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv}, key, body.slice(senderEnd)))
  if (padded.at(-1) !== 2) throw new Error('The last record must end in 0x02')
  return new TextDecoder().decode(padded.slice(0, -1))
}

/** Checks the signature in a `vapid t=…, k=…` header and returns the token's claims. */
export const readVapid = async (header: string): Promise<{aud: string; exp: number; sub: string; key: string}> => {
  const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? []
  if (!token) throw new Error(`Not a VAPID header: ${header}`)
  const [head, claims, signature] = token.split('.')
  const verifier = await crypto.subtle.importKey('raw', fromBase64Url(key), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify'])
  if (!(await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, verifier, fromBase64Url(signature), text(`${head}.${claims}`))))
    throw new Error('The VAPID signature is wrong')
  return {...JSON.parse(new TextDecoder().decode(fromBase64Url(claims))), key}
}
