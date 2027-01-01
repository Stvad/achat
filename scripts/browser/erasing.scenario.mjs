// That nothing is left on the device once somebody signs out or has it erased. If the server ended the login, everything stays until then: `signed-out`.
import assert from 'node:assert/strict'
import {inConversation, indexFilesWith, keptPaths, openRoom, post, signOut, until} from './fixture.mjs'

export const run = async ({homeserver, app, gate, page, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'written before achat existed').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.evaluate(async () => {
    const kept = await self.keptForNotifications.make()
    for (const path of ['/rooms', '/taps', '/texts']) await kept.put(path, new Response('{}'))
  })
  assert.ok((await keptPaths(page)).length >= 3, 'or it shows nothing that none is left')
  await page.evaluate(() => localStorage.setItem('achat.quick-reactions', '[]'))
  await page.evaluate(() => localStorage.setItem('achat.skin-tone', '3'))
  // It has to be there first, or nothing is tried.
  await until('the search index to be on disk', () => indexFilesWith(page, 'existed').catch(() => 0), 30_000)
  await signOut(page)
  assert.equal(await indexFilesWith(page, 'existed'), 0, 'no message may be left in the search index')
  const databases = () => page.evaluate(async () => (await indexedDB.databases()).map(d => d.name).filter(name => name !== 'kept-for-notifications')) // that one is emptied
  // The sign-in screen has a new engine ready, with an empty place for the next session.
  assert.deepEqual(await databases(), ['achat-session'])
  assert.equal(await page.evaluate(() => new Promise(resolve => {
    indexedDB.open('achat-session').onsuccess = ({target: {result: db}}) => {
      db.transaction('session').objectStore('session').count().onsuccess = event => { db.close(); resolve(event.target.result) }
    }
  })), 0)
  assert.deepEqual([await page.evaluate(() => caches.has('achat-room-names-v1')), await keptPaths(page)], [false, []])
  assert.equal(await page.evaluate(() => localStorage.getItem('achat.quick-reactions')), null)
  assert.equal(await page.evaluate(() => localStorage.getItem('achat.skin-tone')), null)
  step('signing out leaves no keys or messages behind')

  await signIn()
  await page.getByRole('link', {name: /Secret plans/}).click()
  await bob.sendTextMessage(roomId, 'read before the forced sign-out')
  await inConversation(page, 'read before the forced sign-out').waitFor()
  await until('a new search index, after the one that was deleted', () => indexFilesWith(page, 'read before').catch(() => 0), 30_000)
  const accountStores = async () => (await databases()).filter(name => name.startsWith('achat-account')).sort()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  const stores = await accountStores()
  assert.notDeepEqual(stores, [])
  assert.equal((await post(`${homeserver}/_matrix/client/v3/logout`, gate.token)).status, 200)
  await page.getByText('this device was signed out').waitFor()
  assert.deepEqual(await accountStores(), stores, 'nothing may be erased without asking')
  await page.reload()
  await page.getByText('Your messages and keys are still here').waitFor()
  await shot('forced-sign-out')
  // The question comes a moment after the click, once it's known whose keys are here.
  await Promise.all([
    page.waitForEvent('dialog').then(dialog => dialog.dismiss()),
    page.getByRole('button', {name: 'Erase them instead'}).click(),
  ])
  assert.notDeepEqual(await accountStores(), [], 'nothing may be erased without asking')
  // As an engine does that is slow to let go. Only a new page gets rid of it. A search index that's held open: `search`.
  await page.evaluate(() => new Promise(resolve => { indexedDB.open('achat-session').onsuccess = ({target}) => { window.stillOpen = target.result; resolve() } }))
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Erase them instead'}).click()
  await page.getByLabel('Server', {exact: true}).waitFor({timeout: 30_000}) // WebKit's storage can take its time
  assert.equal(await page.evaluate(() => 'stillOpen' in window), false, 'this isn’t a new page, so going on in one isn’t tested')
  assert.deepEqual(await databases(), ['achat-session'])
  step('erasing asks first, and goes on in a new page when something keeps a database open')
  await page.evaluate(() => new Promise(resolve => {
    localStorage.setItem('achat.erasing', 'true')
    indexedDB.open('achat-account-left').onsuccess = ({target}) => { target.result.close(); resolve() }
  }))
  await page.reload()
  await page.getByLabel('Server', {exact: true}).waitFor()
  assert.deepEqual(await databases(), ['achat-session'])
  assert.equal(await page.evaluate(() => localStorage.getItem('achat.erasing')), null)
  await signIn()
  step('and at the next start if achat was closed meanwhile, and then somebody can sign in')
}
