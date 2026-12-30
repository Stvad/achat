// Writing to somebody without making a chat too many, or going to a wrong one: when they've invited us, when it fails although
// the server has made the room, and when they left an old chat for a new one.
import assert from 'node:assert/strict'
import {hold, shotInBothColours, until} from './fixture.mjs'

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
  const isInList = async name => await page.locator('.room-name').getByText(name).count() > 0
  const known = new Set((await alice.getJoinedRooms()).joined_rooms)
  const newRooms = async () => (await alice.getJoinedRooms()).joined_rooms.filter(id => !known.has(id))
  /** Rooms of which achat has asked whether anything happened there, the last thing it does before it takes one out of the list. */
  const lookedAt = new Set()
  const watch = async ({path}) => void lookedAt.add(decodeURIComponent(/\/rooms\/([^/]+)\/timestamp_to_event/.exec(path)?.[1] ?? ''))
  gate.meddle = watch
  const refused = () => page.getByRole('alert').getByText(/^The server nowhere\.invalid doesn’t answer/).waitFor()
  /** The hint about their server comes while the button is pressed. It must not push that away, or the tap is lost. */
  const writeAsTheHintComes = async () => {
    let letGo
    const later = new Promise(resolve => { letGo = resolve })
    gate.meddle = async asked => {
      if (/\/profile\//.test(asked.path)) await later
      return watch(asked)
    }
    await page.goto(`${app}/#/screen/join/${encodeURIComponent(`https://matrix.to/#/${nobody}`)}`)
    const button = page.getByRole('button', {name: 'Send a message'})
    await button.hover()
    await page.mouse.down()
    letGo()
    await page.getByText('doesn’t say whether').waitFor()
    await page.mouse.up()
    gate.meddle = watch
  }
  for (let tries = 1; tries <= 3; tries++) {
    await (tries === 1 ? writeAsTheHintComes() : write(nobody))
    await refused()
    if (tries === 1) await shot('refused')
    await toList()
    const [room, ...others] = await newRooms()
    assert.deepEqual(others, [], `after ${tries} tries`)
    await until('achat to have looked at it', () => lookedAt.has(room))
    await until('it to be out of the list', async () => !await isInList('Empty Room'))
    if (tries === 2) await page.reload() // achat still knows it then
  }
  await shotInBothColours(page, shot, 'list')
  step('a chat with somebody whose server doesn’t answer isn’t in the list, and trying again makes no more of them, also after a restart')

  const startGroup = async () => {
    await page.goto(`${app}/#/screen/new-group`)
    await page.getByLabel('Name', {exact: true}).fill('Film night')
    await page.getByLabel('Find a person').fill(nobody)
    await page.locator('.people .person-row').filter({hasText: nobody}).click()
    await page.getByRole('button', {name: /^Create group/}).click()
    await refused()
  }
  const [chatId] = await newRooms()
  await startGroup()
  const groupId = await until('the group to be there', async () => (await newRooms()).find(id => id !== chatId))
  await toList()
  await until('achat to have looked at it', () => lookedAt.has(groupId))
  await until('it to be out of the list', async () => !await isInList('Film night'))
  await alice.sendEvent(groupId, 'm.room.message', {msgtype: 'm.notice', body: 'Popcorn'})
  await page.locator('.room-name').getByText('Film night').waitFor()
  step('neither is a group, until something is written there')

  await write('@somebody:nowhere.invalid')
  await refused()
  const openedId = (await newRooms()).find(id => id !== chatId && id !== groupId)
  await toList()
  await until('achat to have looked at it', () => lookedAt.has(openedId))
  await until('it to be out of the list', async () => !await isInList('Empty Room'))
  gate.sendsToForbid = 1
  await page.goto(`${app}/#/room/${encodeURIComponent(openedId)}`)
  await page.getByLabel('Message', {exact: true}).fill('Are you there?')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await page.locator('.message[data-status=failed]').waitFor()
  await toList()
  await page.locator('.room-name').getByText('Empty Room').waitFor()
  step('one that was opened here is a chat like any other')

  /** As if the last tries had been long ago. */
  await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('achat.unstarted ')).forEach(key =>
    localStorage.setItem(key, JSON.stringify({...JSON.parse(localStorage.getItem(key)), lastAt: Date.now() - 3_600_000}))))
  lookedAt.clear()
  await page.reload()
  await until('achat to leave the chat', async () => !(await newRooms()).includes(chatId))
  await page.locator('.room-name').getByText('Film night').waitFor()
  assert.deepEqual((await newRooms()).sort(), [groupId, openedId].sort(), 'nothing else')
  await until('it to be out of the list', async () => await page.locator('.room-name').getByText('Empty Room').count() === 1)
  for (const id of [groupId, openedId]) await alice.leave(id)
  await until('both to be gone', async () => !await isInList('Film night') && !await isInList('Empty Room'))
  step('achat leaves the chat after a while, but neither the group with a message in it nor the one that was opened')

  // The room gets made, but he can't be invited just then.
  gate.meddle = async ({path, body, token}) => {
    if (!/\/createRoom/.test(path)) return watch({path})
    gate.meddle = watch
    assert.ok((await fetch(`${homeserver}${path}`, {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: JSON.stringify({...JSON.parse(body), invite: []})})).ok)
    return {status: 504}
  }
  await write(bobId)
  await page.getByRole('alert').or(page.locator('.error')).first().waitFor()
  await toList()
  const [withBob] = await newRooms()
  await until('achat to have looked at it', () => lookedAt.has(withBob))
  await write(bobId)
  const box = page.getByLabel('Message', {exact: true})
  await box.waitFor()
  const invited = await until('Bob to be invited', () => bob.getRooms().find(room => room.getMyMembership() === 'invite' && room.getDMInviter()))
  assert.ok(decodeURIComponent(page.url()).endsWith(invited.roomId), page.url())
  await bob.joinRoom(invited.roomId)
  await until('it to count as the chat with Bob', () => alice.getAccountData('m.direct')?.getContent()[bobId]?.includes(invited.roomId))
  assert.deepEqual(await newRooms(), [invited.roomId])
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
