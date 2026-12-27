// Writing to somebody for the first time fails although the server has made the room. Trying again goes on with that one.
import assert from 'node:assert/strict'
import {until} from './fixture.mjs'

export const run = async ({page, app, gate, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  let loses = false
  // Not 'lose': Chromium repeats a request by itself when the connection just ends.
  gate.meddle = async ({path, body, token}) => {
    if (!loses || !/\/createRoom/.test(path)) return
    loses = false
    assert.ok((await fetch(`${homeserver}${path}`, {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body})).ok)
    return {status: 504}
  }
  const joined = async () => (await (await fetch(`${alice.baseUrl}/_matrix/client/v3/joined_rooms`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()).joined_rooms.length
  const directWith = id => alice.getAccountData('m.direct')?.getContent()[id] ?? []
  const write = async id => {
    await page.goto(`${app}/#/screen/join/${encodeURIComponent(`https://matrix.to/#/${id}`)}`)
    await page.getByRole('button', {name: 'Send a message'}).click()
  }
  const toList = async () => {
    await page.goto(`${app}/#/`)
    await page.getByRole('link', {name: 'New chat'}).waitFor()
  }
  await page.goto(app)
  await signIn()
  await unlock()
  const before = await joined()

  const nobody = '@nobody:nowhere.invalid'
  for (let tries = 1; tries <= 3; tries++) {
    await write(nobody)
    await page.getByText(/nowhere\.invalid\.$/).waitFor()
    if (tries === 1) await shot('refused')
    await toList()
    await page.locator('.room-name').getByText('Empty Room').waitFor() // achat has heard of it
    assert.equal(await joined() - before, 1, `after ${tries} tries`)
  }
  await shot('list')
  step('trying again to write to somebody whose server doesn’t answer makes no more chats')

  const bobId = bob.getUserId()
  loses = true
  await write(bobId)
  const invited = await until('Bob to be invited', () => bob.getRooms().find(room => room.getMyMembership() === 'invite' && room.getDMInviter()))
  await page.getByRole('alert').or(page.locator('.error')).first().waitFor()
  await toList()
  await write(bobId)
  const box = page.getByLabel('Message', {exact: true})
  await box.waitFor()
  assert.equal(decodeURIComponent(page.url()).endsWith(invited.roomId), true, page.url())
  await bob.joinRoom(invited.roomId)
  await until('it to count as the chat with Bob', () => directWith(bobId).includes(invited.roomId))
  assert.equal(await joined() - before, 2)
  step('it goes on with the chat that was made although the answer got lost')
}
