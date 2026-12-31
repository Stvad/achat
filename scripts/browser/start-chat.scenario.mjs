// Starting, joining, declining and leaving conversations, and a room's details.
import assert from 'node:assert/strict'
import {hold, plainText, until} from './fixture.mjs'

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const invite = async (name, topic) => (await bob.createRoom({name, topic, invite: [alice.getUserId()]})).room_id
  const lake = await invite('Lake house', 'Who brings the boat?')
  // A room can claim to replace any other, so what happens to this one must not happen to that one.
  const {room_id: spam} = await bob.createRoom({name: 'Not for me', invite: [alice.getUserId()], creation_content: {predecessor: {room_id: roomId, event_id: '$made-up'}}})
  const {room_id: open} = await bob.createRoom({name: 'Open house', visibility: 'public', preset: 'public_chat', room_alias_name: `open-${Date.now()}`})
  const alias = (await (await fetch(`${bob.baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(open)}/aliases`, {headers: {Authorization: `Bearer ${bob.getAccessToken()}`}})).json()).aliases[0]
  const bobId = bob.getUserId()
  await page.goto(app)
  await signIn()
  await unlock()
  const row = name => page.getByRole('link', {name})
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).filter({visible: true}).click()
  const membership = async id => (await (await fetch(`${bob.baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(id)}/state/m.room.member/${encodeURIComponent(alice.getUserId())}`,
    {headers: {Authorization: `Bearer ${bob.getAccessToken()}`}})).json()).membership
  const mine = id => until('the room on Alice’s other device', () => alice.getRoom(id))

  await row(/Lake house.*invited/s).click()
  await page.getByText(`${bobId.slice(1).split(':')[0]} invited you.`).waitFor()
  await page.getByText('Who brings the boat?').waitFor()
  await shot('invitation')
  await page.getByRole('button', {name: 'Accept'}).click()
  await page.getByLabel('Message', {exact: true}).waitFor()
  await until('Bob to see Alice', () => bob.getRoom(lake).getJoinedMemberCount() === 2)
  await back()
  await row(/Not for me/).click()
  await page.getByRole('button', {name: 'Decline'}).click()
  await row(/Not for me/).waitFor({state: 'detached'})
  await until('Bob to see it', () => bob.getRoom(spam).getMember(alice.getUserId())?.membership === 'leave')
  assert.equal(await membership(roomId), 'join', 'declining must not leave the room the invitation claims to replace')
  step('an invitation says who sent it, and can be accepted or declined, which touches no other room')

  // A device can miss that an invitation is gone, and then no sync says it again. For the last two the server first hears of the no here.
  const [elsewhere, withdrawn, unheard] = [await invite('Declined on the laptop'), await invite('Withdrawn'), await invite('Never heard')]
  // Whoever invites can say something else the second time. The engine still goes by the first, which claims to replace another room.
  await bob.invite(spam, alice.getUserId())
  const strip = ({type, content}) => { if (type === 'm.room.create') delete content.predecessor }
  gate.changeSync = ({rooms = {}}) => rooms[spam]?.invite_state?.forEach(strip)
  for (const name of [/Declined on the laptop/, /Withdrawn/, /Never heard/, /Not for me/]) await row(name).waitFor()
  gate.changeSync = ({rooms = {}}) => [elsewhere, withdrawn, unheard, spam].forEach(id => delete rooms[id])
  await alice.leave(elsewhere)
  await bob.kick(withdrawn, alice.getUserId())
  await until('the server to know', async () => await membership(elsewhere) === 'leave' && await membership(withdrawn) === 'leave')
  const decline = async name => {
    await row(name).click()
    await page.getByRole('button', {name: 'Decline'}).click()
    await row(/Lake house/).waitFor() // back in the list, where it goes once that has worked
  }
  for (const name of [/Declined on the laptop/, /Withdrawn/, /Never heard/]) {
    await decline(name)
    await row(name).waitFor({state: 'detached'})
  }
  await decline(/Not for me/)
  assert.equal(await membership(roomId), 'join', 'nor may a second invitation that claims nothing any more')
  await page.reload()
  await row(/Not for me/).waitFor()
  assert.equal(await page.getByText('You’re invited').count(), 1, 'the others stay away')
  gate.changeSync = null
  step('an invitation that’s gone already, without this device knowing, can be declined as well')

  await page.getByRole('link', {name: 'New chat'}).click()
  await page.getByRole('region', {name: 'New chat'}).waitFor()
  await shot('new-chat')
  // On a wide screen it must stay in its own column, where the conversation can't cover it.
  await page.setViewportSize({width: 1200, height: 800})
  const wide = await page.getByRole('region', {name: 'New chat'}).boundingBox()
  assert.ok(wide.width < 400, `the screen is ${wide.width}px wide`)
  await page.setViewportSize({width: 390, height: 844})
  await page.getByLabel('Find a person').fill(bobId)
  await page.getByRole('button', {name: new RegExp(bobId)}).click()
  const box = page.getByLabel('Message', {exact: true})
  await box.waitFor()
  await box.fill('just the two of us')
  await page.getByRole('button', {name: 'Send'}).click()
  const direct = await until('Bob to be invited', () => bob.getRooms().find(room => room.getMyMembership() === 'invite' && room.roomId !== roomId))
  await bob.joinRoom(direct.roomId)
  const created = await mine(direct.roomId)
  assert.ok(created.hasEncryptionStateEvent(), 'a direct chat is encrypted')
  await until('it to count as direct', () => alice.getAccountData('m.direct')?.getContent()[bobId]?.includes(direct.roomId))
  await page.goBack()
  await page.getByRole('link', {name: 'New chat'}).waitFor()
  await page.getByRole('region', {name: 'New chat'}).waitFor({state: 'detached'})
  // Its title is exactly what the homeserver calls Bob. Notifications rely on that to not repeat his name (public/sw.js).
  const {displayname} = await bob.getProfileInfo(bobId)
  await page.locator('.room-name').getByText(displayname, {exact: true}).waitFor()
  step('a new direct chat is encrypted, and back leads to the list')

  // Her other device can hear it first. As long as achat hasn't, he'd be asked into a new chat.
  await row(displayname).locator('.picture.person').waitFor()
  const hearAgain = hold(gate, 'syncsHeld') // so achat doesn't know yet that he left
  await bob.leave(direct.roomId)
  await page.goto(`${app}/#/screen/join/${encodeURIComponent(`https://matrix.to/#/${bobId}`)}`)
  await page.getByRole('button', {name: 'Send a message'}).click()
  await box.waitFor()
  await until('Bob to be asked back', () => bob.getRoom(direct.roomId).getMyMembership() === 'invite')
  hearAgain()
  step('writing to someone who left the chat asks them back into it')

  await page.goto(`${app}/#/`)
  await page.getByRole('link', {name: 'New chat'}).waitFor()

  await page.getByRole('link', {name: 'New chat'}).click()
  await page.getByRole('link', {name: /New group/}).click()
  await page.getByLabel('Name', {exact: true}).fill('Film night')
  await page.getByLabel('Find a person').fill('bob')
  await page.getByRole('button', {name: new RegExp(bobId)}).waitFor()
  await page.getByLabel('Name', {exact: true}).press('Enter')
  await page.getByLabel('Find a person').press('Enter')
  await page.waitForFunction(() => new Promise(done => requestAnimationFrame(() => done(true))))
  assert.equal(await page.getByRole('button', {name: /Leave out$/}).count(), 0, 'Enter must not pick anyone')
  await page.getByRole('region', {name: 'New group'}).waitFor() // nor create the group
  await page.getByRole('button', {name: new RegExp(bobId)}).click()
  await page.getByRole('button', {name: `${bobId.slice(1).split(':')[0]} is in it. Leave out`}).waitFor()
  await shot('new-group')
  let asked
  gate.meddle = async ({method, path, body}) => { if (method === 'POST' && /\/createRoom/.test(path)) asked = JSON.parse(body) }
  await page.getByRole('button', {name: 'Create group'}).click()
  await page.getByRole('heading', {name: 'Film night'}).waitFor()
  const film = (await until('Bob to be invited to the group', () => bob.getRooms().find(room => room.name === 'Film night'))).roomId
  gate.meddle = null
  assert.ok(asked.initial_state?.some(({type}) => type === 'm.room.encryption'), 'a group is encrypted from its first moment unless told otherwise')
  await bob.joinRoom(film)
  step('a new group is encrypted')

  await page.getByRole('heading', {name: 'Film night'}).getByRole('link').click()
  const about = page.getByRole('region', {name: 'About'})
  await about.getByText(bobId).waitFor()
  await about.getByText('Admin').first().waitFor()
  await about.getByText('2 in this room').waitFor()
  await shot('about')
  await about.getByRole('button', {name: 'Edit'}).click()
  await about.getByLabel('Name').fill('Film club')
  await about.getByLabel('Topic').fill('Thursdays')
  await about.getByLabel('Picture').setInputFiles('public/icon-192.png')
  await shot('edit')
  await about.getByRole('button', {name: 'Save'}).click()
  await page.getByRole('heading', {name: 'Film club', level: 2}).waitFor()
  await until('the new picture', () => about.locator('.about img').evaluate(image => image.naturalWidth === 192).catch(() => false))
  await about.getByText('Thursdays').waitFor()
  await about.getByText('Mentions', {exact: true}).click()
  await about.getByText('The list of chats shows mentions').waitFor()
  await about.getByRole('button', {name: new RegExp(bobId)}).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Remove from this room'}).click()
  await until('Bob to be out', () => bob.getRoom(film).getMyMembership() === 'leave')
  await about.getByText(bobId).waitFor({state: 'detached'})
  step('a room can be renamed, given a picture, made quieter, and people removed')

  await about.getByRole('link', {name: 'Add people'}).click()
  await page.getByLabel('Find a person').fill(bobId)
  const question = page.getByRole('dialog', {name: /^Invite .*\?$/})
  await page.getByRole('button', {name: new RegExp(bobId)}).click()
  await question.getByText(bobId).waitFor()
  await question.getByText('They can also read what was written here before.').waitFor()
  await shot('invite-question')
  await question.getByRole('button', {name: 'Cancel'}).click()
  await question.waitFor({state: 'detached'})
  await page.getByLabel('Find a person').fill(bobId)
  await page.getByRole('button', {name: new RegExp(bobId)}).click()
  await question.waitFor()
  assert.equal(await question.getByRole('button', {name: 'Invite'}).evaluate(button => button === document.activeElement), true, 'Enter invites')
  await question.getByRole('button', {name: 'Invite'}).click()
  await page.getByText(/is invited\.$/).waitFor()
  await until('Bob’s new invitation', () => bob.getRoom(film).getMyMembership() === 'invite')
  step('inviting someone says that they can read the history')

  await page.goto(`${app}/#/room/${encodeURIComponent(lake)}`)
  await page.getByRole('heading', {name: 'Lake house'}).getByRole('link').click()
  await about.getByText(bobId).waitFor()
  assert.equal(await about.getByRole('button', {name: 'Edit'}).count(), 0, 'only those who may change the room are offered it')
  await about.getByRole('button', {name: new RegExp(bobId)}).click()
  assert.equal(await page.getByRole('button', {name: 'Remove from this room'}).count(), 0)
  await page.keyboard.press('Escape')
  page.once('dialog', dialog => dialog.accept())
  await about.getByRole('button', {name: 'Leave this room'}).click()
  await until('Bob to see Alice go', () => bob.getRoom(lake).getMember(alice.getUserId())?.membership === 'leave')
  await row(/Lake house/).waitFor({state: 'detached'})
  step('without the rights, a room offers only leaving')

  const withBob = page.locator('.room-name').getByText(displayname, {exact: true})
  await bob.joinRoom(direct.roomId)
  await withBob.click()
  await page.getByRole('heading', {name: displayname, level: 2}).getByRole('link').click()
  await about.getByRole('heading', {name: 'In this chat'}).waitFor()
  await shot('about-friend')
  const removing = new Promise(resolve => page.once('dialog', dialog => {
    resolve(dialog.message())
    void dialog.accept()
  }))
  await about.getByRole('button', {name: 'Remove this chat'}).click()
  assert.match(await removing, /^Remove the chat “/)
  await withBob.waitFor({state: 'detached'})
  await until('Alice to be out', async () => await membership(direct.roomId) === 'leave')
  await page.goto(`${app}/#/screen/join/${encodeURIComponent(`https://matrix.to/#/${bobId}`)}`)
  await page.getByRole('button', {name: 'Send a message'}).click()
  await box.waitFor()
  await until('a new chat with Bob', () => bob.getRooms().some(room => room.getMyMembership() === 'invite' && ![direct.roomId, film].includes(room.roomId)))
  await back()
  step('a chat with a friend can be removed, and begun anew')

  await plainText(bob, roomId, `come to https://matrix.to/#/${encodeURIComponent(alias)} tonight`)
  await row(/Secret plans.*come to/s).click()
  await page.locator('.message').getByRole('link', {name: /matrix\.to/}).click()
  await page.getByRole('heading', {name: 'Open house'}).waitFor()
  await shot('join')
  await page.getByRole('button', {name: 'Join'}).click()
  await box.waitFor()
  await until('Bob to see Alice there', () => bob.getRoom(open).getJoinedMemberCount() === 2)
  step('a matrix.to link shows the room here, and joins it')

  const {room_id: space} = await alice.createRoom({name: 'Village', creation_content: {type: 'm.space'}})
  await page.getByRole('link', {name: 'Back to rooms'}).filter({visible: true}).click()
  await page.getByRole('button', {name: 'Village', exact: true}).waitFor() // until then achat rightly offers to join it
  await page.goto(`${app}/#/screen/join/${encodeURIComponent(`https://matrix.to/#/${space}`)}`)
  await until('the list', () => page.url().endsWith('#/'))
  step('a link to a space leads to the list, not to an empty conversation')
}
