import {EngineError, type Engine} from '@/engine/engine'
import {checkSize, inMB, isFileAddress, isHash, Larger, MOST_IN_FILE} from '../../shared/codeFile'
import {everyCharacterOf, hashOf} from './hash'
import {fieldsOf} from './raw'
import {within} from './until'

/** As Matrix has it for every encrypted file. */
export interface EncryptedFile {
  url: string
  key: JsonWebKey
  iv: string
  hashes: {sha256: string}
  v: 'v2'
}
/** Stands for code that's too long for an event, wherever that would have the code itself. What's fetched counts only if it has this `hash`, which is the
 *  one that a person's yes is about (`OwnExtension`). `size` is in bytes. */
export type CodeFile = {hash: string; size: number} & ({url: string; file?: undefined} | {file: EncryptedFile; url?: undefined})

/** An event may have 64 KB, and encrypting makes it a third longer. */
const MOST_IN_EVENT = 45_000
export const fitsInEvent = (content: unknown): boolean => new TextEncoder().encode(JSON.stringify(content)).length <= MOST_IN_EVENT

/** What the server has isn't the file that was asked for. */
export class Another extends Error {
  constructor() { super('The file doesn’t match its message, so achat won’t show it.') }
}
/** The server will never take it. */
export class Refused extends Error {}
/** The server doesn't have the file any more. */
export class Gone extends Error {
  constructor() { super('The server doesn’t have its code any more.') }
}

/** Null if it can't be one: somebody else wrote it. */
export const parseCodeFile = (value: unknown): CodeFile | null => {
  const {hash, size, url, file} = fieldsOf(value)
  if (!isHash(hash) || !Number.isSafeInteger(size) || (size as number) < 1 || (size as number) > MOST_IN_FILE) return null
  const about = {hash, size: size as number}
  // `load` finds out whether the rest of it is right.
  if (file !== undefined) return isFileAddress(fieldsOf(file).url) ? {...about, file: file as EncryptedFile} : null
  return isFileAddress(url) ? {...about, url} : null
}

export const addressOf = ({url, file}: CodeFile): string => (file ? file.url : url)

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, '')
const sha256In = async (bytes: BufferSource) => base64(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
const encrypt = async (bytes: Uint8Array<ArrayBuffer>): Promise<{encrypted: ArrayBuffer; secret: Omit<EncryptedFile, 'url'>}> => {
  const key = await crypto.subtle.generateKey({name: 'AES-CTR', length: 256}, true, ['encrypt', 'decrypt'])
  const iv = new Uint8Array(16)
  crypto.getRandomValues(iv.subarray(0, 8)) // the other half counts
  const encrypted = await crypto.subtle.encrypt({name: 'AES-CTR', counter: iv, length: 64}, key, bytes)
  const sha256 = await sha256In(encrypted)
  return {encrypted, secret: {v: 'v2', key: await crypto.subtle.exportKey('jwk', key), iv: base64(iv), hashes: {sha256}}}
}

/** Throws if it's another file than the one that `hashes` names, before anything of it's decrypted. */
const decrypt = async (bytes: Uint8Array<ArrayBuffer>, {key, iv, hashes}: EncryptedFile): Promise<Uint8Array<ArrayBuffer>> => {
  if (await sha256In(bytes) !== hashes.sha256.replace(/=+$/, '')) throw new Error('This isn’t the file')
  const secret = await crypto.subtle.importKey('jwk', {...key, key_ops: ['decrypt'], ext: true}, {name: 'AES-CTR'}, false, ['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt({name: 'AES-CTR', counter: Uint8Array.from(atob(iv), each => each.charCodeAt(0)), length: 64}, secret, bytes))
}

type Files = Pick<Engine, 'putFile' | 'getFile'> & {rpc: {messages: Pick<Engine['rpc']['messages'], 'mediaConfig'>}}
export interface Following {
  /** Called with how many bytes have come or gone out, and of how many, once before the first. */
  onProgress?: (bytes: number, size: number) => void
  signal?: AbortSignal
  /** Called right before others get to see it. From then on `signal` ends nothing any more. */
  onOut?: () => void
  /** Called for each picture that couldn't be had or uploaded in time (`lost`), and once if none fit into the message (`long`). The rest goes all the same. */
  onLeftOut?: (why: 'lost' | 'long') => void
}
export const goOut = ({signal, onOut}: Following) => {
  signal?.throwIfAborted()
  onOut?.()
}
/** With more bytes than `most`, it rejects with `Larger` and fetches nothing. */
export type Fetching = Following & {most?: number}
const LIMIT_MS = 10_000
const toEngine = ({onProgress, signal}: Following, size: number) => {
  signal?.throwIfAborted()
  onProgress?.(0, size)
  return {signal, onProgress: (bytes: number) => onProgress?.(bytes, size)}
}
/** Any file whose hash the event that names it has. Encrypted ones are made and opened here, past the Rust engine (src/engine/largeFiles.ts). */
export const keepBytes = async (engine: Pick<Engine, 'putFile'>, bytes: Uint8Array<ArrayBuffer>, isEncrypted: boolean, following: Following = {}): Promise<CodeFile> => {
  const about = {hash: await hashOf(bytes), size: bytes.length}
  const upload = (data: Uint8Array<ArrayBuffer>) => engine.putFile(data, toEngine(following, about.size))
  if (!isEncrypted) return {...about, url: await upload(bytes)}
  const {encrypted, secret} = await encrypt(bytes)
  return {...about, file: {...secret, url: await upload(new Uint8Array(encrypted))}}
}
/** Rejects with `Another` if it's anything but what was promised. */
export const loadBytes = async (engine: Pick<Engine, 'getFile'>, {hash, size, url, file}: CodeFile, following: Following = {}): Promise<Uint8Array<ArrayBuffer>> => {
  const bytes = await engine.getFile(file ? file.url : url, size, toEngine(following, size))
  if (bytes.length !== size) throw new Another()
  try {
    const found = file ? await decrypt(bytes, file) : bytes
    if (await hashOf(found) === hash) return found
  } catch { /* such as a key that is none */ }
  throw new Another()
}

/** The one place where the code of an extension becomes a file, and is read from one. */
export const createCodeFiles = (engine: Files) => ({
  keep: async (source: string, isEncrypted: boolean, following: Following = {}): Promise<CodeFile> => {
    checkSize(source)
    const bytes = new TextEncoder().encode(source)
    const size = bytes.length
    const tooLarge = (most?: number | null) => new Refused(`This code is too large for your server${most ? `: ${inMB(size, Math.ceil)}. The limit is ${inMB(most)}` : ''}.`)
    const most = await within(LIMIT_MS, engine.rpc.messages.mediaConfig(), 'The server didn’t say how much it takes.').then(({upload_size}) => upload_size, () => null) // it refuses what's too large anyway
    if (most !== null && size > most) throw tooLarge(most)
    return keepBytes(engine, bytes, isEncrypted, following).catch((error: unknown) => {
      following.signal?.throwIfAborted()
      throw error instanceof EngineError && error.errcode === 'M_TOO_LARGE' ? tooLarge() : new Error('achat couldn’t upload the code. Try again in a moment.', {cause: error})
    })
  },
  /** Rejects with `Gone` if the server says that it has no such file, and if it's anything but what was promised. */
  load: async (file: CodeFile, following: Fetching = {}): Promise<string> => {
    if (following.most !== undefined && file.size > following.most) throw new Larger(file.size)
    const code = await loadBytes(engine, file, following).catch((error: unknown) => {
      following.signal?.throwIfAborted()
      if (error instanceof Another) throw error
      const code = error instanceof EngineError ? error.code : null
      throw code === 'media_not_found' ? new Gone() : code === 'too_large' ? new Another() : new Error('achat couldn’t get its code. Try again in a moment.', {cause: error})
    })
    try {
      return everyCharacterOf(code)
    } catch {
      throw new Another() // it isn't text
    }
  },
})
export type CodeFiles = ReturnType<typeof createCodeFiles>
