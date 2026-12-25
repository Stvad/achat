import type {MatrixClient} from 'matrix-js-sdk'

/** `file` of an encrypted attachment: https://spec.matrix.org/latest/client-server-api/#sending-encrypted-attachments */
export interface EncryptedFile {
  url: string
  iv: string
  key: {k: string}
  hashes: {sha256?: string}
}

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  const standard = text.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(standard), char => char.charCodeAt(0))
}
const toBase64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')).replace(/=+$/, '')
const toBase64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_')

const sha256 = async (data: ArrayBuffer) => toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))

export const decryptAttachment = async (data: ArrayBuffer, file: Omit<EncryptedFile, 'url'>): Promise<ArrayBuffer> => {
  // AES-CTR has no integrity check of its own; the hash from the encrypted event is what
  // stops the server from tampering with the file.
  if (!file.hashes.sha256 || (await sha256(data)) !== file.hashes.sha256.replace(/=+$/, ''))
    throw new Error('This file was changed after it was sent.')
  const key = await crypto.subtle.importKey('raw', fromBase64(file.key.k), 'AES-CTR', false, ['decrypt'])
  return crypto.subtle.decrypt({name: 'AES-CTR', counter: fromBase64(file.iv), length: 64}, key, data)
}

export const encryptAttachment = async (data: ArrayBuffer) => {
  const iv = new Uint8Array(16)
  crypto.getRandomValues(iv.subarray(0, 8)) // the low half is the block counter
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', raw, 'AES-CTR', false, ['encrypt'])
  const encrypted = await crypto.subtle.encrypt({name: 'AES-CTR', counter: iv, length: 64}, key, data)
  return {
    data: encrypted,
    file: {
      v: 'v2',
      key: {alg: 'A256CTR', ext: true, k: toBase64Url(raw), key_ops: ['encrypt', 'decrypt'], kty: 'oct'},
      iv: toBase64(iv),
      hashes: {sha256: await sha256(encrypted)},
    },
  }
}

export interface MediaContent {
  url?: string
  file?: EncryptedFile
  info?: {mimetype?: string}
}

// A blob: URL has this app's origin, so a file whose sender calls it text/html or SVG could
// run script here if opened. Only passive types keep their declared type.
const PASSIVE_TYPE = /^(image\/(png|jpeg|gif|webp|avif|heic)|audio\/[\w.+-]+|video\/[\w.+-]+)$/
export const safeMimeType = (type: string | undefined): string => {
  const bare = type?.split(';')[0].trim().toLowerCase() ?? ''
  return PASSIVE_TYPE.test(bare) ? bare : 'application/octet-stream'
}

export const downloadMedia = async (client: MatrixClient, content: MediaContent): Promise<Blob> => {
  const mxc = content.file?.url ?? content.url
  const http = mxc && client.mxcUrlToHttp(mxc, undefined, undefined, undefined, false, true, true)
  if (!http) throw new Error('This message has no file.')
  // Not plain fetch: access tokens expire within minutes, and this refreshes them.
  const response = await client.http.authedFetch(http)
  if (!response.ok) throw new Error(`Couldn’t download the file (${response.status}).`)
  const data = await response.arrayBuffer()
  return new Blob([content.file ? await decryptAttachment(data, content.file) : data], {type: safeMimeType(content.info?.mimetype)})
}
