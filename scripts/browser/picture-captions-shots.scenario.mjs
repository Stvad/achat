// Pictures only, never for main. The same on the code before and after.
import {chooseFiles, encryption, hold, openRoom, sendInThread, until} from './fixture.mjs'

/** A lake with hills and a sun, sharp enough to see a difference. */
const paint = (page, width, height, hue, words = '') => page.evaluate(async ([width, height, hue, words]) => {
  const canvas = Object.assign(document.createElement('canvas'), {width, height})
  const c = canvas.getContext('2d')
  const fill = (from, to, colours) => { const g = c.createLinearGradient(0, from, 0, to); colours.forEach((colour, i) => g.addColorStop(i / (colours.length - 1), colour)); c.fillStyle = g }
  const shore = height * .62
  fill(0, shore, [`hsl(${hue} 65% 52%)`, `hsl(${hue + 20} 75% 82%)`, 'hsl(35 90% 82%)'])
  c.fillRect(0, 0, width, shore)
  c.fillStyle = 'hsl(45 100% 88%)'
  c.beginPath(); c.arc(width * .7, shore * .45, Math.min(width, height) * .07, 0, 7); c.fill()
  for (let layer = 0; layer < 3; layer++) {
    c.fillStyle = `hsl(${hue - 40 - layer * 15} ${28 + layer * 6}% ${52 - layer * 14}%)`
    c.beginPath(); c.moveTo(0, shore)
    for (let x = 0; x <= width; x += Math.max(1, width / 300)) c.lineTo(x, shore * (.62 + layer * .13) + Math.sin(x / width * (7 + layer * 4) + layer * 2 + hue) * shore * .09 + Math.sin(x / width * 47 + layer) * shore * .012)
    c.lineTo(width, shore); c.fill()
  }
  fill(shore, height, [`hsl(${hue} 45% 62%)`, `hsl(${hue + 10} 55% 28%)`])
  c.fillRect(0, shore, width, height - shore)
  c.strokeStyle = 'rgb(255 255 255 / .35)'
  c.lineWidth = Math.max(1, height / 700)
  for (let i = 0; i < 90; i++) { const y = shore + (height - shore) * ((i * 37) % 90) / 90; const x = width * ((i * 53) % 97) / 97; c.beginPath(); c.moveTo(x, y); c.lineTo(x + width * .08, y); c.stroke() }
  if (words) { c.fillStyle = '#fff'; c.font = `600 ${Math.round(height / 30)}px sans-serif`; c.fillText(words, width * .06, height * .95) }
  for (let i = 0; i < width * height / 900; i++) { c.fillStyle = `rgb(${i % 2 ? '255 255 255' : '0 0 0'} / .05)`; c.fillRect(Math.random() * width, Math.random() * height, 3, 3) }
  const bytes = new Uint8Array(await (await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .92))).arrayBuffer())
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}, [width, height, hue, words]).then(base64 => Buffer.from(base64, 'base64'))

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot, gate}) => {
  const me = alice.getUserId()
  await alice.setDisplayName('Mia')
  await bob.setDisplayName('Jonas')
  const room = async (name, extra = {}) => {
    const {room_id: id} = await bob.createRoom({name, invite: [me], initial_state: [encryption], ...extra})
    await alice.joinRoom(id)
    return id
  }
  const theirs = await room('Lake weekend')
  const own = await room(undefined, {is_direct: true, preset: 'trusted_private_chat'})
  await page.goto(app)
  await signIn()
  await unlock()
  const cdp = await page.context().newCDPSession(page)
  const size = async (width, height) => {
    await page.setViewportSize({width, height})
    await cdp.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 2, mobile: false})
    await page.waitForTimeout(500)
  }
  await size(390, 844)
  const pictures = {tall: [1500, 2000, 205], high: [1080, 2400, 190], wide: [2000, 1500, 215], flat: [3000, 700, 225], tiny: [64, 64, 200], small: [200, 150, 210]}
  const files = {}
  const urls = {}
  for (const [name, [w, h, hue]] of Object.entries(pictures)) {
    files[name] = await paint(page, w, h, hue, w > 500 ? 'The lake at seven' : '')
    urls[name] = (await bob.uploadContent(files[name], {type: 'image/jpeg', name: `${name}.jpg`})).content_uri
  }
  const events = {}
  const send = async (as, name, caption, more = {}) => {
    const [w, h] = pictures[name]
    events[as] = (await bob.sendEvent(theirs, 'm.room.message', {msgtype: 'm.image', filename: `${name}.jpg`, body: caption ?? `${name}.jpg`, url: urls[name], info: {w, h, mimetype: 'image/jpeg'}, ...more})).event_id
  }
  const LONG = 'Nobody else was there at seven, so we had the whole lake and the good spot by the jetty to ourselves.'
  const {event_id: asked} = await bob.sendTextMessage(theirs, 'Does anybody have a picture of the lake from that morning when we all got up early for the sunrise?')
  await send('tall', 'tall', LONG)
  await send('tallAlone', 'tall')
  await send('wide', 'wide', LONG)
  await send('wideShort', 'wide', 'Seven in the morning')
  await send('high', 'high', LONG)
  await send('highAlone', 'high')
  await send('flat', 'flat', LONG)
  await send('tiny', 'tiny', LONG)
  await send('small', 'small', 'Too small to see')
  await send('smallAlone', 'small')
  await send('quote', 'tall', 'This one?', {'m.relates_to': {'m.in_reply_to': {event_id: asked}}})
  await send('link', 'wide', 'From https://example.com/lake/pictures/2026/summer/early-morning/index.html')
  await send('hidden', 'tall', LONG, {'page.codeberg.everypizza.msc4193.spoiler': true})
  await send('film', 'wide', LONG, {msgtype: 'm.video', info: {}})
  await send('unsized', 'wide', LONG, {info: {mimetype: 'image/jpeg'}})
  await bob.sendEvent(theirs, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: events.tall, key: '❤️'}})
  await sendInThread(bob, theirs, events.wide, 'What a view')
  await bob.sendEvent(theirs, 'm.room.message', {msgtype: 'm.image', filename: 'tall.jpg', body: LONG, url: urls.tall, info: {w: 1500, h: 2000, mimetype: 'image/jpeg'}, 'm.relates_to': {rel_type: 'm.thread', event_id: events.wide}})
  await openRoom(page, /Lake weekend/)
  const see = async (as, name) => {
    const message = page.locator(`.conversation .message[data-event="${events[as]}"]`)
    await message.waitFor()
    await message.evaluate(element => element.scrollIntoView({block: 'center'}))
    if (as !== 'film') await until('its picture', () => message.locator('img').evaluate(image => image.complete && image.naturalWidth > 0).catch(() => ['hidden', 'film'].includes(as)))
    await message.evaluate(element => element.scrollIntoView({block: 'center'}))
    await page.waitForTimeout(300)
    await shot(name)
  }
  await page.locator(`.message[data-event="${events.unsized}"]`).waitFor()
  for (const [device, width, height] of [['phone', 390, 844], ['computer', 1280, 800]]) {
    await size(width, height)
    for (const as of ['tall', 'tallAlone', 'wide', 'high', 'flat', 'tiny', 'smallAlone', 'quote', 'hidden', 'film', 'unsized']) await see(as, `${device}-${as}`)
  }
  await size(320, 640)
  for (const as of ['tall', 'tiny', 'wideShort']) await see(as, `narrow-${as}`)
  await size(1280, 800)
  await page.emulateMedia({colorScheme: 'dark'})
  for (const as of ['tall', 'wideShort']) await see(as, `computer-dark-${as}`)
  await page.emulateMedia({colorScheme: null})
  await page.locator('.conversation').getByRole('link', {name: /2 replies/}).click()
  await page.getByRole('region', {name: 'Thread', exact: true}).locator('.message .photo img').last().waitFor()
  await page.waitForTimeout(500)
  await shot('computer-thread')
  await size(390, 844)
  step('theirs')

  // One's own, with the small picture that goes out.
  await page.goto(app)
  await page.locator('.rooms').getByRole('link', {name: /^J? *Jonas/}).click()
  await bob.sendTextMessage(own, 'Did you take any?')
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const add = async (name, caption) => {
    await chooseFiles(page, [{name: `${name}.jpg`, mimeType: 'image/jpeg', buffer: files[name]}])
    if (caption) await staging.getByLabel('Caption').fill(caption)
    await staging.getByRole('button', {name: 'Send', exact: true}).click()
    await staging.waitFor({state: 'hidden'})
  }
  await add('tall', LONG)
  await add('wide')
  await until('both to be sent', async () => await page.locator('.message[data-status=sent] .photo img').count() === 2, 40_000)
  await alice.setAccountData('m.direct', {[bob.getUserId()]: [own]})
  await until('the marks', async () => await page.locator('.message.mine .mark').count() >= 2, 20_000).catch(() => {})
  const last = bob.getRoom(own).getLiveTimeline().getEvents().map(e => e.getContent()).filter(({msgtype}) => msgtype === 'm.image')
  step(`small pictures: ${last.map(({info}) => `${info.thumbnail_info?.w}x${info.thumbnail_info?.h} ${info.thumbnail_info?.size} of ${info.size}`).join(', ')}`)
  for (const [device, width, height] of [['phone', 390, 844], ['computer', 1280, 800]]) {
    await size(width, height)
    await page.locator('.timeline').evaluate(element => { element.scrollTop = element.scrollHeight })
    await page.waitForTimeout(400)
    await shot(`own-${device}-end`)
    await page.locator('.message .photo').first().evaluate(element => element.scrollIntoView({block: 'center'}))
    await page.waitForTimeout(300)
    await shot(`own-${device}-caption`)
    await page.emulateMedia({colorScheme: 'dark'})
    await shot(`own-${device}-caption-dark`)
    await page.emulateMedia({colorScheme: null})
  }
  await size(390, 844)
  await page.locator('.message .photo').nth(1).evaluate(element => element.scrollIntoView({block: 'center'}))
  await page.waitForTimeout(300)
  await shot('own-phone-sent')
  const newest = bob.getRoom(own).getLiveTimeline().getEvents().at(-1)
  await bob.sendReadReceipt(newest)
  await page.waitForTimeout(2500)
  await shot('own-phone-read')
  const letGo = hold(gate, 'uploadsHeld')
  await add('high', 'Still on its way')
  await page.getByRole('progressbar', {name: 'Uploading'}).waitFor()
  await page.waitForTimeout(1500)
  await shot('own-phone-uploading')
  letGo()
  await until('it to be sent', async () => await page.locator('.message[data-status=sent] .photo img').count() === 3, 40_000)
  await chooseFiles(page, 'scripts/browser/clip.webm')
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.waitFor({state: 'hidden'})
  const play = page.getByRole('button', {name: 'Play clip.webm'})
  await until('the video to be sent', async () => await page.locator('.message[data-status=sent]', {has: play}).count() === 1, 40_000)
  await page.waitForTimeout(500)
  await shot('own-phone-video')
  await play.click()
  await page.locator('video.frame').waitFor()
  await page.waitForTimeout(700)
  await shot('own-phone-video-playing')
  step('own')
}
