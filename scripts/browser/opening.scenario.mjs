// A room opens at its very end once it's all read, or at the first unread message, whatever gets its height late.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {hold, openRoom, plainText, receiptsIn, sendInThread, sendVoice, until} from './fixture.mjs'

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
  await slowly(async () => {
    await openRoom(page, /Holiday/)
    for (let i = 0; i < 5; i++) await plainText(bob, roomId, `meanwhile ${i}.`)
  })
  await isAtTheEnd('with messages arriving', 'meanwhile 4.')
  step('while messages arrive')

  // More than one sync brings, so the room starts over with its newest messages.
  await context.setOffline(true)
  for (let i = 0; i < 40; i++) await plainText(bob, roomId, `missed ${i}.`)
  await sendPicture(PICTURES)
  const {event_id: newest} = await (await plainText(bob, roomId, 'welcome back')).json()
  await context.setOffline(false)
  await isAtTheEnd('after coming back', 'welcome back', 1)
  step('after being away for a while')

  await until('it all to count as read', async () => {
    const {'m.read': byPerson = {}} = (await receiptsIn(alice, roomId))[newest] ?? {}
    return alice.getUserId() in byPerson
  })
  await back()
  for (let i = 0; i < 30; i++) await plainText(bob, roomId, `new ${i}.`)
  await slowly(async () => {
    await page.reload()
    await openRoom(page, /Holiday/)
  })
  await until('the room to open', ready)
  await everythingIsThere(1)
  await frames()
  const [line, frame] = await Promise.all([page.locator('.unread-line').boundingBox(), timeline.boundingBox()])
  assert.ok(Math.abs(line.y - frame.y - 60) < 3, `the first unread message is ${line.y - frame.y} px from the top`)
  await shot('unread')
  step('with something unread it opens there, and stays there when a picture above it grows')
}
