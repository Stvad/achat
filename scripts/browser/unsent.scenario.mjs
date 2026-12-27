// Messages the server refuses: trying again, and giving up. And what was sent, but not by the time achat closed.
import assert from 'node:assert/strict'
import {chooseFiles, hold, inConversation, menuOf, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  page.on('dialog', dialog => dialog.accept()) // giving something up asks first
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const send = async text => {
    await box.fill(text)
    await page.getByRole('button', {name: 'Send', exact: true}).click()
  }
  const events = () => bob.getRoom(roomId).getLiveTimeline().getEvents()
  const got = text => events().filter(e => e.getContent().body === text).length
  const failed = page.locator('.message[data-status=failed]')

  gate.sendsToForbid = 1
  await send('refused at first')
  await failed.getByText('refused at first').waitFor()
  await send('sent after it')
  await until('the next message to get through', () => got('sent after it') === 1)
  // It moves below what was sent since. A browser drops a click on something that moves during it.
  await page.locator('.message').last().getByText('refused at first').waitFor()
  await page.reload()
  await failed.getByRole('button', {name: 'Not sent'}).click()
  await shot('menu')
  await page.getByRole('dialog').getByRole('button', {name: 'Try again'}).click()
  await until('the second try to arrive', () => got('refused at first') === 1)
  await failed.waitFor({state: 'detached'})
  step('a refused message says so, holds up no others, and can be tried again, also after achat was closed')

  gate.sendsToForbid = 1
  await send('better not')
  await failed.waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.reload()
  const row = page.getByRole('link', {name: /Secret plans/})
  await row.getByText(/^Not sent: .*better not$/).waitFor()
  await row.click()
  await failed.getByRole('button', {name: 'Not sent'}).click()
  await page.getByRole('dialog').getByRole('button', {name: 'Don’t send'}).click()
  await failed.waitFor({state: 'detached'})
  await page.reload()
  await inConversation(page, 'sent after it').waitFor()
  await send('the last one')
  await until('the last one', () => got('the last one') === 1)
  assert.equal(got('better not'), 0)
  assert.equal(await page.getByText('better not').count(), 0, 'it must stay gone')
  step('or dropped for good')

  gate.sendsToForbid = 2
  for (const text of ['no, not this', 'nor this']) await send(text)
  const line = page.locator('.unsent')
  await line.getByText('“no, not this” wasn’t sent. Nor was one more.').waitFor()
  await until('the first tap to count', () => page.evaluate(() => !document.querySelector('.unsent').closest('[data-settling]')))
  // The second half of the tap comes when the next one has just taken the place.
  await line.getByRole('button', {name: 'Don’t send'}).evaluate(button => new Promise(resolve => {
    const {x, y, width, height} = button.getBoundingClientRect()
    new MutationObserver((_, watching) => {
      if (!document.querySelector('.unsent p')?.textContent.startsWith('“nor this”')) return
      watching.disconnect()
      document.elementFromPoint(x + width / 2, y + height / 2).click()
      resolve()
    }).observe(document.body, {childList: true, subtree: true, characterData: true})
    button.click()
  }))
  await send('what comes after')
  await until('it to be sent', () => got('what comes after') === 1)
  await line.getByText('“nor this” wasn’t sent.').waitFor()
  await line.getByRole('button', {name: 'Don’t send'}).click()
  await line.waitFor({state: 'detached'})
  step('and a double tap drops only the one it was meant for')

  // From here on the server holds everything back until achat has been closed and opened again, so whatever
  // arrives was kept on the device.
  // Until then achat keeps it itself, and would bring it back.
  /** What was changed in a message stays written down until the server has answered, so that one doesn't count. */
  const engineHasIt = () => until('the engine to have it', () => page.evaluate(() => !Object.keys(localStorage).some(key => key.startsWith('achat.draft ') && !key.includes(' changes '))))
  const {event_id: question} = await bob.sendTextMessage(roomId, 'are you coming?')
  await send('my old words')
  await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: 'my old words'}).count())

  let letGo = hold(gate, 'sendsHeld')
  await send('on its way')
  await engineHasIt()
  await page.reload()
  await page.locator('.message', {hasText: 'on its way'}).waitFor()
  assert.equal(await box.inputValue(), '', 'it must not be in the box as well')
  letGo()
  await until('the message', () => got('on its way') > 0)
  await page.locator('.message[data-status=sent]', {hasText: 'on its way'}).waitFor()
  assert.equal(got('on its way'), 1)
  step('a message goes out after achat was closed and opened')

  letGo = hold(gate, 'sendsHeld')
  await (await menuOf(page, 'my old words')).getByRole('button', {name: 'Edit'}).click()
  await send('my new words')
  await engineHasIt()
  await page.reload()
  await box.waitFor()
  letGo()
  await until('the change', () => events().some(event => event.replacingEvent()?.getContent()['m.new_content'].body === 'my new words'))
  assert.equal(await box.inputValue(), '', 'it must not be in the box as well')
  step('so does a change to a message')

  letGo = hold(gate, 'sendsHeld')
  await (await menuOf(page, 'are you coming?')).getByRole('button', {name: 'React with ❤️'}).click()
  await page.locator('.message', {hasText: 'are you coming?'}).getByRole('button', {name: /^❤️ \d/}).waitFor()
  await page.reload()
  await box.waitFor()
  letGo()
  await until('the heart', () => bob.getRoom(roomId).relations.getChildEventsForEvent(question, 'm.annotation', 'm.reaction')?.getRelations().some(event => event.getSender() === alice.getUserId()))
  step('so does a reaction')

  letGo = hold(gate, 'uploadsHeld')
  await chooseFiles(page, {name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some notes')})
  const staging = page.getByRole('dialog', {name: 'Send files'})
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.waitFor({state: 'hidden'})
  await page.reload()
  await page.locator('.message', {hasText: 'notes.txt'}).waitFor()
  letGo()
  await until('the file', () => events().some(event => event.getContent().msgtype === 'm.file'))
  assert.equal(await staging.isVisible(), false, 'it must not be offered again')
  step('so does a file')
}
