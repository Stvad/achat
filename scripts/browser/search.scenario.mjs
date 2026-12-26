// Finding messages, in all conversations and in one, encrypted ones included.
import assert from 'node:assert/strict'
import {encryption, keysInBackup, openRoom, post, until} from './fixture.mjs'

export const run = async ({page, app, gate, browserName, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: other} = await bob.createRoom({name: 'Lake house', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(other)
  await until('Bob to see Alice', () => bob.getRoom(other)?.getJoinedMemberCount() === 2)
  await bob.sendTextMessage(other, 'The canoe needs a new paddle')
  for (let i = 1; i <= 30; i++) await bob.sendTextMessage(roomId, i === 3 ? 'who has a canoe?' : `line ${i}`)
  // The new device can read them only once Alice's first one has put both rooms' keys in the backup.
  await keysInBackup(alice, 2)

  await page.goto(app)
  await signIn()
  await unlock()
  const search = page.getByLabel('Search', {exact: true})
  const found = page.getByRole('region', {name: 'Messages'})
  await search.fill('canoe')
  await found.getByRole('link', {name: /Lake house.*paddle/s}).waitFor({timeout: 30_000})
  await found.getByRole('link', {name: /Secret plans.*who has a canoe/s}).waitFor({timeout: 60_000})
  assert.equal(await found.locator('mark').first().innerText(), 'canoe')
  await shot('everywhere')
  step('finds encrypted messages in every conversation, older than what was loaded too')

  await found.getByRole('link', {name: /paddle/}).click()
  await page.getByRole('listitem').getByText('The canoe needs a new paddle').waitFor()
  await page.goBack()
  assert.equal(await search.inputValue(), 'canoe', 'back must lead to the results')
  await search.fill('zeppelin')
  await found.getByText('No message with that.').waitFor()
  await search.fill('')
  step('a result opens its conversation, and back leads to the results')

  await openRoom(page, /Secret plans/)
  await page.getByRole('heading', {name: 'Secret plans'}).getByRole('link').click()
  await page.getByRole('link', {name: 'Search', exact: true}).click()
  await page.getByLabel('Search in this conversation').fill('canoe')
  await found.getByRole('link', {name: /who has a canoe/}).waitFor()
  assert.equal(await found.getByRole('link').count(), 1, 'only this conversation')
  await shot('one-room')
  step('finds messages in one conversation')

  // Counts files in the browser's file storage that have a message's words in them.
  const filesWith = word => page.evaluate(async wanted => {
    const root = await navigator.storage.getDirectory?.().catch(() => null)
    const texts = []
    const read = async folder => {
      for await (const entry of folder.values()) {
        if (entry.kind === 'directory') await read(entry)
        else texts.push(await entry.getFile().then(file => file.text(), () => ''))
      }
    }
    if (root) await read(root)
    return texts.filter(text => text.includes(wanted)).length
  }, word)
  if (!(await filesWith('paddle'))) {
    assert.equal(browserName, 'webkit', 'the index must be on disk, or signing out isn’t tested')
    return step('this browser keeps no index on disk in a test, so there is none to delete')
  }
  // The engine deletes its own files when it signs out. When the server ended the login instead, only the app does.
  assert.equal((await post(`${gate.url}/_matrix/client/v3/logout`, gate.token)).status, 200)
  await page.getByText('this device was signed out').waitFor()
  assert.ok(await filesWith('paddle'), 'nothing may be erased without asking')
  // As a search worker does that is slow to end. Only a new page gets rid of it.
  await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('.opfs-sahpool')
    window.stillOpen = await (await folder.getFileHandle('held', {create: true})).createWritable()
  })
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Erase them instead'}).click()
  await page.getByLabel('Server').waitFor({timeout: 30_000})
  assert.equal(await page.evaluate(() => 'stillOpen' in window), false, 'the index was not held open, so going on in a new page isn’t tested')
  assert.equal(await filesWith('paddle'), 0, 'no message may be left in the index')
  step('erasing this device erases the index, in a new page if something keeps it open')

  await page.goto(`${app}/#/`)
  await signIn()
  await unlock()
  await until('a new index', () => filesWith('paddle'), 30_000)
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Sign out'}).click()
  await page.getByLabel('Server').waitFor()
  assert.equal(await filesWith('paddle'), 0, 'no message may be left in the index')
  step('so does signing out')
}
