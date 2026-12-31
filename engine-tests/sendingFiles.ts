// Files from Alice's achat to Bob, and what gets in their way.
import {expect} from 'vitest'
import {soon} from './achat.ts'
import {decrypted, type EncryptedFile} from './shared.ts'
import {refusal, together} from './together.ts'

/** What puts a file on the server once its message is out. */
export const isDelivery = ({method, url}: Request) => method === 'PUT' && /\/media\/v3\/upload\//.test(url)
export const asksForAddress = ({url}: Request) => url.endsWith('/media/v1/create')
/** No part of it is like another, so that one that's missing or twice shows. */
export const bytes = (size: number) => Uint8Array.from({length: size}, (_, i) => i * 7 + (i >> 8))
export const fileOf = (name: string, size: number) => new File([bytes(size)], name, {type: 'application/octet-stream'})

export const sendingFiles = async () => {
  const all = await together()
  const {start, events, bob, roomId, phone} = all
  const contents = () => events().map(event => event.getContent())
  const names = () => contents().map(content => (content.filename ?? content.body) as string)
  /** What Bob gets of it. Null while the server doesn't have it. */
  const fetched = async (name: string): Promise<Uint8Array | null> => {
    const file = contents().find(content => (content.filename ?? content.body) === name)?.file as EncryptedFile | undefined
    if (!file) return null
    const to = `${bob.mxcUrlToHttp(file.url, undefined, undefined, undefined, false, true, true)}&timeout_ms=0`
    const {ok} = await fetch(to, {headers: {authorization: `Bearer ${bob.getAccessToken()}`}})
    return ok ? new Uint8Array(await decrypted(bob, file)) : null
  }
  return {
    ...all, contents, names, fetched,
    arrives: (name: string, size: number) => soon(async () => expect(Buffer.compare(await fetched(name) ?? new Uint8Array(), bytes(size)), `${name} is there, whole`).toBe(0)),
    /** An older server, which knows a file's address only once it has the file. `next` sees what's left. */
    withoutAddresses: (next: typeof phone.network.between = null) => {
      phone.network.between = async (request, send) => (asksForAddress(request) ? refusal(404, 'M_UNRECOGNIZED') : next ? next(request, send) : send(request))
    },
    /** achat with a connection, and with what it has to know to send a file after its message. */
    open: async () => {
      const achat = await start()
      // Until achat knows this, any file goes before its message.
      await soon(() => { if (!achat.chat.room(roomId)?.encrypted) throw new Error('It isn’t known whether the room is encrypted') })
      await achat.chat.people.inRoom(roomId)
      return {
        ...achat,
        sendFile: (name: string, size: number, more = {}) => achat.chat.attachments.send(roomId, {file: fileOf(name, size), ...more}),
        way: (name: string) => {
          const message = achat.find(name)
          return message ? achat.chat.uploads.of(message) : null
        },
        stops: (name: string) => soon(() => expect(achat.find(name)).toBeUndefined()),
      }
    },
  }
}
