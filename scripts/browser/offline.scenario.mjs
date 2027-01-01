// What works without a connection, and that achat says there is none.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {assertStill, chooseFiles, eventsIn, inConversation, inTens, openRoom, plainText, rowsInSight, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'what achat keeps for a start without a connection has random tests (sw-shell.fuzz.test.mjs)'

const parts = readFileSync('dist/index.html', 'utf8').match(/\/assets\/[^"\s]+/g)

export const run = async ({page, app, context, answers, problems, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: unseen} = await alice.createRoom({name: 'Never opened', invite: [bob.getUserId()]})
  await bob.joinRoom(unseen)
  await plainText(bob, unseen, 'nobody has looked here')
  const {event_id: root} = await bob.sendTextMessage(roomId, 'a thread nobody has opened')
  await sendInThread(bob, roomId, root, 'its only answer')
  const send = async (room, body, file) => {
    const {content_uri: url} = await bob.uploadContent(new Blob([readFileSync(file)]), {type: 'image/png'})
    await bob.sendEvent(room, 'm.room.message', {msgtype: 'm.image', body, url, info: {mimetype: 'image/png', w: 512, h: 512}})
  }
  await send(roomId, 'seen.png', 'public/icon-512.png')
  await send(unseen, 'unseen.png', 'public/icon-maskable-512.png')

  const sign = page.getByText('No connection.')
  const isKept = path => page.evaluate(async path => !!(await (await caches.open('achat-shell-v1')).match(path)), path)
  const start = async () => {
    await page.goto('about:blank')
    await page.goto(`${app}/#/`)
    await page.getByRole('link', {name: /Secret plans/}).waitFor()
  }
  const goTo = (...ids) => page.evaluate(to => { location.hash = to }, `#/room/${ids.map(encodeURIComponent).join('/thread/')}`)
  const photo = page.locator('.conversation .photo img')
  const isDrawn = () => until('the photo', async () => await photo.count() && photo.first().evaluate(({naturalWidth}) => naturalWidth > 0))

  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  await isDrawn()
  await until('every part to be kept', async () => (await Promise.all([...parts, '/'].map(isKept))).every(Boolean), 30_000)
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  const find = async () => {
    await page.getByRole('searchbox').fill('existed')
    await page.getByRole('link', {name: /before achat existed/}).first().waitFor({timeout: 40_000})
  }
  await find() // the search has to have got to it
  assert.equal(await sign.count(), 0)
  await context.setOffline(true)
  await start()
  step('opens without a connection, although it was never opened again after signing in')

  await sign.waitFor()
  await shot('list')
  await openRoom(page, /Secret plans/)
  await isDrawn()
  await inConversation(page, 'written before achat existed').waitFor()
  await goTo(roomId, root)
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  await thread.getByText('its only answer').waitFor()
  await shot('thread')
  await goTo(unseen)
  await inConversation(page, 'nobody has looked here').waitFor()
  await page.getByText('This picture couldn’t be loaded.').waitFor({timeout: 30_000})
  await shot('unseen')
  await page.evaluate(() => { location.hash = '#/' })
  await find()
  await shot('search')
  step('photos, threads and rooms that were never opened, and searching, all from the device')

  await goTo(roomId)
  const sheet = page.getByRole('dialog', {name: 'Send files'})
  await chooseFiles(page, 'public/icon-192.png')
  await sheet.getByRole('button', {name: 'Send'}).click()
  await sheet.waitFor({state: 'hidden'})
  await page.getByLabel('Message', {exact: true}).fill('written underground')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await inConversation(page, 'written underground').waitFor()
  await context.setOffline(false)
  await sign.waitFor({state: 'detached'})
  const got = what => until(`Bob to get ${what}`, () => eventsIn(bob, roomId).some(event => event.getContent().body === what), 40_000)
  await got('icon-192.png')
  await got('written underground')
  await goTo(unseen)
  await isDrawn()
  await goTo(roomId)
  step('what’s written meanwhile goes out afterwards, and a file, a photo comes that was missing, and the sign goes')

  await inTens(19, i => plainText(bob, roomId, `line ${i + 1}.`))
  await plainText(bob, roomId, 'line 20.')
  await inConversation(page, 'line 20.').waitFor() // or the view would still follow what comes
  await inConversation(page, 'line 10.').evaluate(element => element.scrollIntoView({block: 'center'}))
  const timeline = page.locator('.conversation .timeline')
  const before = await rowsInSight(timeline)
  // The second time the engine doesn't wait to hear that the connection is back, and fails again and again.
  await context.setOffline(true)
  await sign.waitFor()
  assertStill(before, await rowsInSight(timeline), 'when the notice came')
  await bob.sendTextMessage(roomId, 'said meanwhile')
  const inWorkers = act => Promise.all(page.workers().map(worker => worker.evaluate(act)))
  await inWorkers(() => addEventListener('online', () => { self.testIsBack = true }))
  await context.setOffline(false)
  // Chromium says it only to the page.
  await until('the engine to hear that the connection is back', async () => (await inWorkers(() => self.testIsBack)).some(Boolean))
  await inConversation(page, 'said meanwhile').waitFor()
  await page.locator('.sync-notice').waitFor({state: 'detached'})
  assertStill(before, await rowsInSight(timeline), 'when the notice went')
  step('says the same when the connection goes again soon after, without moving what’s being read')

  // A deploy, and the connection goes before the new version is there.
  const own = await page.evaluate(() => document.querySelector('script[type=module][src]').getAttribute('src'))
  answers.set('/', readFileSync('dist/index.html', 'utf8').replace(own, '/assets/index-newer.js'))
  await page.goto('about:blank')
  await page.goto(`${app}/#/`)
  await until('the new page', () => page.evaluate(() => !!document.querySelector('script[src="/assets/index-newer.js"]')))
  await context.setOffline(true)
  await start()
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'written underground').waitFor()
  await context.setOffline(false)
  step('and opens the version before when a deploy’s new one isn’t all there')

  // The new page is here already, and its script asked for.
  answers.delete('/')
  await page.goto('about:blank')
  await page.goto(`${app}/#/`)
  await until('what helps when nothing starts to be kept', () => isKept('/start.js'))
  const scripts = []
  page.on('request', request => { if (/\/assets\/index-.*\.js$/.test(request.url())) scripts.push(new URL(request.url()).pathname) })
  answers.set('/', readFileSync('dist/index.html', 'utf8').replace(own, '/assets/index-newer.js'))
  answers.set('/assets/index-newer.js', async response => {
    await context.setOffline(true)
    response.destroy()
  })
  await page.goto('about:blank')
  await page.goto(`${app}/#/`, {waitUntil: 'commit'})
  await page.getByRole('link', {name: /Secret plans/}).waitFor({timeout: 40_000})
  assert.deepEqual([scripts[0], scripts.at(-1)], ['/assets/index-newer.js', own])
  step('also by itself when the connection goes after the new page has come, and before its script has')

  await page.evaluate(async own => (await caches.open('achat-shell-v1')).delete(own), own)
  await page.goto('about:blank')
  await page.goto(`${app}/#/`, {waitUntil: 'commit'})
  await page.getByText('achat didn’t start.').waitFor()
  await shot('did-not-start')
  answers.clear()
  await context.setOffline(false)
  await page.getByRole('button', {name: 'Try again'}).click()
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  step('and says so, with a button, when the browser has lost a part of the one that’s kept')

  // WebKit calls it an error of the page that a script isn't there. At the first start without a connection, nothing that helps is kept yet.
  problems.splice(0, Infinity, ...problems.filter(problem => ![own, '/assets/index-newer.js', '/start.js'].some(path => problem.includes(path))))
}
