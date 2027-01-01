// The identity of somebody verified changes at the very moment that something is sent. achat can't know yet, so only the engine can stop it.
import assert from 'node:assert/strict'
import {encryption, openRoom, PASSWORD, post, until, verify} from './fixture.mjs'

export const everyFewHours = 'that nothing goes out before somebody decides has a fast test with the real engine (engine-tests/changedIdentity.test.ts), and so has what becomes of the words (unsent.test.tsx, Replaced.test.tsx)'

export const run = async ({page, app, gate, alice, bob, friend, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await verify(alice, bob)
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/about`)
  await page.getByRole('region', {name: 'About'}).getByRole('button', {name: new RegExp(bob.getUserId())}).getByRole('img', {name: 'Verified', exact: true}).waitFor({timeout: 40_000}).catch(async error => {
    // Once, achat took his device for one that he hasn't confirmed, and it isn't known who was wrong (#201).
    const {device_keys: {[bob.getUserId()]: devices}} = await (await post(`${bob.baseUrl}/_matrix/client/v3/keys/query`, bob.getAccessToken(), {device_keys: {[bob.getUserId()]: []}})).json()
    throw new Error(`${error.message}\nOn the server, his devices are signed by ${JSON.stringify(Object.values(devices).map(({signatures}) => Object.keys(signatures[bob.getUserId()])))}`)
  })
  const newRoom = async (name, over = {}) => {
    const {room_id: id} = await bob.createRoom({name, invite: [alice.getUserId()], initial_state: [encryption], ...over})
    await alice.joinRoom(id)
    return id
  }
  const lake = await newRoom('Lake house')
  const goTo = async id => {
    await page.goto(`${app}/#/room/${encodeURIComponent(id)}`)
    await page.getByRole('main').getByRole('heading', {name: id === roomId ? 'Secret plans' : 'Lake house'}).waitFor()
  }
  await page.goto(`${app}/#/`)
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const got = (body, id = roomId) => bob.getRoom(id).getLiveTimeline().getEvents().filter(event => event.getContent().body === body).length
  const send = async text => {
    await box.fill(text)
    await page.getByRole('button', {name: 'Send', exact: true}).click()
  }
  await send('to the Bob I know')
  await until('Bob to read it', () => got('to the Bob I know') === 1)
  await goTo(lake)
  await box.waitFor()
  await goTo(roomId)

  const answer = Promise.withResolvers()
  const [asked, sent] = [[], []]
  gate.meddle = ({method, path, body}) => {
    if (method === 'PUT' && /\/send\/m\.room\.encrypted\//.test(path)) sent.push(path)
    // Not one about herself, which can still come after she has unlocked.
    if (!/\/keys\/query/.test(path) || !body.includes(bob.getUserId())) return
    asked.push(path)
    return {before: () => answer.promise}
  }
  await bob.getCrypto().bootstrapCrossSigning({
    setupNewCrossSigning: true,
    authUploadDeviceSigningKeys: send => send({type: 'm.login.password', identifier: {type: 'm.id.user', user: friend}, password: PASSWORD}),
  })
  await until('the engine to ask what changed', () => asked.length)
  await send('to whom?')
  const mine = page.locator('.message', {hasText: 'to whom?'})
  await mine.waitFor()
  assert.equal(await page.getByText('Is this still').count(), 0, 'achat can’t know it yet')
  await goTo(lake)
  await send('see you at the pier')
  await page.locator('.message', {hasText: 'see you at the pier'}).waitFor()
  await goTo(roomId)
  answer.resolve()
  await page.getByText(/^Is this still/).waitFor()
  await mine.getByText('Not sent yet. Trying again…').waitFor()
  await shot('held-back')
  assert.deepEqual([sent, got('to whom?')], [[], 0])
  await page.reload()
  await page.getByText(/^Is this still/).waitFor()
  await mine.getByText('Not sent yet. Trying again…').waitFor()
  assert.deepEqual([sent, got('to whom?')], [[], 0])
  step('nothing goes out to an identity that changed while it was being sent, also after starting again')

  const pier = await newRoom('Lake house', {creation_content: {predecessor: {room_id: lake, event_id: '$the-last-one'}}})
  await bob.sendStateEvent(lake, 'm.room.tombstone', {body: 'This room has been replaced', replacement_room: pier}, '')
  await goTo(lake)
  const told = page.locator('.unsent')
  await told.getByText('“see you at the pier” wasn’t sent: Someone here has a new identity since you verified them.').waitFor()
  await shot('held-back-in-closed-room')
  await told.getByRole('button', {name: 'Keep as a draft'}).click()
  await told.waitFor({state: 'detached'})
  await page.locator('.replaced').getByRole('button', {name: 'Open'}).click()
  await page.getByText(/^Is this still/).waitFor()
  assert.deepEqual([sent, await box.count()], [[], 0], 'the new room asks first, too')
  step('what’s held back in a room that’s closed meanwhile can go along to the new one')

  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Write anyway'}).click()
  await box.waitFor()
  assert.equal(await box.inputValue(), 'see you at the pier')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await until('Bob to read it in the new room', () => got('see you at the pier', pier) === 1, 60_000)
  assert.equal(got('see you at the pier', lake), 0, 'and not in the old one')
  await goTo(roomId)
  await until('Bob to read it', () => got('to whom?') === 1, 60_000)
  await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: 'to whom?'}).count())
  await send('good')
  await until('the next one', () => got('good') === 1)
  assert.equal(got('to whom?'), 1)
  step('once somebody decides to write anyway, it goes out by itself')
}
