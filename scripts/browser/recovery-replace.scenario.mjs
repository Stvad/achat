// A lost recovery key: with another device still signed in, and without one, approved on the
// server's own page as on matrix.org. The test server has no such page, so the gate plays its part.
import assert from 'node:assert/strict'
import {openRoom, PASSWORD, post} from './fixture.mjs'
import {confirmSaved, isUnlocked, keysOnServer, newDevice, shownKey, unlockWith} from './newcomer.mjs'

const APPROVE = 'https://account.example/?action=org.matrix.cross_signing_reset'

export const run = async world => {
  const {homeserver, gate, me, alice, recoveryKey, step, shot} = world
  const id = alice.getUserId()
  const phone = await newDevice(world, me)
  await unlockWith(phone.page, recoveryKey)
  await isUnlocked(phone.page)
  const before = await keysOnServer(homeserver, id, phone.token)
  await phone.page.getByRole('link', {name: 'Manage'}).click()
  await shot('ready', phone.page)
  await phone.page.getByRole('button', {name: 'Make a new recovery key'}).click()
  const newer = await shownKey(phone.page)
  await confirmSaved(phone.page, newer)
  const after = await keysOnServer(homeserver, id, phone.token)
  assert.deepEqual([after.identity, after.backup], [before.identity, before.backup], 'only the recovery key may change')
  await phone.close()

  const laptop = await newDevice(world, me)
  const {page} = laptop
  await unlockWith(page, recoveryKey)
  await page.getByText('doesn’t match this account').waitFor()
  await page.getByLabel('Recovery key or passphrase').fill(newer)
  await page.getByRole('button', {name: 'Unlock'}).click()
  await isUnlocked(page)
  await openRoom(page, /Secret plans/)
  await page.getByRole('listitem').getByText('written before achat existed').waitFor()
  await laptop.close()
  step('a new recovery key takes the place of a lost one, and nothing else changes')

  const last = await newDevice(world, me)
  let approved = false
  gate.meddle = async ({method, path, body, token}) => {
    if (method !== 'POST' || !/\/keys\/device_signing\/upload/.test(path)) return
    if (!approved) return {status: 401, json: {session: 'dummy', flows: [{stages: ['m.oauth']}], params: {'m.oauth': {url: APPROVE}}}}
    const auth = {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD}
    const answer = await post(`${homeserver}${path}`, token, {...JSON.parse(body), auth})
    return {status: answer.status, json: await answer.json()}
  }
  await last.page.context().route('https://account.example/**', route => route.fulfill({contentType: 'text/html', body: 'Approve'}))
  const startOver = async () => {
    await last.page.getByRole('button', {name: 'I’ve lost everything else'}).click()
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

  const approval = await startOver()
  approved = true
  await approval.close()
  await last.page.getByText('Save your recovery key').waitFor()
  const newest = await shownKey(last.page)
  await confirmSaved(last.page, newest)
  gate.meddle = null
  const now = await keysOnServer(homeserver, id, last.token)
  assert.ok(now.identity !== after.identity && now.backup !== after.backup)
  await last.close()
  const other = await newDevice(world, me)
  await unlockWith(other.page, newest)
  await isUnlocked(other.page)
  await other.close()
  step('after the approval there are new keys, and the new recovery key opens them')
}
