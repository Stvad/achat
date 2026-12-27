// achat closes after the server has a message, but before it hears so. The message is there once at the next start.
import assert from 'node:assert/strict'
import {openRoom, until} from './fixture.mjs'

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const got = () => bob.getRoom(roomId).getLiveTimeline().getEvents().filter(event => event.getContent().body === 'on my way').length
  const mine = page.locator('.message', {hasText: 'on my way'})
  const answer = Promise.withResolvers()
  let asked = 0
  gate.meddle = ({method, path}) => {
    if (method !== 'PUT' || !/\/send\//.test(path)) return
    asked++
    return {before: () => answer.promise}
  }
  await page.getByLabel('Message', {exact: true}).fill('on my way')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await until('Bob to have it', () => got() === 1)
  await page.locator('.message[data-status=sent]', {hasText: 'on my way'}).waitFor() // it came back with a sync
  await page.reload()
  await mine.first().waitFor()
  await until('the engine to send it again, because nobody told it', () => asked === 2)
  await shot('again')
  assert.deepEqual(await mine.evaluateAll(rows => rows.map(row => row.dataset.status)), ['sent'])
  answer.resolve()
  await page.getByLabel('Message', {exact: true}).fill('see you')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await page.locator('.message[data-status=sent]', {hasText: 'see you'}).waitFor()
  assert.deepEqual([await mine.count(), got()], [1, 1])
  step('a message that was sent just before achat closed is there once')
}
