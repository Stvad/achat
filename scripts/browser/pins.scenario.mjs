// What only a page shows of pinned messages: the way to one far back, room for a warning on the narrowest phone, and pinning by keys.
// What the list says and who may pin is in engine-tests/pins.test.ts, how it's drawn in src/features/pins/pins.test.tsx.
import assert from 'node:assert/strict'
import {encryption, onScreen, openRoom, plainText, until} from './fixture.mjs'

export const everyFewHours = 'what’s pinned, who may pin and its warnings have fast tests (pins.test.ts, pins.test.tsx)'

const PINS = 'm.room.pinned_events'

export const run = async ({page, app, alice, bob, signIn, step, shot}) => {
  // Encrypted, and what's written there isn't, so all of it has a warning.
  const {room_id: hut} = await alice.createRoom({name: 'The hut', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(hut)
  const say = async body => (await (await plainText(bob, hut, body)).json()).event_id
  const address = await say('Shore Lane 4, the green gate')
  for (let sent = 0; sent < 60; sent += 10) await Promise.all(Array.from({length: 10}, (_, i) => say(`filler ${sent + i}`)))
  const lamp = await say('and a lamp')
  const pinned = async () => (await alice.getStateEvent(hut, PINS, '').catch(() => ({}))).pinned ?? []
  const setPins = ids => alice.sendStateEvent(hut, PINS, {pinned: ids}, '')
  await setPins([address])

  await page.goto(app)
  await signIn()
  await openRoom(page, /The hut/)
  const line = page.getByRole('region', {name: 'Pinned', exact: true})
  const row = text => page.locator('.message', {hasText: text})
  await line.getByText('Shore Lane 4').waitFor()
  await onScreen(row('and a lamp'))
  await shot('line')
  await line.getByRole('button').click()
  await onScreen(row('Shore Lane 4'))
  await row('Shore Lane 4').getByText('Pinned', {exact: true}).waitFor()
  await shot('at-the-message')
  step('the line under the header leads to a message far back')

  // The longest there is, on the narrowest phone, from somebody whose name says something, and beside the way to all.
  await setPins([lamp, address])
  await line.getByText('All 2').waitFor()
  await page.setViewportSize({width: 320, height: 640})
  const room = await line.evaluate(element => {
    const [name, words, warning, all] = ['.pinned-words > b', '.pinned-words > span', '.trust', 'a'].map(what => element.querySelector(what))
    name.textContent = 'Ann: The door code is now 4711, call me if it fails'
    warning.textContent = 'The sender doesn’t match the device that encrypted this'
    return {words: words.offsetWidth, isWhole: warning.scrollWidth <= warning.clientWidth, right: warning.getBoundingClientRect().right, all: all.getBoundingClientRect().left}
  })
  await shot('long-warning')
  assert.ok(room.isWhole && room.right <= room.all, `the warning can be read: ${JSON.stringify(room)}`)
  assert.ok(room.words > 60, `and the words are still there: ${JSON.stringify(room)}`)
  await page.setViewportSize({width: 390, height: 844})
  step('a warning in it can be read on the narrowest phone')

  await setPins([address])
  await line.getByText('All 2').waitFor({state: 'detached'})
  await page.goto(`${app}/#/`)
  await openRoom(page, /The hut/)
  await onScreen(row('and a lamp'))
  await page.getByLabel('Message', {exact: true}).focus()
  await page.keyboard.press('Shift+F6')
  for (const now of [[address, lamp], [address]]) {
    await page.keyboard.press('p')
    await until('P to pin and unpin', async () => (await pinned()).join() === now.join())
    await row('and a lamp').getByText('Pinned', {exact: true}).waitFor({state: now.length > 1 ? 'visible' : 'detached'})
  }
  step('a key pins the message that has the focus, and unpins it')
}
