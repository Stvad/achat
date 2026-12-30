// A chat that was filled before this person joined, as a bridge does it: joining is the newest that happened there, and says nothing.
import assert from 'node:assert/strict'
import {encryption, until, untilHeard} from './fixture.mjs'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const filled = async (name, more = []) => {
    const {room_id: roomId} = await bob.createRoom({name, invite: [alice.getUserId()], initial_state: more})
    await until('Bob’s app to know who is invited', () => bob.getRoom(roomId)?.getMember(alice.getUserId())?.membership === 'invite') // or she gets no keys
    await bob.sendTextMessage(roomId, `said in ${name}`)
    return roomId
  }
  await page.goto(app)
  await signIn()
  await unlock()
  const row = name => page.getByRole('link', {name: new RegExp(name)})
  await untilHeard(bob, 'Bob’s app to hear of this device', async () => ((await bob.getCrypto().getUserDeviceInfo([alice.getUserId()])).get(alice.getUserId())?.size ?? 0) > 1)
  // With the page there already, which gets the keys, because it's invited when Bob writes.
  const [plain, locked] = [await filled('Rowing'), await filled('Climbing', [encryption])]
  const {room_id: empty} = await bob.createRoom({name: 'Nothing yet', invite: [alice.getUserId()]})
  for (const name of ['Rowing', 'Climbing', 'Nothing yet']) await row(name).getByText('You’re invited').waitFor()
  for (const roomId of [plain, locked, empty]) await alice.joinRoom(roomId)
  await row('Rowing').getByText('said in Rowing').waitFor()
  await row('Climbing').getByText('said in Climbing').waitFor()
  await shot('joined')
  step('the list shows what was said last, not that this person joined')
  await page.reload()
  await row('Rowing').getByText('said in Rowing').waitFor()
  await row('Climbing').getByText('said in Climbing').waitFor()
  await bob.sendTextMessage(locked, 'up already?')
  await row('Climbing').getByText('up already?').waitFor()
  step('also after achat was opened anew, and what’s said later shows as ever')
}
