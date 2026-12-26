// What was sent, but not by the time achat closed. The server holds everything back until achat has been
// closed and opened again, so whatever arrives was kept on the device.
import assert from 'node:assert/strict'
import {hold, menuOf, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const events = () => bob.getRoom(roomId).getLiveTimeline().getEvents()
  const send = async text => {
    await box.fill(text)
    await page.getByRole('button', {name: 'Send', exact: true}).click()
  }
  const {event_id: question} = await bob.sendTextMessage(roomId, 'are you coming?')
  await send('my old words')
  await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: 'my old words'}).count())

  let letGo = hold(gate, 'sendsHeld')
  await send('on its way')
  await page.locator('.message:not([data-status=sent])', {hasText: 'on its way'}).waitFor()
  await page.reload()
  await page.locator('.message', {hasText: 'on its way'}).waitFor()
  assert.equal(await box.inputValue(), '', 'it must not be in the box as well')
  letGo()
  await until('the message', () => events().some(event => event.getContent().body === 'on its way'))
  await page.locator('.message[data-status=sent]', {hasText: 'on its way'}).waitFor()
  assert.equal(events().filter(event => event.getContent().body === 'on its way').length, 1)
  step('a message goes out after achat was closed and opened')

  letGo = hold(gate, 'sendsHeld')
  await (await menuOf(page, 'my old words')).getByRole('button', {name: 'Edit'}).click()
  await send('my new words')
  await page.waitForFunction(() => document.querySelector('.composer .mode') === null)
  await page.reload()
  await box.waitFor()
  letGo()
  await until('the change', async () => events().some(event => event.replacingEvent()?.getContent()['m.new_content'].body === 'my new words') || await box.inputValue() === 'my new words')
  step(`a change to a message ${await box.inputValue() ? 'is back in the box' : 'goes out'}`)
  await box.fill('')

  letGo = hold(gate, 'sendsHeld')
  await (await menuOf(page, 'are you coming?')).getByRole('button', {name: 'React with ❤️'}).click()
  await page.locator('.message', {hasText: 'are you coming?'}).getByRole('button', {name: /^❤️ \d/}).waitFor()
  await page.reload()
  await box.waitFor()
  letGo()
  await until('the heart', () => bob.getRoom(roomId).relations.getChildEventsForEvent(question, 'm.annotation', 'm.reaction')?.getRelations().some(event => event.getSender() === alice.getUserId()))
  step('a reaction goes out after achat was closed and opened')

  letGo = hold(gate, 'uploadsHeld')
  await page.getByLabel('Attach a file').setInputFiles({name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some notes')})
  const staging = page.getByRole('dialog', {name: 'Send files'})
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.waitFor({state: 'hidden'})
  await page.reload()
  await page.locator('.message', {hasText: 'notes.txt'}).waitFor()
  letGo()
  await until('the file', () => events().some(event => event.getContent().msgtype === 'm.file'))
  assert.equal(await staging.isVisible(), false, 'it must not be offered again')
  step('a file goes out after achat was closed and opened')

  gate.sendsToForbid = 1
  await send('refused')
  await page.locator('.message[data-status=failed]', {hasText: 'refused'}).waitFor()
  await page.reload()
  await page.locator('.message[data-status=failed]', {hasText: 'refused'}).getByRole('button', {name: 'Not sent'}).click()
  await page.getByRole('button', {name: 'Try again'}).click()
  await until('the second try', () => events().some(event => event.getContent().body === 'refused'))
  step('a message that was refused is still there to try again')
}
