// Editing a message again before the edit before that is sent. The engine shows only the first one until then.
import assert from 'node:assert/strict'
import {hold, inConversation, menuOf, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const send = page.getByRole('button', {name: 'Send'})
  const edit = async (from, to) => {
    await (await menuOf(page, from)).getByRole('button', {name: 'Edit'}).click()
    await box.fill(to)
    await send.click()
  }
  const own = page.locator('.message[data-status=sent] .text')
  await box.fill('dinner at 7')
  await send.click()
  await own.getByText('dinner at 7', {exact: true}).waitFor()

  const goOn = hold(gate, 'sendsHeld')
  await edit('dinner at 7', 'dinner at 8')
  await own.getByText('dinner at 8', {exact: true}).waitFor()
  await edit('dinner at 8', 'dinner at **9**')
  await own.getByText('dinner at 9', {exact: true}).waitFor()
  assert.equal(await own.locator('strong').innerText(), '9')
  await shot('waiting')
  await edit('dinner at 9', 'dinner at 10')
  await own.getByText('dinner at 10', {exact: true}).waitFor()
  goOn()
  await until('Bob to have the last one', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.replacingEvent()?.getContent()['m.new_content']?.body === 'dinner at 10'))
  await own.getByText('dinner at 10', {exact: true}).waitFor()
  await page.reload()
  await inConversation(page, 'dinner at 10').waitFor()
  step('shows what was typed last, before and after it’s sent')
}
