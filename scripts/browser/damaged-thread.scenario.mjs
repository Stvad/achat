// A thread whose messages are stored for a list that isn't. An engine we had until December 2026 left that
// behind when a key arrived late, and opening the thread crashed it from then on. Here the test takes the
// list away itself. See engine/patches/matrix-rust-sdk.
import assert from 'node:assert/strict'
import {eventsIn, hold, inConversation, openRoom, plainText, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'that it opens again has a test with the real engine (damagedThread.test.ts)'

const takeListAway = threadId => (async () => {
  const done = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const inBytes = String([...new TextEncoder().encode(threadId)]) // as the keys have it
  let taken = 0
  for (const {name} of await indexedDB.databases()) {
    const db = await done(indexedDB.open(name))
    if (db.objectStoreNames.contains('linked_chunks')) {
      const lists = db.transaction('linked_chunks', 'readwrite').objectStore('linked_chunks')
      for (const key of await done(lists.getAllKeys())) {
        if (!String(key).includes(inBytes)) continue
        await done(lists.delete(key))
        taken++
      }
    }
    db.close()
  }
  return taken
})()

export const run = async ({page, app, gate, context, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: other} = await alice.createRoom({name: 'Other room', invite: [bob.getUserId()]})
  await bob.joinRoom(other)
  await page.goto(app)
  await signIn()
  await unlock()
  await page.reload() // so that achat opens without a connection
  await openRoom(page, /Secret plans/)
  const {event_id: root} = await bob.sendTextMessage(roomId, 'what is this about?')
  await sendInThread(bob, roomId, root, 'the first answer')
  await sendInThread(bob, roomId, root, 'the second answer')
  await inConversation(page, 'what is this about?').waitFor()
  const openThread = () => page.evaluate(ids => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/thread/')}` }, [roomId, root])
  await openThread()
  const thread = page.getByRole('region', {name: 'Thread'})
  const answer = text => thread.locator('.message', {hasText: text}).first()
  const box = page.getByLabel('Reply in the thread', {exact: true})
  await answer('the first answer').waitFor()
  await answer('the second answer').waitFor()
  await thread.getByText('Start of the thread').waitFor()

  const letGo = hold(gate, 'sendsHeld')
  await box.fill('on its way')
  await thread.getByRole('button', {name: 'Send', exact: true}).click()
  await answer('on its way').waitFor()
  await until('the engine to have it', () => page.evaluate(() => !Object.keys(localStorage).some(key => key.startsWith('achat.draft '))))
  await box.fill('half a thought')
  await until('the draft to be kept', () => page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('achat.draft '))))

  await page.goto(`${app}/push/key`) // the service worker would keep any other page for the time without a connection
  assert.ok(await page.evaluate(takeListAway, root), 'nothing was damaged, so this tests nothing')
  await sendInThread(bob, roomId, root, 'the third answer')

  await context.setOffline(true)
  await page.goto(app)
  await openThread()
  await thread.waitFor()
  await until('what was written', async () => await box.inputValue() === 'half a thought')
  await answer('on its way').waitFor()
  assert.equal(await page.getByText('Something went wrong').count(), 0)
  await shot('offline')
  await context.setOffline(false)
  for (const text of ['the first answer', 'the second answer', 'the third answer', 'on its way']) await answer(text).waitFor({timeout: 40_000})
  await thread.getByText('Start of the thread').waitFor()
  assert.equal(await thread.getByText('Can’t decrypt').count(), 0)
  assert.equal(await box.inputValue(), 'half a thought')
  step('opens again, after being offline too, with every answer and what wasn’t sent yet')

  letGo()
  const arrived = () => eventsIn(bob, roomId).filter(event => event.getContent().body === 'on its way').length
  await until('the message', arrived)
  await sendInThread(bob, roomId, root, 'the fourth answer')
  await answer('the fourth answer').waitFor()
  await plainText(bob, other, 'said elsewhere')
  await page.evaluate(() => { location.hash = '#/' })
  await page.getByRole('link', {name: /Other room.*said elsewhere/s}).waitFor()
  assert.equal(new Set(eventsIn(bob, roomId).filter(event => event.getContent().body === 'on its way').map(event => event.getId())).size, 1)
  step('and new messages arrive, there and elsewhere')
}
