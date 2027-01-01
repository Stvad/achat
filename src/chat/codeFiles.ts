import {EngineError, type Engine} from '@/engine/engine'
import {checkReadable, isFileAddress, isHash, MOST_IN_FILE} from '../../shared/codeFile'
import {everyCharacterOf, hashOf} from './hash'
import {fieldsOf} from './raw'

/** As Matrix has it for every encrypted file. */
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

/** The one place where the code of an extension becomes a file, and is read from one. */
export const createCodeFiles = (engine: Pick<Engine, 'upload' | 'media'>) => ({
  keep: async (source: string, isEncrypted: boolean): Promise<CodeFile> => {
    checkReadable(source)
    const bytes = new TextEncoder().encode(source)
    const about = {hash: await hashOf(source), size: bytes.length}
    const upload = (data: BlobPart) => engine.upload(new Blob([data], {type: 'application/octet-stream'})).catch((error: unknown) => {
      const isTooLarge = error instanceof EngineError && error.errcode === 'M_TOO_LARGE'
      throw new Error(isTooLarge ? 'The server takes no file as large as this code.' : 'The code couldn’t be uploaded. Try again in a moment.', {cause: error})
    })
    if (!isEncrypted) return {...about, url: await upload(bytes)}
    const {encrypted, secret} = await encrypt(bytes)
    return {...about, file: {...secret, url: await upload(encrypted)}}
  },
  /** Rejects with `Gone` if the server says that it has no such file, and if it's anything but what was promised. */
  load: async ({hash, size, url, file}: CodeFile): Promise<string> => {
    const bytes = await engine.media(file ? JSON.stringify({file}) : url).catch((error: unknown) => {
      throw error instanceof EngineError && error.code === 'media_not_found' ? new Gone() : new Error('Its code couldn’t be fetched. Try again in a moment.', {cause: error})
    })
    const other = () => new Error('The file isn’t what its message says, so achat doesn’t show it.')
    if (bytes.length !== size) throw other()
    let source: string
    try {
      source = everyCharacterOf(bytes)
    } catch {
      throw other()
    }
    if (await hashOf(source) !== hash) throw other()
    checkReadable(source)
    return source
  },
})
export type CodeFiles = ReturnType<typeof createCodeFiles>
