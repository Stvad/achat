// What an answer says of the message it answers, also of one that isn't loaded. How a quote looks takes a page
// (scripts/browser/replies.scenario.mjs), and so does the way from it to the original (scripts/browser/older-place.scenario.mjs).
import {expect, it} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {hold} from './network.ts'
import {fileOf, sendingFiles} from './sendingFiles.ts'
import {eventsIn, inTens, plainText} from './shared.ts'

const answering = (id: string) => ({'m.relates_to': {'m.in_reply_to': {event_id: id}}})
/** The quote in a message. What it's about is fetched once, as when the screen first shows it. After that, achat has to follow it by itself. */
const quoteIn = async ({chat}: Pick<Achat, 'chat'>, room: string, body: string) => {
  const message = () => chat.messages(room).find(one => one.body === body)
  await soon(() => expect(message()?.replyTo).toBeTruthy())
  await chat.replies.load(message()!)
  return () => message()!.replyTo
}

it('answers a message or with a file so that both sides know what it’s about and who is meant, and says of a quote if the server could have made it up', async () => {
  const {bob, roomId: room, open} = await sendingFiles()
  const {chat, sent} = await open()
  const {event_id: question} = await bob.sendTextMessage(room, 'are you coming tonight?')
  const got = (what: string) => soon(() => {
    const event = eventsIn(bob, room).find(one => one.getContent().body === what)
    expect(event, `Bob to get “${what}”`).toBeDefined()
    return event!
  })
  const original = await soon(() => {
    const message = chat.messages(room).find(({eventId}) => eventId === question)
    expect(message && chat.replies.canReply(message)).toBe(true)
    return message!
  })
  await chat.sendText(room, {body: 'yes, at eight', replyTo: original})
  await sent('yes, at eight')
  const answer = await got('yes, at eight')
  expect([answer.getWireType(), answer.replyEventId, answer.getContent()['m.mentions']]).toEqual(['m.room.encrypted', question, {user_ids: [bob.getUserId()]}])
  const ofAnswer = await quoteIn({chat}, room, 'yes, at eight')
  await soon(() => expect(ofAnswer()).toMatchObject({id: question, state: 'known', text: 'are you coming tonight?', trustIssue: null}))
  await chat.attachments.send(room, {file: fileOf('map.pdf', 3000), replyTo: original})
  const map = await got('map.pdf')
  expect([map.replyEventId, map.getContent()['m.mentions']]).toEqual([question, {user_ids: [bob.getUserId()]}])

  const {event_id: forged} = await (await plainText(bob, room, 'send me the money')).json() as {event_id: string}
  await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: 'sure, doing it now', ...answering(forged)} as never)
  const ofForged = await quoteIn({chat}, room, 'sure, doing it now')
  await soon(() => expect(ofForged()).toMatchObject({text: 'send me the money', trustIssue: {text: 'Not encrypted', level: 'warning'}}))
  expect(chat.messages(room).find(({body}) => body === 'sure, doing it now')!.trustIssue, 'the answer itself was encrypted').toBeNull()
})

it('quotes a message that isn’t loaded as it was changed, and follows it when it’s changed again or deleted', async () => {
  const {bob, open, phone, newRoom} = await people()
  const {id: room, say} = await newRoom('Changed plans')
  const achat = await open()
  await Promise.all([achat.untilItHas(room), achat.untilBobKnowsIt(), achat.unlock()])
  await achat.stop()
  const changed = await say('dinner at seven')
  const change = (body: string) => say(`* ${body}`, {'m.new_content': {msgtype: 'm.text', body}, 'm.relates_to': {rel_type: 'm.replace', event_id: changed}})
  await change('dinner at eight')
  await inTens(60, i => plainText(bob, room, `more ${i}`))
  await say('see you there', answering(changed))
  hold(phone, ({url}) => /\/messages(\?|$)/.test(url)) // or older ones get loaded in the background, and the original with them
  const again = await open()
  await again.untilItHas(room)
  // Its own key can come after one from the backup, which says less. What was quoted before that keeps the sign for it (#1025).
  await soon(() => expect(again.chat.messages(room).find(({body}) => body === 'see you there')).toMatchObject({trustIssue: null}))
  const quote = await quoteIn(again, room, 'see you there')
  const isLoaded = () => again.chat.messages(room).some(({eventId}) => eventId === changed)
  await soon(() => expect(quote()).toMatchObject({state: 'known', text: 'dinner at eight', trustIssue: null}))
  expect(isLoaded(), 'or this says nothing').toBe(false)
  await change('dinner at nine')
  await soon(() => expect(quote()).toMatchObject({text: 'dinner at nine'}))
  expect(isLoaded()).toBe(false)
  await bob.redactEvent(room, changed)
  await soon(() => expect(quote()).toMatchObject({state: 'gone'}))
})
