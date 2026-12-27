// The server refuses a change to a message. The engine would show it for good, also in place of later ones.
import assert from 'node:assert/strict'
import {menuOf, openRoom, until} from './fixture.mjs'

/** With `isDeaf`, the page doesn't hear from its worker that an edit was refused. */
export const prepare = context => context.addInitScript(() => {
  const {get, set} = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage')
  Object.defineProperty(Worker.prototype, 'onmessage', {get, set(hear) {
    set.call(this, event => {
      if (window.isDeaf && event.data.editNews?.fate === 'refused') window.hasMissedIt = true
      else hear.call(this, event)
    })
  }})
})

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  page.on('dialog', dialog => dialog.accept()) // giving something up asks first
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const send = page.getByRole('button', {name: 'Send', exact: true})
  const own = text => page.locator('.message[data-status=sent] .text').getByText(text, {exact: true})
  const edit = async (from, to) => {
    await (await menuOf(page, from)).getByRole('button', {name: 'Edit'}).click()
    await box.fill(to)
    await send.click()
  }
  const line = page.locator('.unsent')
  const refused = line.getByText(/^Your change .* wasn’t sent: The server refused it\.$/)
  const press = name => line.getByRole('button', {name}).click()
  const bobHas = text => until(`Bob to have “${text}”`, () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.replacingEvent()?.getContent()['m.new_content']?.body === text))
  await box.fill('dinner at 7')
  await send.click()
  await own('dinner at 7').waitFor()

  gate.sendsToForbid = 1
  await edit('dinner at 7', 'dinner at 8')
  await box.fill('see you th')
  await refused.getByText('dinner at 8').waitFor()
  await own('dinner at 7').waitFor()
  assert.equal(await box.inputValue(), 'see you th', 'nobody’s sentence is interrupted')
  await shot('refused')
  step('the message says again what everybody else sees, and a line has what was typed')

  await page.reload()
  await own('dinner at 7').waitFor()
  await refused.getByText('dinner at 8').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Secret plans.*Not sent: dinner at 8/s}).waitFor()
  await openRoom(page, /Secret plans/)
  await press('Edit')
  await refused.waitFor({state: 'detached'})
  assert.equal(await box.inputValue(), 'dinner at 8')
  await box.fill('dinner at 8 sharp')
  await send.click()
  await own('dinner at 8 sharp').waitFor()
  await bobHas('dinner at 8 sharp')
  assert.equal(await box.inputValue(), 'see you th')
  step('it’s still there after a restart, and can be changed in the text box, which gets back what was in it')

  gate.sendsToForbid = 1
  await edit('dinner at 8 sharp', 'dinner at 8')
  await refused.waitFor()
  assert.equal(await line.getByRole('button', {name: 'Try again'}).count(), 0, 'it could go over something newer')
  await press('Don’t send')
  await refused.waitFor({state: 'detached'})
  await edit('dinner at 8 sharp', 'dinner at 8')
  await bobHas('dinner at 8')
  await own('dinner at 8').waitFor()
  step('or it can be given up')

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
  assert.ok(refusals > 1)
  step('one that a newer one has replaced is nobody’s concern')

  // After any refusal but a 403 the engine sends nothing more in this room, until it has let go of what was refused.
  refusals = 0
  status = 400
  await edit('dinner at 10', 'dinner at 11')
  await refused.waitFor()
  await press('Don’t send')
  await refused.waitFor({state: 'detached'})
  await box.fill('see you there')
  await send.click()
  await until('Bob to have the message after it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'see you there'))
  step('doesn’t hold up what’s written after it')

  // One is on its way and one waits when achat is closed. After the start the engine sends both, and the second is refused.
  let letGo
  const held = new Promise(resolve => { letGo = resolve })
  let puts = 0
  let hasRestarted = false
  gate.meddle = async ({method, path}) => {
    if (method !== 'PUT' || !/\/send\//.test(path)) return
    if (!hasRestarted) return void await held
    if (++puts === 2) return {status: 400, json: {errcode: 'M_BAD_JSON', error: 'Not allowed'}}
  }
  await edit('dinner at 10', 'dinner at 12')
  await own('dinner at 12').waitFor()
  await edit('dinner at 12', 'dinner at 13')
  await own('dinner at 13').waitFor()
  await until('both to be kept', () => page.evaluate(() => Object.entries(localStorage).some(([key, value]) => key.includes(' changes ') && JSON.parse(value).length === 2)))
  await page.goto(`${app}/push/key`) // so nothing goes out in between
  hasRestarted = true
  letGo()
  await page.goto(app)
  await openRoom(page, /Secret plans/)
  await refused.getByText('dinner at 13').waitFor()
  await own('dinner at 12').waitFor()
  await bobHas('dinner at 12')
  await box.fill('bring a jacket')
  await send.click()
  await until('Bob to have the message after it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'bring a jacket'))
  await press('Don’t send')
  await refused.waitFor({state: 'detached'})
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes(' changes ')).length), 0)
  step('all of that is so after a restart too')

  // As if achat ended the moment the server refuses, so nobody hears of it. The engine doesn't say so by itself, and sends nothing
  // more in the room. After half a minute with a connection achat asks it.
  let edits = 0
  gate.meddle = ({method, path, body}) => {
    if (method !== 'PUT' || !/\/send\//.test(path) || !body.includes('m.replace')) return
    edits++
    return {status: 400, json: {errcode: 'M_BAD_JSON', error: 'Not allowed'}}
  }
  await page.evaluate(() => { window.isDeaf = true })
  await edit('dinner at 12', 'dinner at 14')
  await page.waitForFunction(() => window.hasMissedIt)
  assert.equal(await refused.count(), 0)
  await page.clock.install()
  await page.reload()
  await own('dinner at 14').waitFor()
  await bob.sendTextMessage(roomId, 'I have one')
  await page.getByText('I have one').last().waitFor()
  await page.clock.fastForward(30_000)
  await refused.getByText('dinner at 14').waitFor()
  await own('dinner at 12').waitFor()
  assert.equal(edits, 1, 'it isn’t sent again for that')
  await box.fill('and a torch')
  await send.click()
  await until('Bob to have the message after it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'and a torch'))
  step('nor is it lost when achat ends just then')
}
