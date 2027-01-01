import {EngineError, type Engine, type Following} from '@/engine/engine'
import {checkSize, inMB, isFileAddress, isHash, Larger, MOST_IN_FILE} from '../../shared/codeFile'
import {everyCharacterOf, hashOf} from './hash'
import {fieldsOf} from './raw'

/** As Matrix has it for every encrypted file. Its hash isn't looked at: the one of the code says more. */
interface EncryptedFile {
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

/** The server doesn't have the file any more. */
export class Gone extends Error {
  constructor() { super('Its code isn’t on the server any more.') }
}

/** Null if it can't be one: somebody else wrote it. */
export const parseCodeFile = (value: unknown): CodeFile | null => {
  const {hash, size, url, file} = fieldsOf(value)
  if (!isHash(hash) || !Number.isSafeInteger(size) || (size as number) < 1 || (size as number) > MOST_IN_FILE) return null
  const about = {hash, size: size as number}
  // The engine checks the rest, as for any file.
  if (file !== undefined) return isFileAddress(fieldsOf(file).url) ? {...about, file: file as EncryptedFile} : null
  return isFileAddress(url) ? {...about, url} : null
}

export const addressOf = ({url, file}: CodeFile): string => (file ? file.url : url)

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, '')
const encrypt = async (bytes: Uint8Array<ArrayBuffer>): Promise<{encrypted: ArrayBuffer; secret: Omit<EncryptedFile, 'url'>}> => {
  const key = await crypto.subtle.generateKey({name: 'AES-CTR', length: 256}, true, ['encrypt', 'decrypt'])
  const iv = new Uint8Array(16)
  crypto.getRandomValues(iv.subarray(0, 8)) // the other half counts
  const encrypted = await crypto.subtle.encrypt({name: 'AES-CTR', counter: iv, length: 64}, key, bytes)
  const sha256 = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', encrypted)))
  return {encrypted, secret: {v: 'v2', key: await crypto.subtle.exportKey('jwk', key), iv: base64(iv), hashes: {sha256}}}
}

const decrypt = async (bytes: Uint8Array<ArrayBuffer>, {key, iv}: EncryptedFile): Promise<Uint8Array<ArrayBuffer>> => {
  const secret = await crypto.subtle.importKey('jwk', {...key, key_ops: ['decrypt'], ext: true}, {name: 'AES-CTR'}, false, ['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt({name: 'AES-CTR', counter: Uint8Array.from(atob(iv), each => each.charCodeAt(0)), length: 64}, secret, bytes))
}

type Files = Pick<Engine, 'putFile' | 'getFile'> & {rpc: {messages: Pick<Engine['rpc']['messages'], 'mediaConfig'>}}
/** With more bytes than `most`, it rejects with `Larger` and fetches nothing. */
export type Fetching = Following & {most?: number}
/** The one place where the code of an extension becomes a file, and is read from one. */
export const createCodeFiles = (engine: Files) => ({
  keep: async (source: string, isEncrypted: boolean, following?: Following): Promise<CodeFile> => {
    checkSize(source)
    const bytes = new TextEncoder().encode(source)
    const about = {hash: await hashOf(source), size: bytes.length}
    const tooLarge = (most?: number | null) => new Error(`The server takes no file as large as this code${most ? `, which has ${inMB(about.size, Math.ceil)}. Its most is ${inMB(most)}` : ''}.`)
    const most = await (async () => (await engine.rpc.messages.mediaConfig()).upload_size)().catch(() => null) // it refuses what's too large anyway
    if (most !== null && about.size > most) throw tooLarge(most)
    const upload = (data: Uint8Array<ArrayBuffer>) => engine.putFile(data, following).catch((error: unknown) => {
      following?.signal?.throwIfAborted()
      throw error instanceof EngineError && error.errcode === 'M_TOO_LARGE' ? tooLarge() : new Error('The code couldn’t be uploaded. Try again in a moment.', {cause: error})
    })
    if (!isEncrypted) return {...about, url: await upload(bytes)}
    const {encrypted, secret} = await encrypt(bytes)
    return {...about, file: {...secret, url: await upload(new Uint8Array(encrypted))}}
  },
  /** Rejects with `Gone` if the server says that it has no such file, and if it's anything but what was promised. */
  load: async ({hash, size, url, file}: CodeFile, following?: Fetching): Promise<string> => {
    if (following?.most !== undefined && size > following.most) throw new Larger(size)
    const other = () => new Error('The file isn’t what its message says, so achat doesn’t show it.')
    const bytes = await engine.getFile(file ? file.url : url, size, following).catch((error: unknown) => {
      following?.signal?.throwIfAborted()
      const code = error instanceof EngineError ? error.code : null
      throw code === 'media_not_found' ? new Gone() : code === 'too_large' ? other() : new Error('Its code couldn’t be fetched. Try again in a moment.', {cause: error})
    })
    if (bytes.length !== size) throw other()
    try {
      const source = everyCharacterOf(file ? await decrypt(bytes, file) : bytes)
      if (await hashOf(source) === hash) return source
    } catch { /* such as a key that is none */ }
    throw other()
  },
})
export type CodeFiles = ReturnType<typeof createCodeFiles>
