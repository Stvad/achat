// Messages the server refuses: trying again, and giving up.
import assert from 'node:assert/strict'
import {openRoom, until} from './fixture.mjs'

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const send = async text => {
    await box.fill(text)
    await page.getByRole('button', {name: 'Send'}).click()
  }
  const got = text => bob.getRoom(roomId).getLiveTimeline().getEvents().filter(e => e.getContent().body === text).length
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
  await page.getByRole('button', {name: 'Try again'}).click()
  await until('the second try to arrive', () => got('refused at first') === 1)
  await failed.waitFor({state: 'detached'})
  step('a refused message says so, holds up no others, and can be tried again, also after achat was closed')

  gate.sendsToForbid = 1
  await send('better not')
  await failed.getByRole('button', {name: 'Not sent'}).click()
  await page.getByRole('button', {name: 'Don’t send'}).click()
  await failed.waitFor({state: 'detached'})
  await page.reload()
  await page.getByRole('listitem').getByText('sent after it').waitFor()
  await send('the last one')
  await until('the last one', () => got('the last one') === 1)
  assert.equal(got('better not'), 0)
  assert.equal(await page.getByText('better not').count(), 0, 'it must stay gone')
  step('or dropped for good')
}
