// A room opens at its very end once it's all read, or at the first unread message, whatever gets its height late.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {hold, inTens, openRoom, plainText, sendInThread, sendVoice, until} from './fixture.mjs'

export const everyFewHours = 'where a chat opens has random tests (opening.fuzz.test.tsx)'

const PICTURES = 8

export const run = async ({page, app, gate, browserName, context, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Holiday', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  await inTens(30, i => plainText(bob, roomId, `before ${i}.`))
  const bytes = readFileSync('public/icon-512.png')
  const {content_uri: url} = await bob.uploadContent(new Blob([bytes]), {type: 'image/png'})
  // Not every app says how big a picture is, so achat can't keep the space for it.
  const sendPicture = i => bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: `view ${i}.png`, url, info: {mimetype: 'image/png'}})
  for (let i = 0; i < PICTURES; i++) {
    if (i === PICTURES - 1) await sendVoice(bob, roomId)
    const {event_id: id} = await sendPicture(i)
    if (i % 3 === 0) await sendInThread(bob, roomId, id, 'lovely')
  }
  const {event_id: last} = await (await plainText(bob, roomId, 'the very last words')).json()
  await fetch(`${homeserver}/_matrix/client/v3/rooms/${roomId}/receipt/m.read/${last}`, {
    method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: '{}',
  })

  const timeline = page.locator('.conversation .timeline')
  const pictures = timeline.locator('.photo img')
  const ready = async () => await page.locator('.timeline[data-opening]').count() === 0 && await timeline.count() === 1
  const below = () => timeline.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)
  const frames = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))))
  const everythingIsThere = count => until('the pictures', async () => (await pictures.count()) >= count
    && pictures.evaluateAll(all => all.every(({naturalHeight}) => naturalHeight > 0)), 20_000)
  const isAtTheEnd = async how => {
    await until('the room to open', ready)
    await timeline.getByText('the very last words', {exact: true}).waitFor()
    await everythingIsThere(PICTURES)
    await frames()
    assert.ok(await below() < 2, `${how}: ${await below()} px of messages are below`)
  }
  /** What the pictures show comes only once the room is open. */
  const slowly = async open => {
    const release = hold(gate, 'downloadsHeld')
    await open()
    await until('the room to open', ready)
    release()
  }

  await page.goto(app)
  await signIn()
  await unlock()
  const devtools = browserName === 'chromium' ? await context.newCDPSession(page) : null
  const slowDown = rate => devtools?.send('Emulation.setCPUThrottlingRate', {rate})
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()

  await slowDown(6)
  await slowly(() => openRoom(page, /Holiday/))
  await isAtTheEnd('from the list')
  await shot('from-list')
  step('from the list')

  await slowly(() => page.reload())
  await isAtTheEnd('after a reload')
  step('after a reload')
  await slowDown(1)

  // As with the keyboard, which takes its room from the messages.
  const setHeight = async height => {
    await page.setViewportSize({width: 390, height})
    await until('the new height', () => page.evaluate(wanted => innerHeight === wanted, height))
    await frames()
  }
  const newer = page.getByRole('button', {name: 'Go to the newest message'})
  await setHeight(500)
  assert.ok(await below() < 2, `with the keyboard open, ${await below()} px of messages are below`)
  await timeline.evaluate(element => { element.scrollTop -= 200 })
  await newer.waitFor()
  await setHeight(844)
  await newer.waitFor({state: 'detached'})
  // Older messages can still be loading, and the view follows a moment after they've grown.
  await until('the end to be in view', async () => await below() < 2)
  step('it’s back at the end when the keyboard closes')

  const line = page.locator('.unread-line')
  const at = async () => (await line.boundingBox()).y - (await timeline.boundingBox()).y
  const opensAtTheLine = async count => {
    await slowly(async () => {
      await page.reload()
      await openRoom(page, /Holiday/)
      await line.waitFor()
    })
    await everythingIsThere(count)
    await frames()
    // What was said just before can come a moment after the room has opened.
    await until('the first unread message to be near the top', async () => Math.abs(await at() - 60) < 3)
    await frames()
    assert.ok(Math.abs(await at() - 60) < 3, 'it stays there')
  }
  await back()
  await plainText(bob, roomId, 'new, the first')
  await inTens(18, i => plainText(bob, roomId, `new ${i}.`))
  await plainText(bob, roomId, 'new, the last')
  await slowDown(6)
  await opensAtTheLine(1)
  await slowDown(1)
  await shot('unread')
  step('with something unread it opens there, and stays there when a picture above it grows')

  await newer.click()
  await until('the end', async () => await below() < 2)
  await newer.waitFor({state: 'detached'})
  await until('the unread count to go', async () => await page.locator('.rooms li', {hasText: 'Holiday'}).locator('.badge').count() === 0)
  await back()
  await plainText(bob, roomId, 'look at these')
  for (let i = 0; i < 4; i++) await sendPicture(`new ${i}`)
  await slowDown(6)
  await opensAtTheLine(4)
  await newer.waitFor()
  await shot('unread-pictures')
  step('also when what’s unread fits on the screen until its pictures are there')
}
