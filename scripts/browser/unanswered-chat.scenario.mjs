// Writing to somebody without making a chat too many, or going to a wrong one: when they've invited us, when it fails although
// the server has made the room, and when they left an old chat for a new one.
import assert from 'node:assert/strict'
import {hold, until} from './fixture.mjs'

export const run = async ({page, app, gate, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const joined = async () => (await alice.getJoinedRooms()).joined_rooms.length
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
  const bobId = bob.getUserId()

  await bob.createRoom({preset: 'trusted_private_chat', is_direct: true, invite: [alice.getUserId()]})
  // It takes a moment longer until achat knows that it's to a direct chat.
  await page.getByRole('button', {name: 'People', exact: true}).click()
  await page.getByText('You’re invited').waitFor()
  await write(bobId)
  await page.getByText(/invited you\./).waitFor()
  await page.goto(`${app}/#/screen/verify/${encodeURIComponent(bobId)}`)
  await page.getByRole('button', {name: /^Ask/}).click()
  await page.getByText('They’ve invited you to a chat. Accept that first.').waitFor()
  await toList()
  await page.getByText('You’re invited').click()
  await page.getByRole('button', {name: 'Decline'}).click()
  await until('the invitation to be gone', async () => await page.getByText('You’re invited').count() === 0) // from the list and the chat, which don't go at once
  await page.getByRole('button', {name: 'People', exact: true}).click()
  assert.equal(await joined(), before)
  step('writing to somebody who has invited us, or asking to verify them, leads to their invitation')

  const nobody = '@nobody:nowhere.invalid'
  for (let tries = 1; tries <= 3; tries++) {
    await write(nobody)
    await page.getByRole('alert').getByText(/^The server nowhere\.invalid doesn’t answer/).waitFor()
    if (tries === 1) await shot('refused')
    await toList()
    await page.locator('.room-name').getByText('Empty Room').waitFor() // achat has heard of it
    assert.equal(await joined() - before, 1, `after ${tries} tries`)
  }
  await shot('list')
  step('trying again to write to somebody whose server doesn’t answer makes no more chats')

  // The room gets made, but he can't be invited just then.
  gate.meddle = async ({path, body, token}) => {
    if (!/\/createRoom/.test(path)) return
    gate.meddle = null
    assert.ok((await fetch(`${homeserver}${path}`, {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: JSON.stringify({...JSON.parse(body), invite: []})})).ok)
    return {status: 504}
  }
  await write(bobId)
  await page.getByRole('alert').or(page.locator('.error')).first().waitFor()
  await toList()
  await until('achat to have heard of it', async () => await page.locator('.room-name').getByText('Empty Room').count() === 2)
  await write(bobId)
  const box = page.getByLabel('Message', {exact: true})
  await box.waitFor()
  const invited = await until('Bob to be invited', () => bob.getRooms().find(room => room.getMyMembership() === 'invite' && room.getDMInviter()))
  assert.ok(decodeURIComponent(page.url()).endsWith(invited.roomId), page.url())
  await bob.joinRoom(invited.roomId)
  await until('it to count as the chat with Bob', () => alice.getAccountData('m.direct')?.getContent()[bobId]?.includes(invited.roomId))
  assert.equal(await joined() - before, 2)
  step('it goes on with the chat that’s there once they can be invited')

  const [old, newer] = [invited.roomId, (await bob.createRoom({preset: 'trusted_private_chat', is_direct: true, invite: [alice.getUserId()]})).room_id]
  await bob.leave(old)
  await toList()
  await page.getByText('You’re invited').click()
  const hearAgain = hold(gate, 'syncsHeld') // the engine's list says only after the next one that it's a direct chat
  await page.getByRole('button', {name: 'Accept'}).click()
  await box.waitFor()
  await until('it to count as a chat with Bob', () => alice.getAccountData('m.direct')?.getContent()[bobId]?.includes(newer))
  const isAt = roomId => decodeURIComponent(page.url()).endsWith(roomId)
  const writesInNewer = async () => {
    await write(bobId)
    await box.waitFor()
    assert.ok(isAt(newer), `it went to ${isAt(old) ? 'the old chat' : page.url()}`)
  }
  await writesInNewer()
  hearAgain()
  await page.reload()
  await box.waitFor()
  await writesInNewer()
  assert.equal(bob.getRoom(old).getMyMembership(), 'leave', 'nobody asks him back')
  step('with an old chat that they left and a new one, it goes to the new one')
}
