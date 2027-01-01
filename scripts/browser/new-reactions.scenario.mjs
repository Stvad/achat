// Reactions to your messages that you haven't seen: what the room list says of them, and the way to them in the conversation.
import assert from 'node:assert/strict'
import {onScreen, openRoom, plainText, receiptsIn, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'an extra that nobody depends on for hours'

const LATER = 40

export const run = async ({page, app, homeserver, alice, bob, roomId: secret, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Anna')
  const {room_id: lake} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(lake)
  const say = async (client, text) => (await (await plainText(client, lake, text)).json()).event_id
  const matrix = async (client, method, path, body) => {
    const response = await fetch(`${homeserver}/_matrix/client/v3/${path}`, {method, headers: {Authorization: `Bearer ${client.getAccessToken()}`}, body: JSON.stringify(body)})
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  /** As other apps do: nothing in it says whose message it's for. */
  const react = async (room, about, key) => (await matrix(bob, 'PUT', `rooms/${encodeURIComponent(room)}/send/m.reaction/${crypto.randomUUID()}`, {'m.relates_to': {rel_type: 'm.annotation', event_id: about, key}})).event_id
  const mine = await say(alice, 'See you at 8')
  const root = await say(bob, 'Who brings the boat?')
  const {event_id: reply} = await sendInThread(alice, lake, root, 'Carol does')
  for (let n = 0; n < LATER; n++) await say(bob, `line ${n}.`)
  const sealed = (await alice.sendTextMessage(secret, 'nobody knows')).event_id
  await matrix(alice, 'POST', `rooms/${encodeURIComponent(lake)}/receipt/m.read/${encodeURIComponent(await say(bob, 'That’s all'))}`, {})

  await page.goto(app)
  await signIn()
  await unlock()
  const row = name => page.getByRole('link', {name})
  const heart = name => row(name).getByLabel('New reaction')
  const toReaction = page.getByRole('button', {name: /with a new reaction$/})
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()
  await row(/Lake house.*That’s all/s).waitFor()
  assert.equal(await page.getByLabel('New reaction').count(), 0)

  await react(lake, mine, '❤️')
  await row(/Lake house.*Anna reacted ❤️ to “See you at 8”/s).waitFor()
  await heart(/Lake house/).waitFor()
  assert.equal(await row(/Lake house/).locator('.badge').count(), 0, 'it’s no message')
  await react(secret, sealed, '🎉')
  await row(/Secret plans.*reacted 🎉 to “nobody knows”/s).waitFor()
  await shot('list')
  await say(bob, 'Bring a jacket')
  await row(/Lake house.*Bring a jacket/s).getByLabel('1 unread').waitFor()
  await heart(/Lake house/).waitFor()
  await shot('list-with-a-newer-message')
  step('the room list says who reacted with what to which message, from any app, until something newer is said')

  await openRoom(page, /Lake house/)
  await onScreen(page.locator('.message', {hasText: 'Bring a jacket'}))
  await toReaction.waitFor()
  await shot('button')
  const message = page.locator('.message', {hasText: 'See you at 8'})
  // Only the page itself can't miss it: what has the ring is over as soon as it's on the screen, and the rest is the ring fading.
  await page.evaluate(() => {
    window.ringed = new Set()
    const look = () => document.querySelectorAll('.message [data-new]').forEach(chip => window.ringed.add(chip.textContent))
    look()
    new MutationObserver(look).observe(document.body, {subtree: true, childList: true, attributeFilter: ['data-new']})
  })
  await toReaction.click()
  await onScreen(message)
  await until('a ring around the emoji', () => page.evaluate(() => window.ringed.has('❤️ 1')))
  await shot('there')
  await message.getByRole('button', {name: '❤️ 1'}).waitFor()
  await toReaction.waitFor({state: 'detached'})
  await until('the way back', () => page.getByRole('button', {name: /^Back to where you were/}).isVisible())
  step('a button leads to the message, and back')

  await back()
  await until('no heart', async () => await heart(/Lake house/).count() === 0)
  await react(lake, reply, '👍')
  await row(/Lake house.*reacted 👍 to “Carol does”/s).waitFor()
  await openRoom(page, /Lake house/)
  await toReaction.click()
  await onScreen(page.locator('.message.mine', {hasText: 'Carol does'}))
  assert.ok((await page.url()).includes(encodeURIComponent(root)) || (await page.url()).includes(root), 'in the thread')
  await until('it to count as seen', async () => await toReaction.count() === 0)
  step('also to one in a thread')

  await page.goto(`${app}/#/`)
  await row(/Lake house/).waitFor()
  await page.goto('about:blank')
  await react(lake, mine, '👏')
  await page.goto(app)
  await row(/Lake house.*reacted 👏 to “See you at 8”/s).waitFor()
  const read = await say(bob, 'Good night')
  await heart(/Lake house.*Good night/s).waitFor()
  await matrix(alice, 'POST', `rooms/${encodeURIComponent(lake)}/receipt/m.read/${encodeURIComponent(read)}`, {})
  await until('no heart', async () => await heart(/Lake house/).count() === 0)
  assert.ok((await receiptsIn(alice, lake))[read])
  step('one that came while achat was closed is there too, and gone once the room was read on another device')

  await openRoom(page, /Secret plans/)
  const last = page.locator('.message', {hasText: 'nobody knows'})
  await onScreen(last)
  await until('it to be seen', async () => await last.locator('[data-new]').count() === 0 && await toReaction.count() === 0)
  const party = await react(secret, sealed, '🥳')
  await last.getByRole('button', {name: '🥳 1'}).waitFor()
  await until('achat to know that it was seen', () => page.evaluate(id => Object.entries(localStorage).some(([key, value]) => key.startsWith('achat.reactions ') && JSON.parse(value).done.includes(id)), party))
  await until('that too', async () => await last.locator('[data-new]').count() === 0 && await toReaction.count() === 0)
  await back()
  await row(/Secret plans.*nobody knows/s).waitFor()
  await until('no heart', async () => await heart(/Secret plans/).count() === 0)
  step('one on the screen is seen at once')
}
