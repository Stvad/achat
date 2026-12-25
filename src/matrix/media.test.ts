import {describe, expect, it} from 'vitest'
import {decryptAttachment, encryptAttachment, safeMimeType} from './media'

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

describe('attachments', () => {
  it('round-trips through encryption', async () => {
    const {data, file} = await encryptAttachment(bytes('voice note'))
    expect(new TextDecoder().decode(data)).not.toBe('voice note')
    expect(new TextDecoder().decode(await decryptAttachment(data, file))).toBe('voice note')
  })

  it('refuses a file the server changed', async () => {
    const {data, file} = await encryptAttachment(bytes('voice note'))
    new Uint8Array(data)[0] ^= 1
    await expect(decryptAttachment(data, file)).rejects.toThrow('changed after it was sent')
  })

  it('refuses a file with no hash to check', async () => {
    const {data, file} = await encryptAttachment(bytes('x'))
    await expect(decryptAttachment(data, {...file, hashes: {}})).rejects.toThrow()
  })

  it('never keeps a type that could run script on our origin', () => {
    expect(safeMimeType('audio/ogg; codecs=opus')).toBe('audio/ogg')
    expect(safeMimeType('image/png')).toBe('image/png')
    for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', undefined])
      expect(safeMimeType(type)).toBe('application/octet-stream')
  })
})
