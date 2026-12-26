// What an extension can do besides links: add, wrap, change and switch off, and break without harm.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {menuOf, openRoom, until} from './fixture.mjs'

const EXAMPLE = readFileSync('extensions/example.js', 'utf8')
const EVENING = readFileSync('extensions/evening.js', 'utf8')
const BREAKS = `/** @name Breaks */
export default ({messageRenderersFacet}) => messageRenderersFacet.of({id: 'breaks', matches: () => true, Component: () => { throw new Error('no') }})`

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()]})
  await alice.joinRoom(roomId)
  const put = async (id, source) => {
    const {event_id: event} = await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source}})
    await bob.sendStateEvent(roomId, 'dev.achat.room.extension', {event}, id)
  }
  await bob.sendTextMessage(roomId, 'shall we?')
  await bob.sendTextMessage(roomId, 'here I am!')
  await put('example', EXAMPLE)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Workshop/)
  const message = page.locator('.message', {hasText: 'here I am!'})
  let menu = await menuOf(page, 'here I am!')
  await menu.getByRole('button', {name: 'Copy text'}).waitFor()
  assert.equal(await menu.getByRole('button', {name: 'Say thanks'}).count(), 0)
  await page.keyboard.press('Escape')

  const turnOn = async (name, then) => {
    await page.getByRole('link', {name: 'This conversation has an extension'}).click()
    const section = page.locator('.extensions section', {hasText: name})
    await section.getByRole('button', {name: 'Turn on'}).click()
    await section.getByRole('status').getByText(then).waitFor()
    await shot(name.toLowerCase())
    await page.getByRole('button', {name: 'Back to the conversation'}).click()
  }
  await turnOn('Example', /^On\.$/)
  await page.getByText('Questions so far: 1').waitFor()
  await message.locator('strong').waitFor()
  await bob.sendTextMessage(roomId, 'really?')
  await page.getByText('Questions so far: 2').waitFor()
  menu = await menuOf(page, 'here I am!')
  assert.equal(await menu.getByRole('button', {name: 'Copy text'}).count(), 0)
  await shot('menu')
  await menu.getByRole('button', {name: 'Say thanks'}).click()
  await page.locator('.message.mine', {hasText: 'Thanks, '}).waitFor()
  await shot('thanks')
  step('one adds an action and a line, wraps the messages, and takes an action away')

  await put('breaks', BREAKS)
  await turnOn('Breaks', 'couldn’t be drawn')
  await message.waitFor()
  await page.getByText('Questions so far: 2').waitFor()
  step('one that can’t draw is taken out, and the messages and the other extension stay')

  const colourOf = selector => page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor)
  const before = await colourOf('body')
  await put('evening', EVENING)
  await turnOn('Evening', /^On\.$/)
  await until('the new colours', async () => await colourOf('.room') === 'rgb(251, 238, 224)')
  assert.equal(await colourOf('body'), before, 'only in the room')
  await shot('theme')
  await page.emulateMedia({colorScheme: 'dark'})
  await until('the dark ones', async () => await colourOf('.room') === 'rgb(29, 21, 18)')
  await shot('theme-dark')
  step('one gives the room other colours, for light and dark, and leaves the rest as it was')
}
