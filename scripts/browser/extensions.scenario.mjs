// An extension that a room carries: one person adds it, the other is asked, and it acts only there.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {encryption, hold, openRoom, PASSWORD, signOut, until} from './fixture.mjs'

const CODE = readFileSync('extensions/github-issues.js', 'utf8')
const NEXT = CODE.replace('Stvad/achat/issues/\'', 'octocat/Hello-World/issues/\'')

/** Bob in a browser of his own. */
const openBobs = async ({context, app, gate, bob}) => {
  const page = await (await context.browser().newContext({viewport: {width: 390, height: 844}})).newPage()
  await page.goto(app)
  await page.getByLabel('Server').fill(gate.url)
  await page.getByRole('button', {name: 'Continue'}).click()
  await page.getByLabel('Username').fill(bob.getUserId().slice(1).split(':')[0])
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', {name: 'Sign in'}).click()
  await openRoom(page, /Workshop/)
  return page
}

const panelOf = page => page.getByRole('region', {name: 'Extensions'})
const openPanel = async page => {
  await page.getByRole('main').getByRole('heading').getByRole('link').click()
  await page.getByRole('link', {name: 'Extensions', exact: true}).click()
  return panelOf(page)
}

export const run = async ({context, app, gate, alice, bob, signIn, unlock, step, shot, page}) => {
  const {room_id: workshop} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()], initial_state: [encryption]})
  const {room_id: other} = await bob.createRoom({name: 'Elsewhere', invite: [alice.getUserId()]})
  await Promise.all([alice.joinRoom(workshop), alice.joinRoom(other)])
  await bob.sendTextMessage(other, 'the bus is #12')
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Workshop/)
  const bobs = await openBobs({context, app, gate, bob})
  await bob.sendTextMessage(workshop, 'fixed in #12, see example.org/a#7')
  const message = page.locator('.message', {hasText: 'fixed in'})
  const links = () => message.locator('.bubble').getByRole('link').evaluateAll(all => all.map(({textContent, href}) => `${textContent} ${href}`))
  await message.waitFor()
  const ask = text => page.getByRole('link', {name: text})
  const turnOn = async () => {
    await panelOf(page).getByRole('button', {name: 'Turn on'}).click()
    await panelOf(page).getByRole('status').getByText('On.', {exact: true}).waitFor()
  }

  const adding = await openPanel(bobs)
  const put = async (button, code) => {
    await adding.getByRole('button', {name: button}).click()
    await adding.getByLabel('Its code').fill(code)
    await adding.getByRole('button', {name: 'Add', exact: true}).click()
  }
  await put('Add an extension', 'export default 1')
  await adding.getByRole('alert').getByText('has no name').waitFor()
  await adding.getByLabel('Its code').fill(CODE)
  await adding.getByRole('button', {name: 'Add', exact: true}).click()
  await adding.getByRole('heading', {name: 'GitHub issue links'}).waitFor()
  step('someone who may change the room adds it')

  await ask('This conversation has an extension').waitFor()
  assert.deepEqual(await links(), [])
  await shot('asked')
  await ask('This conversation has an extension').click()
  const panel = panelOf(page)
  await panel.getByRole('heading', {name: 'GitHub issue links'}).waitFor()
  assert.equal(await panel.locator('pre').innerText(), CODE)
  await panel.getByText(/Added by bob/).waitFor()
  await panel.getByText('Sent from a device its owner hasn’t verified').waitFor()
  assert.equal(await panel.getByRole('button', {name: 'Remove for everyone'}).count(), 0, 'she isn’t a moderator')
  await shot('deciding')
  await turnOn()
  await shot('on')
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await until('the link', async () => (await links()).length === 1)
  assert.deepEqual(await links(), ['#12 https://github.com/Stvad/achat/issues/12'])
  assert.equal(await ask('This conversation has an extension').count(), 0)
  await shot('links')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Elsewhere/)
  await page.locator('.message', {hasText: 'the bus is #12'}).waitFor()
  assert.equal(await page.locator('.bubble').getByRole('link').count(), 0)
  step('the other one is asked, sees the code, turns it on, and has links there and nowhere else')

  await page.goto(`${app}/?safe`)
  await openRoom(page, /Workshop/)
  await message.waitFor()
  await openPanel(page)
  await panelOf(page).getByText('achat was started without extensions', {exact: false}).last().waitFor()
  assert.deepEqual(await links(), [])
  await shot('safe')
  await page.goto(app)
  await openRoom(page, /Workshop/)
  await until('the link after starting again', async () => (await links()).length === 1)
  step('?safe starts without it, and the next start has it again')

  await put('New version', NEXT)
  await ask('An extension of this conversation has changed').waitFor()
  await until('the old version to stop', async () => (await links()).length === 0)
  await ask('An extension of this conversation has changed').click()
  await panelOf(page).getByText('This is a new version').waitFor()
  await turnOn()
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await until('the new version', async () => (await links())[0] === '#12 https://github.com/octocat/Hello-World/issues/12')
  step('a changed version asks again, and the old one stops meanwhile')

  // While the phone sleeps, more is said than one sync brings. The removal is in what's left out.
  const type = 'dev.achat.room.extension'
  const [{state_key: id, content}] = await bob.roomState(workshop).then(state => state.filter(event => event.type === type))
  const wake = hold(gate, 'syncsHeld')
  await bob.sendTextMessage(workshop, 'goodnight')
  await bob.sendStateEvent(workshop, type, {}, id)
  for (let i = 0; i < 40; i++) await bob.sendTextMessage(workshop, `dream #${i + 100}`)
  await bob.sendTextMessage(workshop, 'awake again, #139')
  wake()
  const last = page.locator('.message', {hasText: 'awake again'})
  await last.waitFor()
  await until('the extension to stop', async () => await last.getByRole('link').count() === 0)
  await bob.sendStateEvent(workshop, type, content, id)
  await last.getByRole('link', {name: '#139'}).waitFor()
  step('one removed while the phone slept stops, and the same one is known when it’s back')

  await openPanel(page)
  await panelOf(page).getByRole('button', {name: 'Make it yours'}).scrollIntoViewIfNeeded()
  await shot('may-be-yours')
  await panelOf(page).getByRole('button', {name: 'Make it yours'}).click()
  const own = page.getByRole('region', {name: 'Your extensions'})
  await own.getByText('is turned off for you then').scrollIntoViewIfNeeded()
  await shot('becoming-yours')
  await own.getByRole('button', {name: 'Turn on'}).click()
  await until('only hers to be on, or she’d have it twice there', async () => await own.getByText('who turns it on').count() === 0)
  await own.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await page.goto(`${app}/#/room/${encodeURIComponent(other)}`)
  await page.locator('.message', {hasText: 'the bus is #12'}).getByRole('link', {name: '#12'}).waitFor()
  await page.goto(`${app}/#/room/${encodeURIComponent(workshop)}`)
  await last.getByRole('link', {name: '#139'}).waitFor()
  step('she can make it her own, and then has it everywhere, and once')

  await page.evaluate(() => { window.before = true })
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  const kept = () => page.evaluate(async () => [...await caches.keys(), ...Object.keys(localStorage)].filter(name => /extension/.test(name)).length)
  assert.ok(await kept() >= 2)
  await signOut(page)
  assert.equal(await kept(), 0)
  assert.equal(await page.evaluate(() => window.before), undefined, 'its code must not see the next person sign in')
  step('signing out leaves no code and no decision, and starts a new page')
  await bobs.context().close()
}
