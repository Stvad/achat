// A thread opened before, with replies missed since, on a server that says it was asked too much. Until it
// answers, the engine doesn't show what's saved from before the missed replies.
import assert from 'node:assert/strict'
import {onScreen, sendInThread, until} from './fixture.mjs'

const MISSED = 30 // more than the first sync brings

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const row = text => thread.locator('.message', {has: page.getByText(text, {exact: true})})
  const {event_id: root} = await bob.sendTextMessage(roomId, 'where to next?')
  await sendInThread(bob, roomId, root, 'read before')
  const openThread = () => page.evaluate(ids => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/thread/')}` }, [roomId, root])
  await page.goto(app)
  await signIn()
  await unlock()
  await openThread()
  await row('read before').waitFor()
  await thread.getByText('Start of the thread').waitFor()

  await page.goto(`${app}/push/key`) // closes achat
  for (let i = 0; i < MISSED; i++) await sendInThread(bob, roomId, root, `missed ${i}.`)
  let [refusals, isBusy] = [0, true]
  gate.meddle = ({path}) => {
    if (!isBusy || !/\/relations\//.test(path)) return
    refusals++
    return {status: 429, json: {errcode: 'M_LIMIT_EXCEEDED', error: 'Too many requests', retry_after_ms: 300}}
  }
  await page.goto(app)
  await page.getByRole('link', {name: new RegExp(`Secret plans.*missed ${MISSED - 1}\\.`, 's')}).waitFor()
  await page.evaluate(() => {
    window.gaveUp = false
    new MutationObserver(() => { window.gaveUp ||= document.body.innerText.includes('Couldn’t load older messages') }).observe(document.body, {childList: true, subtree: true, characterData: true})
  })
  await openThread()
  await until('it to be asked again', () => refusals > 1)
  await onScreen(row(`missed ${MISSED - 1}.`))
  await shot('refused')
  isBusy = false
  await row('read before').waitFor({state: 'attached'})
  assert.equal(await page.evaluate(() => window.gaveUp), false, 'it must ask again by itself, not give up')
  await onScreen(row('missed 0.'))
  await onScreen(thread.locator('.unread-line'))
  await shot('loaded')
  step('a thread shows its newest reply while the server is busy, and then goes to the first unread one')
}
