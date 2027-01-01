// A room opens at its very end once it's all read, or at the first unread message, whatever gets its height late.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {hold, openRoom, plainText, receiptsIn, sendInThread, sendVoice, until} from './fixture.mjs'

export const everyFewHours = 'where a chat opens has random tests (opening.fuzz.test.tsx)'

const PICTURES = 8

export const run = async ({page, app, gate, browserName, context, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Holiday', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  for (let sent = 0; sent < 40; sent += 10) await Promise.all(Array.from({length: 10}, (_, i) => plainText(bob, roomId, `before ${sent + i}.`)))
  const bytes = readFileSync('public/icon-512.png')
  const {content_uri: url} = await bob.uploadContent(new Blob([bytes]), {type: 'image/png'})
  // Not every app says how big a picture is, so achat can't keep the space for it.
  const sendPicture = i => bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: `view ${i}.png`, url, info: {mimetype: 'image/png'}})
  for (let i = 0; i < PICTURES; i++) {
    const {event_id: id} = await sendPicture(i)
    if (i % 3 === 0) await sendInThread(bob, roomId, id, 'lovely')
  }
  await sendVoice(bob, roomId)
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
  const isAtTheEnd = async (how, end = 'the very last words', count = PICTURES) => {
    await until('the room to open', ready)
    await timeline.getByText(end, {exact: true}).waitFor()
    await everythingIsThere(count)
    await frames()
    assert.ok(await below() < 2, `${how}: ${await below()} px of messages are below`)
  }
  const countsAsRead = id => until('it all to count as read', async () => alice.getUserId() in ((await receiptsIn(alice, roomId))[id]?.['m.read'] ?? {}))
  const slowly = async open => {
    const release = hold(gate, 'downloadsHeld')
    await open()
    await until('the room to open', ready)
    release()
  }

  await page.goto(app)
  await signIn()
  await unlock()
  if (browserName === 'chromium') {
    const devtools = await context.newCDPSession(page)
    await devtools.send('Emulation.setCPUThrottlingRate', {rate: 6})
  }
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()

  await slowly(() => openRoom(page, /Holiday/))
  await isAtTheEnd('from the list')
  await shot('from-list')
  await back()
  await openRoom(page, /Holiday/)
  await isAtTheEnd('a second time')
  step('from the list')

  await slowly(() => page.reload())
  await isAtTheEnd('after a reload')
  step('after a reload')

  await back()
  await page.evaluate(([...ids]) => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/arrived/')}` }, [roomId, last])
  await isAtTheEnd('from a notification')
  step('from a notification')

  await back()
  let latest
  await slowly(async () => {
    await openRoom(page, /Holiday/)
    for (let i = 0; i < 5; i++) latest = (await (await plainText(bob, roomId, `meanwhile ${i}.`)).json()).event_id
  })
  await isAtTheEnd('with messages arriving', 'meanwhile 4.')
  await countsAsRead(latest) // or the ones that come next would belong to what was missed before the room opened
  step('while messages arrive')

  // More than one sync brings, so the room starts over with its newest messages. Only once achat has noticed, or it's as if they came while she looks on.
  await context.setOffline(true)
  await page.getByText('No connection.').waitFor()
  for (let i = 0; i < 40; i++) await plainText(bob, roomId, `missed ${i}.`)
  await plainText(bob, roomId, 'welcome back')
  await sendPicture(PICTURES)
  await context.setOffline(false)
  await page.locator('.unread-line').waitFor()
  await page.getByRole('button', {name: 'Go to the newest message'}).click()
  await isAtTheEnd('after coming back', 'welcome back', 1)
  step('after being away for a while, once somebody goes there')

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

  // On a busy device a message can be drawn after somebody has scrolled and before the browser tells of it.
  const nextScroll = await timeline.evaluateHandle(element => {
    const told = Promise.withResolvers()
    addEventListener('scroll', event => {
      event.stopImmediatePropagation()
      told.resolve({tell: () => element.dispatchEvent(new Event('scroll'))})
    }, {capture: true, once: true})
    element.scrollTop -= 200
    return told.promise
  })
  const {event_id: newest} = await (await plainText(bob, roomId, 'comes just then')).json()
  await timeline.getByText('comes just then', {exact: true}).waitFor({state: 'attached'})
  await nextScroll.evaluate(({tell}) => tell())
  await frames()
  assert.ok(await below() > 200, `scrolling up was undone: ${await below()} px of messages are below`)
  await newer.click()
  await until('the end', async () => await below() < 2)
  step('a message doesn’t undo that somebody just scrolled up')

  await countsAsRead(newest)
  const line = page.locator('.unread-line')
  const opensAtTheLine = async count => {
    await slowly(async () => {
      await page.reload()
      await openRoom(page, /Holiday/)
      await line.waitFor()
    })
    await everythingIsThere(count)
    await frames()
    // What was said just before can come a moment after the room has opened.
    await until('the first unread message to be near the top', async () => {
      const [{y}, frame] = await Promise.all([line.boundingBox(), timeline.boundingBox()])
      return Math.abs(y - frame.y - 60) < 3
    })
    await frames()
    assert.ok(Math.abs((await line.boundingBox()).y - (await timeline.boundingBox()).y - 60) < 3, 'it stays there')
  }
  await back()
  for (let i = 0; i < 30; i++) await plainText(bob, roomId, `new ${i}.`)
  await opensAtTheLine(1)
  await shot('unread')
  step('with something unread it opens there, and stays there when a picture above it grows')

  await newer.click()
  await until('the end', async () => await below() < 2)
  await newer.waitFor({state: 'detached'})
  await until('the unread count to go', async () => await page.locator('.rooms li', {hasText: 'Holiday'}).locator('.badge').count() === 0)
  await back()
  await plainText(bob, roomId, 'look at these')
  for (let i = 0; i < 4; i++) await sendPicture(`new ${i}`)
  await opensAtTheLine(4)
  await newer.waitFor()
  await shot('unread-pictures')
  step('also when what’s unread fits on the screen until its pictures are there')
}
