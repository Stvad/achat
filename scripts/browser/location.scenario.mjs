// Sending where you are, and places that others send.
import assert from 'node:assert/strict'
import {chooseLocation, menuOf, openRoom, until} from './fixture.mjs'

const BRIDGE = {latitude: 37.8199, longitude: -122.4783, accuracy: 12}

export const prepare = async context => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation(BRIDGE)
}

const mapsLink = query => `a[href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}"]`

export const run = async ({browserName, context, page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  // Before there's anything to look at, so that what follows is all the page asked for.
  const outside = []
  page.on('request', request => /google/.test(request.url()) && outside.push(request.url()))
  const BEACON_INFO = 'org.matrix.msc3672.beacon_info'
  const {room_id: liveRoom} = await alice.createRoom({name: 'On the way', invite: [bob.getUserId()], power_level_content_override: {events: {[BEACON_INFO]: 0}}})
  await bob.joinRoom(liveRoom)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)

  const plus = page.getByRole('button', {name: 'Photos, files and more'})
  const menu = page.getByRole('dialog', {name: 'Send', exact: true})
  const closeMenu = async () => {
    await page.keyboard.press('Escape')
    await page.locator('.plus-menu').waitFor({state: 'detached'}) // later than it's out of sight, and until then the plus does nothing
  }
  await plus.click()
  await menu.getByRole('button', {name: 'Photos and videos'}).waitFor()
  await shot('plus')
  await page.setViewportSize({width: 1280, height: 800})
  await closeMenu()
  await plus.click()
  const [above, below] = await Promise.all([menu.boundingBox(), plus.boundingBox()])
  assert.ok(above.y + above.height <= below.y && Math.abs(above.x - below.x) < 3, 'on a computer the menu opens at the plus')
  await shot('plus-wide')
  await page.emulateMedia({colorScheme: 'dark'})
  await shot('plus-wide-dark')
  await page.emulateMedia({colorScheme: null})
  await closeMenu()
  await page.setViewportSize({width: 390, height: 844})
  await plus.press('Enter')
  await menu.getByRole('button', {name: 'Your location'}).press('Enter')
  const sheet = page.getByRole('dialog', {name: 'Send your location'})
  await sheet.waitFor()
  await page.keyboard.press('Escape')
  await sheet.waitFor({state: 'detached'})
  await until('the plus to have the focus back', () => plus.evaluate(element => element === document.activeElement))
  await chooseLocation(page)
  await sheet.getByText('Found you within 12 m').waitFor()
  await shot('found')
  await sheet.getByRole('button', {name: 'Send location'}).click()
  await sheet.waitFor({state: 'detached'})
  await page.locator('.message.mine').locator(mapsLink('37.81990,-122.47830')).waitFor()
  const received = await until('Bob to get the location', () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().msgtype === 'm.location'))
  assert.equal(received.getWireType(), 'm.room.encrypted')
  assert.equal(received.getContent().geo_uri, 'geo:37.81990,-122.47830;u=12')
  step('where you are goes out encrypted, the way other apps read it')

  gate.sendsToForbid = 1
  await chooseLocation(page)
  await sheet.getByRole('button', {name: 'Send location'}).click()
  const failed = page.locator('.message[data-status=failed]')
  await failed.getByRole('button', {name: 'Not sent'}).click()
  await page.getByRole('dialog').getByRole('button', {name: 'Try again'}).click()
  await until('the second one to arrive', () => bob.getRoom(roomId).getLiveTimeline().getEvents().filter(e => e.getContent().msgtype === 'm.location').length === 2)
  await failed.waitFor({state: 'detached'})
  step('one that is refused says so, and can be tried again')

  // What Element Web sends (makeLocationContent in matrix-js-sdk).
  const uri = 'geo:51.5007,-0.1246;u=35'
  await bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.location', body: `Location was shared at ${uri}`, geo_uri: uri, 'org.matrix.msc3488.location': {uri}, 'org.matrix.msc3488.asset': {type: 'm.pin'}, 'org.matrix.msc3488.ts': Date.now(),
  })
  const theirs = page.locator('.message', {has: page.locator(mapsLink('51.50070,-0.12460'))})
  await theirs.getByText('within 35 m').waitFor()
  await shot('received')
  if (browserName === 'chromium') { // the only one that lets a test touch the screen for real
    const {x, y, width, height} = await theirs.locator('a.place').boundingBox()
    const devtools = await context.newCDPSession(page)
    await devtools.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: x + width / 2, y: y + height / 2}]})
    await page.getByRole('dialog').getByRole('button', {name: 'Copy coordinates'}).waitFor()
    await devtools.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
    assert.equal(context.pages().length, 1, 'holding the card must not open the map')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state: 'detached'})
  }
  await (await menuOf(page, '51.50070')).getByRole('button', {name: 'Reply', exact: true}).click()
  await page.getByLabel('Message', {exact: true}).fill('on my way')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await page.locator('.message', {hasText: 'on my way'}).locator('.quote', {hasText: /Location$/}).waitFor()
  step('a location from Element opens in Google Maps, and can be answered')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /On the way/)
  const started = Date.now()
  const info = {live: true, timeout: 3_600_000, 'org.matrix.msc3488.ts': started, 'org.matrix.msc3488.asset': {type: 'm.self'}}
  const {event_id: beacon} = await bob.sendStateEvent(liveRoom, BEACON_INFO, info, bob.getUserId())
  const move = (place, ts) => bob.sendEvent(liveRoom, 'org.matrix.msc3672.beacon', {
    'm.relates_to': {rel_type: 'm.reference', event_id: beacon}, 'org.matrix.msc3488.location': {uri: `geo:${place};u=5`}, 'org.matrix.msc3488.ts': ts,
  })
  const live = page.locator('.message', {hasText: 'Live location'})
  await live.waitFor()
  await move('48.8584,2.2945', started + 1000)
  await live.locator(mapsLink('48.85840,2.29450')).waitFor()
  await move('48.8606,2.3376', started + 2000)
  await live.locator(mapsLink('48.86060,2.33760')).waitFor()
  await live.getByText(/^Until /).waitFor()
  await shot('live')
  await bob.sendStateEvent(liveRoom, BEACON_INFO, {...info, live: false}, bob.getUserId())
  await page.getByText(/^Sharing has ended/).waitFor()
  step('a live location moves along, and ends')
  assert.deepEqual(outside, [], 'nobody may learn of a place because it was looked at')
}
