// The small picture of a photo that's quoted: that the engine takes what achat reads from an event by itself.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {keysInBackup, uploadEncrypted} from './shared.ts'

it('gets the picture of a quoted photo, whether its message is loaded or not', async () => {
  const {alice, bob, newRoom, open} = await people()
  const {id: room, say} = await newRoom('Old photos')
  const [full, small] = await Promise.all(['full', 'small'].map(what => uploadEncrypted(bob, new TextEncoder().encode(what))))
  const photo = await say('lake.png', {msgtype: 'm.image', file: full, info: {mimetype: 'image/png', size: 4_000_000, thumbnail_file: small}})
  const about = (body: string) => say(body, {'m.relates_to': {'m.in_reply_to': {event_id: photo}}})
  await about('at once')
  await Promise.all(Array.from({length: 60}, (_, i) => say(`filler ${i}`)))
  await about('much later')
  await keysInBackup(alice, 2)
  const {chat, unlock, untilItHas} = await open()
  await untilItHas(room)
  await unlock()
  const quoteIn = (words: string) => chat.messages(room).find(({body}) => body === words)?.replyTo ?? null
  const seen = async (words: string) => {
    const {picture} = quoteIn(words)!
    return (await chat.attachments.tiny(picture!))?.text()
  }
  await soon(() => expect(quoteIn('much later')).not.toBeNull())
  expect(chat.messages(room).some(({eventId}) => eventId === photo), 'or this would mean nothing').toBe(false)
  await chat.replies.load({roomId: room, replyTo: quoteIn('much later'), linked: []})
  await soon(() => expect(quoteIn('much later')?.picture).toBeTruthy())
  expect(await seen('much later')).toBe('small')
  await soon(async () => {
    await chat.history.loadOlder(room)
    expect(quoteIn('at once')).not.toBeNull()
  })
  await soon(() => expect(quoteIn('at once')?.picture).toBeTruthy())
  expect(await seen('at once')).toBe('small')
})
