// The server signs this device out in the middle of something. The messages and keys stay, the microphone goes off, and what's only in the page can be saved.
// That nothing is left when somebody has it erased instead is in `erasing`.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chooseFiles, encryption, inConversation, openRoom, post, until} from './fixture.mjs'
export {prepare} from './voice-recording.scenario.mjs'

export const run = async ({page, app, gate, homeserver, alice, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const canRecord = await page.evaluate(() => !!globalThis.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus'))
  const bar = page.getByRole('group', {name: 'Voice message'})
  const record = async () => {
    await page.getByRole('button', {name: 'Record a voice message'}).click()
    await until('2 s of recording', async () => (await bar.getByRole('timer').innerText().catch(() => '')) >= '0:02')
  }
  const isMicrophoneOff = () => page.evaluate(() => window.testStream.getTracks().every(({readyState}) => readyState === 'ended'))
  const accountStores = () => page.evaluate(async () => (await indexedDB.databases()).map(({name}) => name).filter(name => name.startsWith('achat-account')).sort())
  const end = async () => {
    const stores = await accountStores()
    assert.notDeepEqual(stores, [])
    assert.equal((await post(`${homeserver}/_matrix/client/v3/logout`, gate.token)).status, 200)
    await page.getByText('this device was signed out').waitFor()
    assert.deepEqual(await accountStores(), stores, 'nothing may be erased without asking')
  }
  const rescue = page.locator('.unsent-here')

  await bob.sendTextMessage(roomId, 'read before the forced sign-out')
  await inConversation(page, 'read before the forced sign-out').waitFor()
  if (canRecord) {
    await record()
    assert.equal(await isMicrophoneOff(), false)
  }
  await end()
  if (canRecord) {
    await until('the microphone to be off', isMicrophoneOff)
    assert.equal(await rescue.count(), 0, 'it’s on the device')
  }
  await page.reload()
  await page.getByText('Your messages and keys are still here').waitFor()
  await shot('still-here')
  await page.getByRole('button', {name: 'Sign in again'}).click()
  await signIn()
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
  await inConversation(page, 'read before the forced sign-out').waitFor()
  await inConversation(page, 'written before achat existed').waitFor() // with the key from the backup, which nobody has entered again
  step('signing in again keeps the messages and keys')
  if (canRecord) {
    await bar.getByRole('button', {name: 'Play'}).waitFor()
    await bar.getByRole('button', {name: 'Delete recording'}).click()
    await bar.waitFor({state: 'detached'})
    step('a recording that still ran ended with the login, and is there')
  }

  const {room_id: lake} = await bob.createRoom({name: 'Lake house', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(lake)
  await page.evaluate(() => {
    const {put} = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (...given) {
      if (this.name === 'pieces') throw new DOMException('no room', 'QuotaExceededError')
      return put.apply(this, given)
    }
  })
  if (canRecord) {
    await record()
    await bar.getByRole('button', {name: 'Stop and listen'}).waitFor()
    await page.getByText('This recording isn’t kept on this device').waitFor()
  }
  await page.goto(`${app}/#/room/${encodeURIComponent(lake)}`)
  await page.getByRole('main').getByRole('heading', {name: 'Lake house'}).first().waitFor()
  await chooseFiles(page, 'public/icon-192.png', 'Photos and videos')
  await page.getByRole('dialog', {name: 'Send files'}).getByText(/is not kept on this device/).waitFor()
  await end()
  await rescue.getByText('icon-192.png').waitFor()
  await until('all of it', async () => await rescue.getByRole('listitem').count() === (canRecord ? 2 : 1))
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({colorScheme})
    for (const [width, height] of [[390, 844], [1280, 800]]) {
      await page.setViewportSize({width, height})
      await shot(`only-here-${width}-${colorScheme}`)
    }
  }
  await page.evaluate(() => { navigator.canShare = () => false }) // on a Mac, WebKit would offer to share it
  const saved = async name => {
    const [download] = await Promise.all([page.waitForEvent('download'), rescue.getByRole('button', {name: `Save ${name}`}).click()])
    return {name: download.suggestedFilename(), bytes: readFileSync(await download.path())}
  }
  const photo = await saved('icon-192.png')
  assert.equal(photo.name, 'icon-192.png')
  assert.ok(photo.bytes.equals(readFileSync('public/icon-192.png')))
  if (canRecord) {
    const {name, bytes} = await saved('Voice message')
    assert.equal(name, 'Voice message.ogg')
    assert.equal(bytes.subarray(0, 4).toString(), 'OggS')
  }
  step('what’s only in the page can be saved, and says so')

  await page.getByRole('button', {name: 'Sign in again'}).click()
  await signIn()
  await page.getByLabel('Message', {exact: true}).waitFor()
  assert.equal(await rescue.count(), 0)
  step('and it’s gone once somebody is signed in again')
}
