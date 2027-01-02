// The pictures that come with an extension, from one person's message to another's account, and on to a conversation of theirs: what the engine gives of such a message, and who
// can read the files. What's left out of what others wrote is in src/chat/extensionPictures.test.ts.
import {createHash} from 'node:crypto'
import {expect, it} from 'vitest'
import type {ExtensionPicture} from '@/chat/api'
import {deviceOf, people, soon, untilItKnows} from './achat.ts'
import {extend, linking} from './extending.ts'
import {isUpload} from './network.ts'
import {encryption} from './shared.ts'

const {name, source} = linking('cake', 'https://cake.example/')
const WORDS = `An extension for achat:\n\n\`\`\`\n${source}\n// End\n\`\`\``
const PICTURE = Buffer.from('not really a picture, and nobody here draws it')

it('come with a text in an encrypted conversation, stay with the code in the account, and go on to another conversation as new files', async () => {
  const {alice, bob, friend, open, phone, another} = await people()
  const [{room_id: room}, {room_id: garden}] = await Promise.all([
    bob.createRoom({name: 'Workshop', invite: [alice.getUserId()!], initial_state: [encryption]}), alice.createRoom({name: 'Garden club', initial_state: [encryption]}),
  ])
  await alice.joinRoom(room)
  const [achat, his] = await Promise.all([open(), deviceOf(friend).open()])
  await Promise.all([achat.unlock(), his.untilItHas(room), achat.untilItHas(garden)])
  await untilItKnows(his, achat)
  achat.chat.messages(room)

  const url = (await bob.uploadContent(new Blob([PICTURE]))).content_uri
  const his1: ExtensionPicture = {url, hash: createHash('sha256').update(PICTURE).digest('hex'), size: PICTURE.length, w: 390, h: 844, mimetype: 'image/png', caption: 'A cake'}
  await his.chat.extensionPictures.send(room, WORDS, await his.chat.extensionPictures.copy([his1], room))
  const shown = await soon(() => achat.chat.messages(room).find(({body}) => body.includes('@name')) ?? Promise.reject(new Error('It hasn’t arrived')))
  const pictures = await achat.chat.extensionPictures.in(shown)
  expect(pictures).toMatchObject([{caption: 'A cake', w: 390, file: {v: 'v2'}}])
  const textOf = async (picture: ExtensionPicture) => (await achat.chat.extensionPictures.load(picture)).text()
  expect(await textOf(pictures[0])).toBe(PICTURE.toString())

  const hers = extend(achat)
  await hers.own.put({name, source, rooms: null, pictures}, 'one')
  await soon(() => expect(hers.own.isUntold()).toBe(false))
  const tablet = await another().open()
  await tablet.unlock()
  const asked = await soon(() => extend(tablet).own.asking() ?? Promise.reject(new Error('Nothing is asked')))
  expect(await tablet.chat.ownExtensions.pictures(asked.items[0])).toEqual(pictures)

  const sent: string[] = []
  phone.network.between = async (request, send) => {
    if (isUpload(request)) sent.push(await request.clone().text())
    return send(request)
  }
  const copies = await achat.chat.extensionPictures.copy(pictures, garden)
  const added = await achat.chat.roomExtensions.put(garden, {name, source, pictures: copies})
  const there = await achat.chat.roomExtensions.load(garden, added)
  expect([there.pictures, there.version, there.isAsWritten]).toEqual([copies, added.version, true])
  expect([await textOf(copies[0]), copies[0].file!.url === pictures[0].file!.url]).toEqual([PICTURE.toString(), false])
  expect([sent.length, sent.includes(PICTURE.toString())]).toEqual([1, false])
})
