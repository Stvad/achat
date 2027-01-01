// Calls on a server with “sticky” events (MSC4354): ones that it also gives to those who come later, for a while. Element Call may
// send its notices like that, and the engine has another way for them than for the usual ones. Either way a call shows at once, and once.
import assert from 'node:assert/strict'
import {happenedIn, openRoom, plainText, until} from './fixture.mjs'

export const everyFewHours = 'a call that’s missing or there twice: achat can’t take any, and the usual ones have fast tests (calls.test.ts)'

export const settings = {experimental_features: {msc4354_enabled: true}}

const NOTICE = 'org.matrix.msc4075.rtc.notification'
const STICKY_MS = 60_000
const notice = () => ({'m.mentions': {room: true, user_ids: []}, notification_type: 'ring', sender_ts: Date.now(), lifetime: 30_000})

export const run = async ({page, app, homeserver, alice, bob, roomId: secret, signIn, unlock, step}) => {
  await bob.setDisplayName('Bob')
  const {room_id: garden} = await alice.createRoom({name: 'Garden', invite: [bob.getUserId()]})
  await bob.joinRoom(garden)
  await plainText(bob, garden, 'shall we talk?')
  await page.goto(app)
  await signIn()
  await unlock()

  const asServed = async (roomId, eventId) => (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`,
    {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
  const calls = async () => (await happenedIn(page)).filter(line => /called/.test(line))
  const kinds = {
    'a usual one': roomId => bob.sendEvent(roomId, NOTICE, notice()),
    'a sticky one': roomId => bob._unstable_sendStickyEvent(roomId, STICKY_MS, null, NOTICE, {...notice(), msc4354_sticky_key: 'call'}),
    // The engine keeps only the newest with the same key.
    'another with the same key': roomId => bob._unstable_sendStickyEvent(roomId, STICKY_MS, null, NOTICE, {...notice(), msc4354_sticky_key: 'call'}),
    'a sticky one without a key': roomId => bob._unstable_sendStickyEvent(roomId, STICKY_MS, null, NOTICE, notice()),
  }
  for (const [roomId, name, isEncrypted] of [[garden, /Garden/, false], [secret, /Secret plans/, true]]) {
    await openRoom(page, name)
    await until('the chat', async () => (await happenedIn(page)).length > 0)
    let wanted = 0
    const areThereOnce = async what => {
      await until(`${what} to show in ${name}`, async () => (await calls()).length === wanted)
      // Once this is here, too, a second copy would be. It also keeps the calls apart, which otherwise become one line.
      const after = `after ${what}.`
      await bob.sendTextMessage(roomId, after)
      await page.locator('.message', {hasText: after}).waitFor()
      const lines = await calls()
      assert.equal(lines.length, wanted, after)
      for (const line of lines) assert.match(line, /^“Bob” called at \d+:\d\d [AP]M\. achat can’t take calls yet$/, after)
    }
    for (const [kind, call] of Object.entries(kinds)) {
      const {event_id: eventId} = await call(roomId)
      const served = await asServed(roomId, eventId)
      assert.equal(served.type, isEncrypted ? 'm.room.encrypted' : NOTICE)
      assert.equal(served.msc4354_sticky !== undefined, kind !== 'a usual one', `the server has to take ${kind} for that`)
      wanted++
      await areThereOnce(kind)
    }
    await page.reload()
    await areThereOnce('a reload')
    await page.getByRole('link', {name: 'Back to rooms'}).click()
    step(`every kind of call shows at once and only once in ${isEncrypted ? 'an encrypted' : 'a'} chat`)
  }
}
