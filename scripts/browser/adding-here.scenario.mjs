// "Add an extension" on a chat's page, from those that one has: what's on in one chat, just for oneself in another.
import assert from 'node:assert/strict'
import {press} from './fixture.mjs'

export const everyFewHours = 'a fault shows at once, and what a yes does where has fast tests (addIn.test.ts, addHere.test.tsx)'

const TEA = `/**
 * @name Tea timer
 * @description Says when the tea is ready.
 */
export default ({roomStatusFacet, React: {createElement: h}}) => roomStatusFacet.of({id: 'tea-timer/status', Component: () => h('p', null, 'The tea is ready')})`

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const [garden, balcony] = await Promise.all(['Garden club', 'Balcony'].map(async name => (await bob.createRoom({name, invite: [alice.getUserId()]})).room_id))
  await Promise.all([garden, balcony].map(id => alice.joinRoom(id)))
  const {event_id: event} = await bob.sendEvent(balcony, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source: TEA}})
  await bob.sendStateEvent(balcony, 'dev.achat.room.extension', {event}, 'tea')
  const extensionsOf = id => page.goto(`${app}/#/room/${encodeURIComponent(id)}/extensions`)
  const there = page.getByRole('region', {name: 'Extensions', exact: true})
  const says = page.getByText('The tea is ready', {exact: true})
  const sentIn = id => bob.getRoom(id).getLiveTimeline().getEvents().filter(each => each.getSender() === alice.getUserId() && each.getType() !== 'm.room.member').length

  await page.setViewportSize({width: 390, height: 844})
  await page.goto(app)
  await signIn()
  await unlock()
  await extensionsOf(balcony)
  await there.getByRole('heading', {name: 'Tea timer'}).waitFor()
  await press(there.getByRole('button', {name: 'Turn on', exact: true}))
  await there.getByRole('status').getByText('On.', {exact: true}).waitFor()

  await extensionsOf(garden)
  await there.getByText('This chat has none yet.').waitFor()
  await press(there.getByRole('button', {name: 'Add an extension'}))
  const sheet = page.getByRole('dialog', {name: 'Add an extension to “Garden club”'})
  const tea = sheet.getByRole('button', {name: /^Tea timer/})
  await tea.getByText('On in Balcony.').waitFor()
  await tea.getByText('Says when the tea is ready.').waitFor()
  await shot('yours')
  await press(tea)
  await sheet.getByRole('heading', {name: 'Who should have “Tea timer” in “Garden club”?'}).waitFor()
  assert.ok(await sheet.getByRole('button', {name: /^Everyone here/}).isDisabled(), 'her role doesn’t allow it')
  await shot('who')
  await press(sheet.getByRole('button', {name: /^Just me/}))
  await sheet.waitFor({state: 'detached'})
  await there.getByText('Just for you.', {exact: true}).waitFor()
  await shot('added')
  for (const id of [garden, balcony]) {
    await page.goto(`${app}/#/room/${encodeURIComponent(id)}`)
    await says.waitFor()
  }
  assert.deepEqual([garden, balcony].map(sentIn), [0, 0], 'nothing was sent')
  step('what’s on in one chat is on in another with two presses, and nobody there hears of it')

  await extensionsOf(garden)
  await there.getByRole('heading', {name: '“Tea timer”'}).waitFor()
  await there.getByRole('link', {name: 'Open “Tea timer” in “Your extensions”'}).click()
  await page.getByRole('region', {name: 'Your extensions'}).getByRole('button', {name: /^“Tea timer”/}).getByText('On in Garden club, and shared with Balcony.').waitFor()
  step('the chat’s page says that it’s on there just for her, and leads to where she has it')
}
