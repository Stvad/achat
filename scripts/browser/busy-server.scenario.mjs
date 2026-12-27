// A thread opened before, with replies missed since, on a server that says it was asked too much. Until it
// answers, the engine doesn't show what's saved from before the missed replies.
import assert from 'node:assert/strict'
import {onScreen, openRoom, plainText, sendInThread, until} from './fixture.mjs'

const MISSED = 30 // more than the first sync brings

export const run = async ({page, app, gate, context, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: longRoom} = await alice.createRoom({name: 'Long read', invite: [bob.getUserId()]})
  await bob.joinRoom(longRoom)
  for (let i = 0; i < 40; i++) await plainText(bob, longRoom, `before ${i}.`)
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
  const line = thread.locator('.unread-line')
  await row(`missed ${MISSED - 1}.`).waitFor()
  await onScreen(line) // at the first of those that are here
  await shot('refused')
  isBusy = false
  await row('read before').waitFor({state: 'attached'})
  assert.equal(await page.evaluate(() => window.gaveUp), false, 'it must ask again by itself, not give up')
  await onScreen(row('missed 0.'))
  await onScreen(line)
  await shot('loaded')
  step('a thread shows what’s here while the server is busy, and then goes to the first unread reply')

  await page.goto(`${app}/#/`)
  await openRoom(page, /Long read/)
  const timeline = page.locator('.conversation .timeline')
  await timeline.getByText('before 39.').waitFor()
  await until('it to open', async () => !(await page.locator('.timeline[data-opening]').count()))
  await timeline.evaluate(element => { element.scrollTop -= 600 })
  await page.getByRole('button', {name: 'Go to the newest message'}).waitFor()
  await page.evaluate(() => {
    let since = null
    window.longestGone = 0
    const look = () => {
      since = document.querySelector('.timeline[data-opening]') ? since ?? performance.now() : null
      if (since !== null) window.longestGone = Math.max(window.longestGone, performance.now() - since)
      requestAnimationFrame(look)
    }
    look()
  })
  // More than one sync brings, so the room starts over, and what was being read has to be fetched again.
  await context.setOffline(true)
  for (let i = 0; i < 40; i++) await plainText(bob, longRoom, `meanwhile ${i}.`)
  let asked = 0
  gate.meddle = ({path}) => {
    if (!/\/messages\?/.test(path)) return
    asked++
    return {status: 429, json: {errcode: 'M_LIMIT_EXCEEDED', error: 'Too many requests'}}
  }
  await context.setOffline(false)
  await timeline.getByText('meanwhile 39.').waitFor({timeout: 40_000})
  await until('it to be asked again and again', () => asked > 4, 20_000)
  const gone = await page.evaluate(() => window.longestGone)
  assert.ok(gone < 2000, `the conversation was gone for ${Math.round(gone)} ms`)
  step('after being away, a conversation doesn’t vanish while the server refuses')
}
