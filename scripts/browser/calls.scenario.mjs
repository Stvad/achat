// A call from another app leaves a trace, although achat can't take one: both kinds, encrypted or not, whether the chat
// is open or not.
import assert from 'node:assert/strict'
import {happenedIn, openRoom, plainText, until} from './fixture.mjs'

const CALL = ['m.call.invite', {call_id: 'a', party_id: 'b', version: '1', lifetime: 60_000, offer: {type: 'offer', sdp: 'v=0'}}]
const elementCall = () => ['org.matrix.msc4075.rtc.notification', {'m.mentions': {room: true, user_ids: []}, notification_type: 'ring', sender_ts: Date.now(), lifetime: 30_000}]

export const run = async ({page, context, browserName, app, homeserver, alice, bob, roomId: secret, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Bob')
  const {room_id: garden} = await alice.createRoom({name: 'Garden', invite: [bob.getUserId()]})
  await bob.joinRoom(garden)
  await plainText(bob, garden, 'shall we talk?')

  await page.goto(app)
  await signIn()
  await unlock()
  const linesAre = async (what, wanted) => {
    let found
    await until(what, async () => wanted.test((found = await happenedIn(page)).join(' | '))).catch(error => { throw new Error(`${error.message}. There were: ${found.join(' | ')}`) })
  }
  const back = async () => {
    await page.getByRole('link', {name: 'Back to rooms'}).click()
    await page.getByRole('link', {name: /Garden/}).waitFor()
  }

  /** Nothing may wait for the server, which can take forever. */
  const asked = []
  page.on('request', request => /\/relations\//.test(request.url()) && asked.push(request.url()))

  await openRoom(page, /Garden/)
  await linesAre('the chat', /^“Bob” joined$/)
  await bob.sendEvent(garden, ...CALL)
  await linesAre('a call between two people', /\| “Bob” called at \d+:\d\d [AP]M\. achat can’t take calls yet$/)
  await plainText(bob, garden, 'I’ll try the other way')
  await bob.sendEvent(garden, ...elementCall())
  await linesAre('a call of Element Call', /yet \| “Bob” called at \d+:\d\d [AP]M\. achat can’t take calls yet$/)
  step('both kinds of call show at once in an open chat')
  const {event_id: second} = await bob.sendEvent(garden, ...elementCall())
  await linesAre('two in a row', /\| “Bob” called 2 times, the last at \d+:\d\d [AP]M\. achat can’t take calls yet$/)
  await bob.redactEvent(garden, second)
  await linesAre('one of them to be deleted', /yet \| “Bob” called at \d+:\d\d [AP]M\. achat can’t take calls yet$/)
  await bob.sendEvent(garden, ...elementCall())
  await linesAre('two again', /\| “Bob” called 2 times, [^|]*$/)

  await back()
  const row = page.getByRole('link', {name: /Secret plans/})
  await row.getByLabel('1 unread').waitFor()
  await bob.sendEvent(secret, ...CALL)
  await row.getByLabel('2 unread').waitFor()
  await bob.sendEvent(secret, ...elementCall())
  await openRoom(page, /Secret plans/)
  await linesAre('those that came before it was opened', /^“Bob” joined \| “Bob” called 2 times, the last at \d+:\d\d [AP]M\. achat can’t take calls yet$/)
  await back()
  await until('nothing to be unread', async () => !await row.getByLabel(/unread/).count())
  step('also in an encrypted chat that wasn’t open, where one between two people counts as unread until somebody looks')

  await page.reload()
  await openRoom(page, /Garden/)
  await linesAre('the same after a reload', /^“Bob” joined \| “Bob” called at .* yet \| “Bob” called 2 times, .* yet$/)
  assert.deepEqual(asked, [])

  if (browserName === 'chromium') {
    // What the homeserver would push, and the real words for what's in it.
    const {event_id: eventId} = await bob.sendEvent(secret, ...elementCall())
    const response = await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(secret)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})
    const {sender, type, content} = await response.json()
    assert.equal(type, 'm.room.encrypted')
    await page.evaluate(async () => { await navigator.serviceWorker.ready })
    const [worker] = context.serviceWorkers()
    let said
    await until('the key to be here', async () => said = await worker.evaluate(async push => {
      const message = await self.decryptMessage(push)
      return message && self.words.describe(message.type, message.content)
    }, {roomId: secret, sender, content}))
    assert.equal(said, 'Called. achat can’t take calls yet')
    step('a notification has words for it too')
  }

  await shot('narrow')
}
