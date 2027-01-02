// "Add an extension" on a chat's page, from those that one has: what's on in one chat, just for oneself in another.
import assert from 'node:assert/strict'
import {press} from './fixture.mjs'
import * as texts from '../../src/features/extensions/texts.ts'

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
  const there = page.getByRole('region', {name: texts.extensions, exact: true})
  const says = page.getByText('The tea is ready', {exact: true})
  const sentIn = id => bob.getRoom(id).getLiveTimeline().getEvents().filter(each => each.getSender() === alice.getUserId() && each.getType() !== 'm.room.member').length

  await page.setViewportSize({width: 390, height: 844})
  await page.goto(app)
  await signIn()
  await unlock()
  await extensionsOf(balcony)
  await there.getByRole('heading', {name: 'Tea timer'}).waitFor()
  await press(there.getByRole('button', {name: texts.turnOn, exact: true}))
  await there.getByRole('status').getByText(texts.states.on, {exact: true}).waitFor()

  await extensionsOf(garden)
  await there.getByText(texts.chatHasNone).waitFor()
  await press(there.getByRole('button', {name: texts.addAnExtension}))
  const sheet = page.getByRole('dialog', {name: texts.addTo('Garden club')})
  const tea = sheet.getByRole('listitem').filter({hasText: 'Tea timer'})
  await tea.getByText(texts.onWhere(texts.inChats('Balcony'))).waitFor()
  await tea.getByText('Says when the tea is ready.').waitFor()
  await sheet.getByText(texts.onlySomeMayShare).waitFor()
  assert.equal(await sheet.getByRole('button', {name: texts.oneForEveryoneHere('Tea timer')}).count(), 0, 'her role doesn’t allow it')
  await shot('yours')
  await press(sheet.getByRole('button', {name: texts.oneJustForMe('Tea timer')}))
  await sheet.waitFor({state: 'detached'})
  await there.getByRole('heading', {name: texts.justForYouHere}).waitFor()
  await shot('added')
  for (const id of [garden, balcony]) {
    await page.goto(`${app}/#/room/${encodeURIComponent(id)}`)
    await says.waitFor()
  }
  assert.deepEqual([garden, balcony].map(sentIn), [0, 0], 'nothing was sent')
  step('what’s on in one chat is on in another with two presses, and nobody there hears of it')

  await extensionsOf(garden)
  await there.getByRole('link', {name: texts.openInYours('Tea timer')}).click()
  const line = page.getByRole('region', {name: texts.yourExtensions}).getByRole('button', {name: /^“Tea timer”/, expanded: true})
  await line.getByText(texts.onAndShared(texts.inChats('Garden club'), 'Balcony')).waitFor()
  step('the chat’s page says that it’s on there just for her, and leads to where she has it')

  await extensionsOf(garden)
  await press(there.getByRole('button', {name: texts.turnOneOffHere('Tea timer')}))
  await there.getByRole('heading', {name: texts.justForYouHere}).waitFor({state: 'detached'})
  await page.goto(`${app}/#/room/${encodeURIComponent(balcony)}`)
  await says.waitFor()
  await page.goto(`${app}/#/room/${encodeURIComponent(garden)}`)
  await says.waitFor({state: 'detached'})
  step('and it can be turned off only there')
}
