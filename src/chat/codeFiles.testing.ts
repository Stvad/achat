import {vi} from 'vitest'
import {EngineError, type Following} from '@/engine/engine'

/** A server that keeps files, and an engine that gets and puts them. */
export const keepFiles = () => {
  const files = new Map<string, Uint8Array<ArrayBuffer>>()
  return {
    files,
    putFile: vi.fn(async (bytes: Uint8Array<ArrayBuffer>, {signal}: Following = {}) => {
      signal?.throwIfAborted()
      const address = `mxc://one.example/file${files.size}`
      files.set(address, bytes.slice())
      return address
    }),
    getFile: vi.fn(async (address: string, most: number, {signal}: Following = {}) => {
      signal?.throwIfAborted()
      const bytes = files.get(address)
      if (!bytes || bytes.length > most) throw new EngineError('getFile', JSON.stringify({code: bytes ? 'too_large' : 'media_not_found'}))
      return bytes
    }),
    hasMedia: vi.fn(async (address: string): Promise<boolean | null> => files.has(address)),
  }
}
