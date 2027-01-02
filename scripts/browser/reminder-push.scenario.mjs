// A reminder all the way: set in the app, sent by the real Worker, shown by the service worker, and tapped.
// Each part has tests of its own. This is for what one part expects of the next.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {createServer} from 'node:http'
import {buffer} from 'node:stream/consumers'
import {promisify} from 'node:util'
import {createPhone, decrypt} from '../../worker/decrypt.testing.ts'
import {createVapidKey} from '../../worker/webpush.ts'
import {freePort} from '../homeserver.mjs'
import {startWorker} from '../local-worker.mjs'
import {inConversation, menuOf, openRoom, openSettings, until} from './fixture.mjs'

export const browsers = ['chromium']

export const channel = 'chromium'
const phone = await createPhone()

/** No push service can be reached from here, so the browser is given a subscription that this file can read for it. */
export const prepare = async context => {
  await context.grantPermissions(['notifications']).catch(() => {}) // WebKit has none, and is left out below
  await context.addInitScript(keys => {
    if (!('PushManager' in window)) return
    const subscription = {toJSON: () => ({endpoint: 'https://web.push.apple.com/alice', keys}), unsubscribe: async () => true}
    PushManager.prototype.getSubscription = async () => (localStorage.getItem('test.subscribed') ? subscription : null)
    PushManager.prototype.subscribe = async ({applicationServerKey}) => {
      if (!/^[\w-]{87}$/.test(applicationServerKey)) throw new TypeError(`Not a key: ${applicationServerKey}`)
      localStorage.setItem('test.subscribed', 'yes')
      return subscription
    }
  }, phone.keys)
}

export const run = async ({page, context, app, bob, friend, roomId, signIn, unlock, answerPush, step, shot}) => {

  const pushes = []
  const service = createServer(async (request, response) => {
    pushes.push(new Uint8Array(await buffer(request)))
    response.writeHead(201).end()
  }).listen(await freePort(), '127.0.0.1')
  // It takes as long as signing in, which needs nothing of it.
  const starting = startWorker(await freePort(), {VAPID_PRIVATE_KEY: JSON.stringify(await createVapidKey())})
  starting.catch(() => {}) // that's said below
  try {
    await page.goto(app)
    await signIn()
    await unlock()
    const worker = await starting
    const synced = []
    answerPush(async (path, body) => {
      try {
        const response = await fetch(`${worker.url}/push/${path}`, {method: 'POST', headers: {origin: worker.url, 'content-type': 'application/json'}, body: JSON.stringify(body)})
        const answer = response.ok ? await response.json() : null
        if (answer && path === 'reminders/sync') synced.push(body)
        return answer
      } catch {
        return null // achat can ask once more while the Worker stops, and an error here would end all scenarios
      }
    })
    await page.route('**/push/key', async route => route.fulfill({json: await (await fetch(`${worker.url}/push/key`)).json()}))
    const misunderstood = []
    page.on('console', message => /wasn’t told about the reminders.*TypeError/s.test(message.text()) && misunderstood.push(message.text()))

    const settings = await openSettings(page)
    await settings.getByRole('button', {name: 'Turn on'}).click()
    await settings.getByText('Notifications are on.').waitFor()
    await page.getByRole('link', {name: 'Back to rooms'}).click()

    await openRoom(page, /Secret plans/)
    const {event_id: eventId} = await bob.sendTextMessage(roomId, 'can you bring the tickets?')
    await inConversation(page, 'can you bring the tickets?').waitFor()
    await (await menuOf(page, 'can you bring the tickets?')).getByRole('button', {name: 'Remind me'}).click()
    await page.getByRole('region', {name: 'Remind me'}).getByRole('button', {name: /In an hour/}).click()
    await until('our server to have it', () => synced.some(({reminders}) => reminders.length === 1))
    const [serviceWorker] = context.serviceWorkers()
    await until('its words to be there for the notification', () => serviceWorker.evaluate(async () => (await (await self.keptForNotifications.open()).match('/reminded'))?.text()).then(kept => kept?.includes('can you bring')))
    assert.ok(!JSON.stringify(synced).includes('can you bring'), 'our server hears nothing of them')
    step('a reminder set in the app reaches our server, and its words stay here')

    const devtools = await context.newCDPSession(page)
    const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
      const active = versions.find(({status}) => status === 'activated')
      if (active) resolve(active.registrationId)
    }))
    await devtools.send('ServiceWorker.enable')
    const registrationId = await registered
    // Whoever asks for them while one is being shown can have the browser forget it (public/sw/onScreen.js). A tap can't be made from here, and only a real one may open a window.
    await serviceWorker.evaluate(() => {
      const {registration, clients} = self
      const show = registration.showNotification.bind(registration)
      registration.showNotification = async (title, options) => {
        await show(title, options)
        self.shown = {title, ...options}
      }
      clients.openWindow = async address => { self.opened = address }
    })

    await page.goto('about:blank') // achat is closed, and tells our server nothing more
    assert.deepEqual(misunderstood, [])
    const minute = async () => assert.equal(await (await fetch(`${worker.url}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('* * * * *')}`)).text(), 'ok')
    const elsewhere = `http://127.0.0.1:${service.address().port}/push`
    const sql = command => promisify(execFile)('node_modules/.bin/wrangler', ['d1', 'execute', 'DB', ...worker.database, '--command', command], {env: {...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false'}})
    // Behind the Worker's back, because it rightly refuses an address on this machine.
    await sql(`UPDATE reminder_devices SET endpoint = '${elsewhere}'; UPDATE reminders SET endpoint = '${elsewhere}'`)
    await minute()
    assert.equal(pushes.length, 0, 'it isn’t due yet')
    await sql('UPDATE reminders SET due_at = due_at - 3600000')
    await minute()
    assert.equal(pushes.length, 1)
    step('it’s sent when it’s due')

    await devtools.send('ServiceWorker.deliverPushMessage', {origin: app, registrationId, data: await decrypt(pushes[0], phone)})
    const {title, body} = await until('the notification', () => serviceWorker.evaluate(() => self.shown))
    assert.deepEqual([title, body], ['Reminder: Secret plans', `${friend}: can you bring the tickets?`])
    await serviceWorker.evaluate(() => self.dispatchEvent(Object.assign(new self.ExtendableEvent('notificationclick'), {notification: {...self.shown, close: () => {}}})))
    const address = await until('achat to be opened', () => serviceWorker.evaluate(() => self.opened))
    assert.equal(address, `/#/room/${encodeURIComponent(roomId)}/message/${encodeURIComponent(eventId)}`)
    await page.clock.install({time: Date.now() + 61 * 60_000})
    await page.goto(new URL(address, app).href)
    await inConversation(page, 'can you bring the tickets?').waitFor()
    await page.getByRole('main').getByRole('complementary', {name: 'Reminder'}).waitFor()
    await shot('tapped')
    step('the phone says who wrote what, and where, and a tap leads to the message')
  } finally {
    await starting.then(({stop}) => stop(), () => {})
    service.close()
  }
}
