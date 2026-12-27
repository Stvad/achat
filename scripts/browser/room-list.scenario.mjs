// The room list: pictures, kinds of unread, filters, and the menu on a room.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {encryption, pressLong, plainText, until} from './fixture.mjs'

const menuOf = (page, name) => pressLong(page, page.getByRole('link', {name}))

export const run = async ({page, context, browserName, app, gate, alice, bob, signIn, unlock, step, shot}) => {
  const room = async (name, options = {}) => {
    const {room_id: id} = await bob.createRoom({name, invite: [alice.getUserId()], ...options})
    await alice.joinRoom(id)
    return id
  }
  const {content_uri: picture} = await bob.uploadContent(readFileSync('public/icon-192.png'), {type: 'image/png'})
  const lake = await room('Lake house', {initial_state: [encryption, {type: 'm.room.avatar', state_key: '', content: {url: picture}}]})
  const news = await room('Bulletin')
  const books = await room('Book club')
  const other = await room('Attic')
  await alice.http.authedRequest('PUT', `/pushrules/global/room/${encodeURIComponent(other)}`, undefined, {actions: []}) // as "Mentions" is set in other apps
  const {room_id: space} = await alice.createRoom({name: 'Village', creation_content: {type: 'm.space'}})
  await alice.sendStateEvent(space, 'm.space.child', {via: ['localhost']}, books)
  const {room_id: direct} = await bob.createRoom({is_direct: true, preset: 'trusted_private_chat', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(direct)
  await alice.setAccountData('m.direct', {[bob.getUserId()]: [direct]})

  await page.goto(app)
  await signIn()
  await unlock()
  const row = name => page.getByRole('link', {name})
  const image = row(/Lake house/).locator('img')
  await until('the room’s picture', () => image.evaluate(element => element.naturalWidth > 0).catch(() => false))
  assert.equal(await row(/Book club/).locator('.picture').textContent(), 'BC')
  assert.equal(await page.locator('.rooms .picture.person').count(), 1, 'only the direct chat has a round picture')
  step('rooms show their picture or initials, and people look different from groups')

  await plainText(bob, news, 'just so you know')
  await row(/Bulletin.*just so you know/s).getByLabel('1 unread').waitFor()
  await bob.sendMessage(lake, {msgtype: 'm.text', body: `${alice.getUserId()} are you coming?`, 'm.mentions': {user_ids: [alice.getUserId()]}})
  await row(/Lake house.*are you coming/s).getByLabel('1 mentions').waitFor()
  await shot('unread')
  step('a mention looks different from other unread messages, in encrypted rooms too')

  await bob.sendTextMessage(direct, 'please call me')
  await row(/please call me/).getByLabel('1 unread').waitFor()
  const {event_id: away} = await alice.sendMessage(direct, {msgtype: 'm.notice', body: 'I’m away', 'dev.achat.by_extension': {name: 'Away'}})
  await bob.sendTextMessage(direct, 'or write')
  await row(/or write/).getByLabel('2 unread').waitFor()
  await page.reload()
  await row(/or write/).getByLabel('2 unread').waitFor()
  await bob.redactEvent(direct, away)
  await bob.sendTextMessage(direct, 'fine, then')
  await row(/fine, then/).getByLabel('3 unread').waitFor()
  await alice.sendTextMessage(direct, 'I will')
  await until('it to be read', async () => await row(/I will/).count() === 1 && await row(/I will/).getByLabel(/unread/).count() === 0)
  step('what an extension answers by itself doesn’t count as reading, and what somebody writes does')

  await (await menuOf(page, /Bulletin/)).getByRole('button', {name: 'Turn notifications off'}).click()
  await row(/Bulletin/).getByLabel('Notifications off').waitFor()
  await plainText(bob, news, 'more news')
  await row(/Bulletin.*more news/s).getByLabel('New messages, without notifications').waitFor()
  step('a muted room says so, and shows a quiet dot')

  await (await menuOf(page, /Bulletin/)).getByRole('button', {name: 'Move to low priority'}).click()
  await row(/Bulletin/).waitFor({state: 'detached'})
  await page.getByRole('button', {name: /Low priority/}).click()
  await row(/Bulletin/).waitFor()
  await until('the server to know', async () => 'm.lowpriority' in (await alice.getRoomTags(news)).tags)
  const menu = await menuOf(page, /Book club/)
  await shot('menu')
  await plainText(bob, news, 'news while a menu is open')
  await row(/Bulletin.*news while a menu is open/s).waitFor()
  await plainText(bob, other, 'this moves to the top')
  await until('another room to move past it', async () => /Attic/.test(await page.locator('.rooms a').first().innerText()))
  // A menu closes once the server has answered, and the next sync can be faster than that.
  const answer = Promise.withResolvers()
  gate.meddle = ({method, path}) => (method === 'PUT' && /m\.favourite/.test(path) ? {before: () => answer.promise} : undefined)
  await menu.getByRole('button', {name: 'Add to favourites'}).click()
  await row(/Book club/).getByLabel('Favourite').waitFor()
  await until('the favourite on top', async () => /Book club/.test(await page.locator('.rooms a').first().innerText()))
  setTimeout(answer.resolve, 1000)
  await (await menuOf(page, /Book club/)).getByRole('button', {name: 'Mark as unread'}).click()
  gate.meddle = null
  await row(/Book club/).getByLabel('Marked unread').waitFor()
  await page.getByRole('dialog').waitFor({state: 'detached'})
  await shot('sorted')
  if (browserName === 'chromium') {
    // A real finger, which also makes the browser send a click when it lifts.
    const cdp = await context.newCDPSession(page)
    const {x, y} = await row(/Attic/).boundingBox()
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints})
    await touch('touchStart', [{x: x + 100, y: y + 20}])
    const sheet = page.getByRole('dialog', {name: 'Room options'})
    await sheet.waitFor()
    await touch('touchEnd', [])
    await page.waitForFunction(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))
    assert.ok(await sheet.isVisible(), 'lifting the finger must not close the menu')
    assert.ok(!page.url().includes('room'), 'a long press must not open the room')
    await page.keyboard.press('Escape')
    await sheet.waitFor({state: 'detached'})
  }
  step('favourites are on top, low priority is folded away, and a room can be marked unread')

  await page.getByRole('button', {name: 'Unread', exact: true}).click()
  await page.locator('.rooms .picture.person').waitFor({state: 'detached'})
  assert.equal(await row(/Book club/).count(), 1)
  await row(/Attic/).getByLabel('New messages, without notifications').waitFor()
  const names = (await page.locator('.rooms .room-name').allTextContents()).filter(name => ['Attic', 'Book club', 'Lake house'].includes(name))
  assert.deepEqual(names, ['Book club', 'Lake house', 'Attic'], 'what makes no noise comes after the others, though it’s the newest')
  await shot('unread-only')
  await page.getByRole('button', {name: 'People', exact: true}).click()
  await until('one person', async () => (await page.locator('.rooms a').count()) === 1)
  await page.getByRole('button', {name: 'People', exact: true}).click()
  await page.getByRole('button', {name: 'Village', exact: true}).click()
  await until('only the space’s room', async () => (await page.locator('.rooms a').count()) === 1 && (await row(/Book club/).count()) === 1)
  await page.getByRole('button', {name: 'Village', exact: true}).click()
  await page.getByRole('button', {name: 'People', exact: true}).click()
  await page.getByLabel('Search', {exact: true}).fill('bull') // which looks past the filter
  await until('one result', async () => (await page.locator('.rooms a').count()) === 1)
  await row(/Bulletin/).waitFor()
  await page.getByLabel('Search', {exact: true}).fill('')
  step('the list can be narrowed, with what makes no noise at the end of “Unread”, to a space too, and searched wherever a room is kept')
}
