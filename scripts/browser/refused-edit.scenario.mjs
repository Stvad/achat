// The server refuses a change to a message. The engine would show it for good, also in place of later ones.
import assert from 'node:assert/strict'
import {menuOf, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const send = page.getByRole('button', {name: 'Send'})
  const own = text => page.locator('.message[data-status=sent] .text').getByText(text, {exact: true})
  const edit = async (from, to) => {
    await (await menuOf(page, from)).getByRole('button', {name: 'Edit'}).click()
    await box.fill(to)
    await send.click()
  }
  const refused = page.getByText('The server refused this change')
  const bobHas = text => until(`Bob to have “${text}”`, () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.replacingEvent()?.getContent()['m.new_content']?.body === text))
  await box.fill('dinner at 7')
  await send.click()
  await own('dinner at 7').waitFor()

  gate.sendsToForbid = 1
  await edit('dinner at 7', 'dinner at 8')
  await refused.waitFor()
  await own('dinner at 7').waitFor()
  assert.equal(await box.inputValue(), 'dinner at 8')
  await shot('refused')
  step('the message says again what everybody else sees, and the words are back in the text box')

  await page.reload()
  await own('dinner at 7').waitFor()
  await refused.waitFor()
  assert.equal(await box.inputValue(), 'dinner at 8')
  await send.click()
  await own('dinner at 8').waitFor()
  await bobHas('dinner at 8')
  await refused.waitFor({state: 'detached'})
  step('both stay after a reload, and it can be sent again')

  // The first of the two is refused, once both are there.
  const {promise, resolve: goOn} = Promise.withResolvers()
  let refusals = 0
  let status = 403
  gate.meddle = async ({method, path}) => {
    if (method !== 'PUT' || !/\/send\//.test(path)) return
    await promise
    if (!refusals++) return {status, json: {errcode: 'M_BAD_JSON', error: 'Not allowed'}}
  }
  await edit('dinner at 8', 'dinner at 9')
  await own('dinner at 9').waitFor()
  await edit('dinner at 9', 'dinner at 10')
  await own('dinner at 10').waitFor()
  await page.locator('.message', {hasText: 'dinner at 10'}).getByText('edited · Sending…').waitFor()
  goOn()
  await bobHas('dinner at 10')
  await page.reload()
  await own('dinner at 10').waitFor()
  assert.equal(await refused.count(), 0, 'what was typed after it got through')
  assert.equal(await box.inputValue(), '')
  assert.ok(refusals > 1)
  step('one that a newer one has replaced is nobody’s concern')

  // After any refusal but a 403 the engine sends nothing more in this room, until it has let go of what was refused.
  refusals = 0
  status = 400
  await edit('dinner at 10', 'dinner at 11')
  await refused.waitFor()
  await page.getByRole('button', {name: 'Cancel'}).click()
  await box.fill('see you there')
  await send.click()
  await until('Bob to have the message after it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'see you there'))
  step('doesn’t hold up what’s written after it')
}
