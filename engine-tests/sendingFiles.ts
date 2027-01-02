// Files from Alice's achat to Bob, and what gets in their way.
import {expect} from 'vitest'
import {soon, type Started} from './achat.ts'
import {refusal} from './network.ts'
import {decrypted, type EncryptedFile} from './shared.ts'
import {together} from './together.ts'

/** What puts a file on the server once its message is out. */
export const isDelivery = ({method, url}: Request) => method === 'PUT' && /\/media\/v3\/upload\//.test(url)
export const asksForAddress = ({url}: Request) => url.endsWith('/media/v1/create')
/** No part of it is like another, so that one that's missing or twice shows. */
export const bytes = (size: number) => Uint8Array.from({length: size}, (_, i) => i * 7 + (i >> 8))
export const fileOf = (name: string, size: number) => new File([bytes(size)], name, {type: 'application/octet-stream'})

/** As `attachments.send` does it with a photo, whose small picture goes up first, in an upload of its own. Only a browser can make that. */
export const sendPhoto = ({engine}: Pick<Started, 'engine'>, roomId: string, name: string) => engine.sendAttachment({
  room_id: roomId, filename: name, mime: 'image/jpeg', caption: null, formatted_caption: null, thread_root: null, mentions: [], mentions_room: false, spoiler: false,
  info: {width: 320, height: 240, duration_ms: null, blurhash: null, voice: false, waveform: null, animated: null, audio_metadata: null, gif: false},
}, fileOf(name, 1000), {file: new Blob(['a picture'], {type: 'image/jpeg'}), width: 32, height: 24})

export const sendingFiles = async () => {
  const all = await together()
  const {start, events, bob, roomId, phone} = all
  const contents = () => events().map(event => event.getContent())
  const names = () => contents().map(content => (content.filename ?? content.body) as string)
  /** What Bob gets of it. Null while the server doesn't have it. */
  const fetched = async (name: string) => {
    const file = contents().find(content => (content.filename ?? content.body) === name)?.file as EncryptedFile | undefined
    return file ? decrypted(bob, file, 0) : null
  }
  return {
    ...all, contents, names, fetched,
    /** With only the list of rooms on the screen: the engine does some things for a room only once somebody opens it. */
    openList: all.open,
    arrives: (name: string, size: number) => soon(async () => expect(Buffer.compare(await fetched(name) ?? new Uint8Array(), bytes(size)), `${name} is there, whole`).toBe(0)),
    /** An older server, which knows a file's address only once it has the file. `next` sees what's left. */
    withoutAddresses: (next: NonNullable<typeof phone.network.between>) => {
      phone.network.between = async (request, send) => (asksForAddress(request) ? refusal(404, 'M_UNRECOGNIZED') : next(request, send))
    },
    /** achat with a connection, and with what it has to know to send a file after its message. */
    open: async () => {
      const achat = await start()
      // Until achat knows this, any file goes before its message, or can't go without a connection.
      await soon(() => { if (!achat.chat.room(roomId)?.encrypted) throw new Error('It isn’t known whether the room is encrypted') })
      await achat.chat.people.inRoom(roomId)
      await soon(async () => { if (await achat.chat.attachments.limit() === null) throw new Error('It isn’t known how large a file may be') })
      return {
        ...achat,
        sendFile: (name: string, size: number) => achat.chat.attachments.send(roomId, {file: fileOf(name, size)}),
        way: (name: string) => {
          const message = achat.find(name)
          return message ? achat.chat.uploads.of(message) : null
        },
        stops: (name: string) => soon(() => expect(achat.find(name)).toBeUndefined()),
      }
    },
  }
}
