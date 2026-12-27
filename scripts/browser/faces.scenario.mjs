// Faces beside messages in a group, once for each group of messages, and the page about a person that they lead to.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {device, encryption, inConversation, openRoom, sendInThread, setUpRecovery, until} from './fixture.mjs'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot, homeserver}) => {
  const name = `jonas-${alice.getUserIdLocalpart()}`
  const jonas = await device(homeserver, name, {register: true})
  await setUpRecovery(jonas, name) // or each of his messages has a warning
  const {content_uri: picture} = await bob.uploadContent(readFileSync('public/icon-192.png'), {type: 'image/png'})
  await Promise.all([bob.setDisplayName('Mika Lund'), bob.setAvatarUrl(picture), jonas.setDisplayName('Jonas Feld')])
  const {room_id: room} = await alice.createRoom({name: 'Lake weekend', invite: [bob, jonas].map(each => each.getUserId()), initial_state: [encryption]})
  await Promise.all([bob, jonas].map(each => each.joinRoom(room)))
  await page.goto(app)
  await signIn()
  await unlock()
  await until('Jonas to know this device', async () => [...(await jonas.getCrypto().getUserDeviceInfo([alice.getUserId()], true)).get(alice.getUserId())?.keys() ?? []].length === 2)
  const {event_id: map} = await bob.sendTextMessage(room, 'Also, I found the old map')
  await bob.sendTextMessage(room, 'It has the path behind the mill, which isn’t in any of the new ones. We could try that on Saturday if it’s dry')
  await jonas.sendTextMessage(room, 'this is what we’re driving five hours for')
  await openRoom(page, /Lake weekend/)
  await inConversation(page, 'five hours for').waitFor()
  await page.getByLabel('Message', {exact: true}).fill('I’m in!')
  await page.getByRole('button', {name: 'Send'}).click()
  await page.locator('.message.mine[data-status=sent]').waitFor()
  await jonas.sendTextMessage(room, 'Who brings the stove?')
  await inConversation(page, 'the stove').waitFor()
  await sendInThread(jonas, room, map, 'Is it readable?')
  await page.getByText('1 reply').waitFor()
  await page.waitForTimeout(500) // for the picture, only on the screenshots
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({colorScheme})
    await shot(`narrow-${colorScheme}`)
    await page.setViewportSize({width: 1200, height: 760})
    await shot(`wide-${colorScheme}`)
    await page.setViewportSize({width: 390, height: 844})
  }
  await page.emulateMedia({colorScheme: 'light'})

  const faces = page.locator('.conversation .face')
  await page.locator('.conversation .face img').waitFor()
  assert.deepEqual(await faces.allInnerTexts(), ['ML', 'JF', 'JF'], 'once for each group, and none for one’s own')
  const left = text => inConversation(page, text).locator('xpath=ancestor::li[1]//*[contains(@class, "bubble")]').boundingBox().then(({x}) => x)
  assert.equal(await left('the old map'), await left('path behind the mill'), 'those without a face are in line')
  step('everyone in a group has their face beside what they write, once')

  await page.getByRole('link', {name: '1 reply'}).click()
  const thread = page.getByRole('region', {name: 'Thread'})
  await thread.locator('.face').last().click()
  const about = page.getByRole('region', {name: 'Person'})
  await about.getByRole('heading', {name: 'Jonas Feld'}).waitFor()
  await about.getByText(jonas.getUserId()).waitFor()
  await about.getByRole('button', {name: 'Send a message'}).waitFor()
  await shot('person')
  await about.getByRole('button', {name: 'Back to the conversation'}).click()
  await thread.getByText('Is it readable?').waitFor()
  await thread.getByRole('button', {name: 'Back to the conversation'}).click()
  await page.locator('.conversation .sender', {hasText: 'Mika Lund'}).click()
  await about.getByRole('heading', {name: 'Mika Lund'}).waitFor()
  await about.getByRole('button', {name: 'Back to the conversation'}).click()
  await inConversation(page, 'the stove').waitFor()
  step('a tap on a face or a name opens that person, and leads back to where it was')

  await page.locator('.conversation .face').last().click()
  await about.getByRole('button', {name: 'Send a message'}).click()
  await page.locator('.conversation > .bar h2', {hasText: 'Jonas Feld'}).waitFor()
  await until('him to be asked', () => jonas.getRooms().some(each => each.getMyMembership() === 'invite'))
  step('writing to that person leads to a chat with them, not back to the group')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'written before achat existed').waitFor()
  await until('no face', async () => await page.locator('.face').count() === 0)
  assert.equal(await page.locator('.has-beside').count(), 0)
  step('two people see none')
  jonas.stopClient()
}
