// Web Push: encrypts a payload for one browser (RFC 8291) and signs the request so the push
// service knows who sent it (VAPID, RFC 8292). WebCrypto only. Knows nothing about what is
// sent, so every kind of notification can use it.
type Bytes = Uint8Array<ArrayBuffer>

export interface PushTarget {
  endpoint: string
  keys: {p256dh: string; auth: string}
}

const RECORD_SIZE = 4096
const HEADER_SIZE = 86
const PADDING_AND_TAG = 17
/** Bytes that fit in one push. */
export const MAX_PAYLOAD = RECORD_SIZE - HEADER_SIZE - PADDING_AND_TAG
const CURVE = {name: 'ECDH', namedCurve: 'P-256'}
const SIGNING = {name: 'ECDSA', namedCurve: 'P-256'}

const text = (value: string): Bytes => new TextEncoder().encode(value)

const toBase64Url = (bytes: Bytes): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

const fromBase64Url = (value: string): Bytes =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))

const concat = (...parts: Bytes[]): Bytes => new Uint8Array(parts.flatMap(part => [...part]))

const hkdf = async (salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> => {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({name: 'HKDF', hash: 'SHA-256', salt, info}, key, length * 8))
}

const newSender = () => crypto.subtle.generateKey(CURVE, false, ['deriveBits']) as Promise<CryptoKeyPair>

/** `fixed` exists for the RFC's test vector. Reusing a salt and sender key breaks the encryption. */
export const encrypt = async (
  payload: Bytes, keys: PushTarget['keys'], fixed?: {salt: Bytes; sender: CryptoKeyPair},
): Promise<Bytes> => {
  if (payload.length > MAX_PAYLOAD) throw new Error('The push payload is too long')
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const sender = fixed?.sender ?? await newSender()
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey('raw', sender.publicKey) as ArrayBuffer)
  const receiverPublic = fromBase64Url(keys.p256dh)
  const receiverKey = await crypto.subtle.importKey('raw', receiverPublic, CURVE, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({name: 'ECDH', public: receiverKey}, sender.privateKey, 256))

  const secret = await hkdf(fromBase64Url(keys.auth), shared, concat(text('WebPush: info\0'), receiverPublic, senderPublic), 32)
  const contentKey = await crypto.subtle.importKey(
    'raw', await hkdf(salt, secret, text('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'])
  const iv = await hkdf(salt, secret, text('Content-Encoding: nonce\0'), 12)
  const lastRecordMark = new Uint8Array([2])
  const sealed = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, contentKey, concat(payload, lastRecordMark)))

  const recordSize = new Uint8Array(4)
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE)
  return concat(salt, recordSize, new Uint8Array([senderPublic.length]), senderPublic, sealed)
}

/** A private key as a JWK. It includes the public half, so the two can't be configured apart. */
export const createVapidKey = async (): Promise<JsonWebKey> => {
  const pair = await crypto.subtle.generateKey(SIGNING, true, ['sign', 'verify']) as CryptoKeyPair
  const {kty, crv, x, y, d} = await crypto.subtle.exportKey('jwk', pair.privateKey) as JsonWebKey
  return {kty, crv, x, y, d}
}

/** In the form `pushManager.subscribe` takes as `applicationServerKey`. */
export const vapidPublicKey = ({x, y}: JsonWebKey): string =>
  toBase64Url(concat(new Uint8Array([4]), fromBase64Url(x!), fromBase64Url(y!)))

const vapidHeader = async (vapid: JsonWebKey, endpoint: string, subject: string): Promise<string> => {
  const twelveHours = 12 * 60 * 60
  const encode = (value: object) => toBase64Url(text(JSON.stringify(value)))
  const unsigned = `${encode({typ: 'JWT', alg: 'ES256'})}.${encode({
    aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + twelveHours, sub: subject,
  })}`
  const key = await crypto.subtle.importKey('jwk', vapid, SIGNING, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, key, text(unsigned)))
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${vapidPublicKey(vapid)}`
}

const isPushService = (endpoint: string): boolean => {
  const url = URL.parse(endpoint)
  return !!url && url.protocol === 'https:' && !url.port && !url.username && !url.password
    && (url.hostname === 'fcm.googleapis.com' || url.hostname.endsWith('.push.apple.com') || url.hostname.endsWith('.push.services.mozilla.com'))
}

/** Checks a subscription sent by a browser. Null unless it points at a known push service, so
 *  the server can't be used to make requests anywhere else. */
export const parseTarget = async (value: unknown): Promise<PushTarget | null> => {
  const {endpoint, keys} = (value ?? {}) as {endpoint?: unknown; keys?: {p256dh?: unknown; auth?: unknown} | null}
  const {p256dh, auth} = keys ?? {}
  if (typeof endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string' || !isPushService(endpoint)) return null
  try {
    if (fromBase64Url(auth).length !== 16) return null
    await crypto.subtle.importKey('raw', fromBase64Url(p256dh), CURVE, false, []) // throws unless it's a point on the curve
  } catch {
    return null
  }
  return {endpoint, keys: {p256dh, auth}}
}

export interface PushOptions {
  vapid: JsonWebKey
  /** A URL or mailto: where the push service can reach whoever runs this. Apple refuses made-up ones. */
  subject: string
  ttlSeconds: number
  urgency: 'very-low' | 'low' | 'normal' | 'high'
  fetcher?: typeof fetch
}

/** What `sendPush` says about a subscription that has ended, and about trouble that may pass. */
export const isGone = (status: number) => status === 404 || status === 410
export const isWorthRetrying = (status: number) => status === 0 || status === 429 || status >= 500

/** Resolves to the push service's status: 2xx is accepted, 404 and 410 mean the subscription is
 *  gone for good, and 0 means there was no answer. `target` must have come from `parseTarget`. */
export const sendPush = async (
  target: PushTarget, payload: string, {vapid, subject, ttlSeconds, urgency, fetcher = fetch}: PushOptions,
): Promise<number> => {
  const [body, authorization] = await Promise.all([encrypt(text(payload), target.keys), vapidHeader(vapid, target.endpoint, subject)])
  return fetcher(target.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization, TTL: String(ttlSeconds), Urgency: urgency,
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  }).then(response => response.status, () => 0)
}
