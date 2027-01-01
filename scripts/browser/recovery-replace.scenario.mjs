// A lost recovery key: with another device still signed in, and without one, approved on the
// server's own page as on matrix.org. The test server has no such page, so the gate plays its part.
import assert from 'node:assert/strict'
import {inConversation, isBesideRooms, menuOf, openRoom, openSettings, PASSWORD, post, until} from './fixture.mjs'
import {confirmSaved, isUnlocked, isUpload, keysOnServer, newDevice, openRecovery, shownKey, unlockWith} from './newcomer.mjs'

export const everyFewHours = 'what a new recovery key opens has a test with the real engine (newRecoveryKey.test.ts), and starting over has fast ones (recovery.test.ts)'

const APPROVE = 'https://account.example/?action=org.matrix.cross_signing_reset'

const remindOf = async (page, text) => {
  await openRoom(page, /Secret plans/)
  await (await menuOf(page, text)).getByRole('button', {name: 'Remind me'}).click()
  await page.getByRole('region', {name: 'Remind me'}).getByRole('button', {name: /In an hour/}).click()
  await page.locator('.message', {hasText: text}).getByRole('link', {name: /⏰/}).waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
}
const hasOneReminder = async page => {
  const settings = await openSettings(page)
  await settings.getByText('1 reminder').waitFor()
  await settings.getByRole('link', {name: 'Back to rooms'}).click()
}

export const run = async world => {
  const {homeserver, gate, me, alice, bob, roomId, recoveryKey, step, shot} = world
  const id = alice.getUserId()
  const phone = await newDevice(world, me)
  await unlockWith(phone.page, recoveryKey)
  await isUnlocked(phone.page)
  await remindOf(phone.page, 'written before achat existed')
  const before = await keysOnServer(homeserver, id, phone.token)
  await openRecovery(phone.page)
  await shot('ready', phone.page)
  await phone.page.setViewportSize({width: 1280, height: 800})
  await isBesideRooms(phone.page, 'Recovery')
  await shot('ready-wide', phone.page)
  await phone.page.emulateMedia({colorScheme: 'dark'})
  await shot('ready-wide-dark', phone.page)
  await phone.page.emulateMedia({colorScheme: null})
  await phone.page.setViewportSize({width: 390, height: 844})
  await phone.page.getByRole('button', {name: 'Make a new recovery key'}).click()
  const newer = await shownKey(phone.page)
  await confirmSaved(phone.page, newer)
  const after = await keysOnServer(homeserver, id, phone.token)
  assert.deepEqual([after.identity, after.backup], [before.identity, before.backup], 'only the recovery key may change')
  await phone.close()
  const laptop = await newDevice(world, me)
  await unlockWith(laptop.page, newer)
  await hasOneReminder(laptop.page)
  await laptop.close()
  step('a new recovery key takes the place of a lost one, and opens everything else as it was, reminders too')

  const last = await newDevice(world, me)
  let approved = false
  const asked = [] // the identities that achat wanted to upload, in the order of asking
  gate.meddle = async request => {
    if (!isUpload(request)) return
    const {path, body, token} = request
    asked.push(JSON.stringify(JSON.parse(body).master_key.keys))
    if (!approved) return {status: 401, json: {session: 'dummy', flows: [{stages: ['m.oauth']}], params: {'m.oauth': {url: APPROVE}}}}
    const auth = {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD}
    const answer = await post(`${homeserver}${path}`, token, {...JSON.parse(body), auth})
    return {status: answer.status, json: await answer.json()}
  }
  await last.page.context().route('https://account.example/**', route => route.fulfill({contentType: 'text/html', body: 'Approve'}))
  const startOver = async () => {
    await last.page.getByRole('button', {name: 'I can’t get my keys back'}).click()
    await last.page.getByRole('button', {name: 'Start over'}).click()
    const opening = last.page.context().waitForEvent('page')
    await last.page.getByRole('link', {name: 'Open account.example'}).click()
    const approval = await opening
    assert.equal(approval.url(), APPROVE)
    await last.page.getByText('Waiting for your approval').waitFor()
    return approval
  }
  await last.page.getByRole('button', {name: 'Enter recovery key'}).click()
  await last.page.getByRole('link', {name: 'I can’t find it'}).click()
  await (await startOver()).close()
  await shot('approve', last.page)
  await last.page.getByRole('button', {name: 'Go back'}).click()
  assert.deepEqual(await keysOnServer(homeserver, id, last.token), after, 'nothing may change before the approval')
  step('starting over changes nothing until it’s approved, and can be called off')

  const calledOff = asked.at(-1)
  const approval = await startOver()
  // An attempt that was called off can ask once more, up to half a second later. Approved then, it would go on
  // beside this one. Once this one asks again after its own half second, that is over.
  await until('it to ask again', () => asked.filter(identity => identity !== calledOff).length > 2)
  approved = true
  await approval.close()
  await last.page.getByText('Save your recovery key').waitFor()
  const newest = await shownKey(last.page)
  await confirmSaved(last.page, newest)
  gate.meddle = null
  const now = await keysOnServer(homeserver, id, last.token)
  assert.ok(now.identity !== after.identity && now.backup !== after.backup)
  await last.page.getByRole('link', {name: 'Done'}).click()
  await bob.sendTextMessage(roomId, 'written after starting over')
  await openRoom(last.page, /Secret plans/)
  await inConversation(last.page, 'written after starting over').waitFor()
  await last.page.getByRole('link', {name: 'Back to rooms'}).click()
  await remindOf(last.page, 'written after starting over')
  await hasOneReminder(last.page)
  await last.close()
  step('after the approval there are new keys, the new recovery key opens them, and there can be reminders again')
}
