import {createHash} from 'node:crypto'
import {vi} from 'vitest'
import {EngineError} from '@/engine/engine'

const unpadded = (text: string) => text.replace(/=+$/, '')

/** A server that keeps files, and an engine that reads them as the real one does. */
export const keepFiles = () => {
  const files = new Map<string, Uint8Array<ArrayBuffer>>()
  return {
    files,
    upload: vi.fn(async (file: Blob) => {
      const address = `mxc://one.example/file${files.size}`
      files.set(address, new Uint8Array(await file.arrayBuffer()))
      return address
    }),
    media: vi.fn(async (source: string) => {
      const {file} = source.startsWith('{') ? JSON.parse(source) as {file: {url: string; key: JsonWebKey; iv: string; hashes: {sha256: string}}} : {file: null}
      const bytes = files.get(file?.url ?? source)
      if (!bytes) throw new EngineError('media', JSON.stringify({code: 'media_not_found'}))
      if (!file) return bytes
      if (unpadded(createHash('sha256').update(bytes).digest('base64')) !== file.hashes.sha256) throw new Error('not what was sent')
      const key = await crypto.subtle.importKey('jwk', file.key, {name: 'AES-CTR'}, false, ['decrypt'])
      return new Uint8Array(await crypto.subtle.decrypt({name: 'AES-CTR', counter: Buffer.from(file.iv, 'base64'), length: 64}, key, bytes))
    }),
    hasMedia: vi.fn(async (address: string): Promise<boolean | null> => files.has(address)),
  }
}
