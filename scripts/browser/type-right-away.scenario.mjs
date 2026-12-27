// On a computer: what's typed right after opening a chat is written into its text box, and nowhere that it isn't meant for.
import assert from 'node:assert/strict'
import {encryption, fillSignIn, inConversation, until} from './fixture.mjs'

export const run = async ({context, app, gate, me, alice, bob, step, shot}) => {
  const {room_id: id} = await alice.createRoom({name: 'Canoe', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(id)
  await until('Alice to be there for Bob', () => bob.getRoom(id)?.getJoinedMemberCount() === 2)
  const page = await (await context.browser().newContext({viewport: {width: 1280, height: 800}})).newPage()
  await page.goto(app)
  await fillSignIn(page, gate.url, me)
  const link = name => page.locator('.rooms').getByRole('link', {name})
  await link(/Canoe/).waitFor()
  const {keyboard} = page
  const box = page.locator('.conversation .composer > textarea')
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform))
  const mod = isMac ? 'Meta' : 'Control'
  const says = (words, where = box) => until(`“${words}” in the box`, async () => await where.inputValue() === words)
    .catch(async error => { throw new Error(`${error.message}, but “${await where.inputValue()}”`) })
  const focusIsAt = selector => page.evaluate(selector => document.activeElement.matches(selector), selector)

  await link(/Canoe/).click()
  await box.waitFor()
  assert.equal(await focusIsAt('textarea'), false, 'a click in the list leaves the focus alone')
  await keyboard.type('Hello Bob')
  await says('Hello Bob')
  await shot('typed', page)
  await keyboard.press('Enter')
  await until('Bob to have it', () => bob.getRoom(id).getLiveTimeline().getEvents().some(event => event.getContent().body === 'Hello Bob'))
  step('after a click on a chat, what’s typed is written there, from the first letter on')

  await inConversation(page, 'Hello Bob').click()
  await keyboard.type('and more')
  await says('and more')
  await keyboard.press(`${mod}+a`)
  await keyboard.press(`${mod}+x`)
  await says('')
  await inConversation(page, 'Hello Bob').click()
  await keyboard.press(`${mod}+v`)
  await says('and more')
  step('so it is after a click on a message, and pasting works too')

  await box.fill('')
  await page.getByLabel('Search', {exact: true}).click()
  await keyboard.type('can')
  assert.deepEqual([await page.getByLabel('Search', {exact: true}).inputValue(), await box.inputValue()], ['can', ''])
  await page.getByLabel('Search', {exact: true}).fill('')
  await inConversation(page, 'Hello Bob').click()
  await link(/Secret plans/).focus()
  await keyboard.press('Tab')
  await keyboard.type('x')
  assert.equal(await box.inputValue(), '', 'somebody goes through the list with keys')

  await page.getByRole('main').getByRole('heading', {name: 'Canoe'}).getByRole('link').click()
  const about = page.getByRole('region', {name: 'About'})
  await about.getByRole('heading', {name: 'About'}).click()
  await keyboard.type('y')
  assert.equal(await box.inputValue(), '', 'a page beside the chat is in use')
  await inConversation(page, 'Hello Bob').click()
  await keyboard.type('z')
  await says('z')

  await box.fill('')
  await page.getByRole('button', {name: 'Photos, files and more'}).click()
  await page.locator('dialog[open]').waitFor()
  await keyboard.type('w')
  assert.equal(await box.inputValue(), '', 'a menu is open')
  step('not while somebody searches, goes through the list with keys, uses a page beside it, or has a menu open')
}
