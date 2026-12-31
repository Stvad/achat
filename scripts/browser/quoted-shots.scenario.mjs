import {openRoom, plainText, uploadEncrypted} from './fixture.mjs'

const HIDDEN = 'page.codeberg.everypizza.msc4193.spoiler'
const draw = (page, what) => page.evaluate(async what => {
  const [w, h] = what === 'tower' ? [600, 900] : [900, 675]
  const canvas = Object.assign(document.createElement('canvas'), {width: w, height: h})
  const c = canvas.getContext('2d')
  const sky = (top, bottom) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, top); g.addColorStop(1, bottom); c.fillStyle = g; c.fillRect(0, 0, w, h) }
  const shape = (colour, ...points) => { c.fillStyle = colour; c.beginPath(); points.forEach(([x, y]) => c.lineTo(x * w, y * h)); c.fill() }
  const disc = (colour, x, y, r) => { c.fillStyle = colour; c.beginPath(); c.arc(x * w, y * h, r * w, 0, 7); c.fill() }
  if (what === 'lake') { sky('#f7b267', '#f4845f'); disc('#fff3b0', .7, .3, .08); shape('#5b5f97', [0, .6], [.25, .25], [.5, .6]); shape('#44476f', [.3, .6], [.6, .32], [.95, .6]); c.fillStyle = '#2a6f97'; c.fillRect(0, .6 * h, w, .4 * h) }
  if (what === 'boat') { sky('#a9def9', '#e4f1fe'); c.fillStyle = '#1d7874'; c.fillRect(0, .7 * h, w, .3 * h); shape('#d1495b', [.25, .66], [.78, .66], [.68, .82], [.33, .82]); shape('#fffefa', [.5, .15], [.5, .63], [.75, .63]); shape('#f2e8cf', [.47, .22], [.47, .63], [.3, .63]) }
  if (what === 'cake') { sky('#fde2e4', '#e2cfc4'); c.fillStyle = '#6f4e37'; c.fillRect(.25 * w, .5 * h, .5 * w, .28 * h); c.fillStyle = '#fff'; c.fillRect(.25 * w, .44 * h, .5 * w, .1 * h); for (const x of [.35, .5, .65]) { c.fillStyle = '#5fa8d3'; c.fillRect(x * w - 8, .28 * h, 16, .16 * h); disc('#ffb703', x, .25, .018) } }
  if (what === 'tower') { sky('#22223b', '#c9ada7'); shape('#0b0b15', [.42, 1], [.47, .12], [.53, .12], [.58, 1]); disc('#ffe66d', .5, .12, .05); disc('#fff', .2, .1, .03) }
  return canvas.toDataURL('image/png').split(',')[1]
}, what).then(base64 => Buffer.from(base64, 'base64'))

export const run = async ({page, app, bob, alice, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await bob.setDisplayName('Bea')
  const files = {}
  for (const what of ['lake', 'boat', 'cake', 'tower']) files[what] = await uploadEncrypted(bob, await draw(page, what))
  const send = async (who, content, about) => (await who.sendEvent(roomId, 'm.room.message', {...content, ...(about && {'m.relates_to': {'m.in_reply_to': {event_id: about}}})})).event_id
  const info = {w: 900, h: 675, size: 60_000, mimetype: 'image/png'}
  const photo = (what, more = {}) => send(bob, {msgtype: 'm.image', body: `${what}.png`, file: files[what], info: what === 'tower' ? {...info, w: 600, h: 900} : info, ...more})
  const text = (who, body, about) => send(who, {msgtype: 'm.text', body}, about)
  const [lake, boat, cake, tower] = [await photo('lake'), await photo('boat'), await photo('cake', {filename: 'cake.png', body: 'Three candles for three years of the club, and nobody dropped it on the way there'}), await photo('tower')]
  const film = await send(bob, {msgtype: 'm.video', body: 'film.mp4', file: files.boat, info: {w: 900, h: 675, mimetype: 'video/mp4', duration: 14000, thumbnail_file: files.boat}})
  const hidden = await photo('lake', {[HIDDEN]: true})
  const {event_id: clear} = await (await fetch(`${bob.baseUrl}/_matrix/client/v3/rooms/${roomId}/send/m.room.message/x1`, {method: 'PUT', headers: {Authorization: `Bearer ${bob.getAccessToken()}`}, body: JSON.stringify({msgtype: 'm.image', body: 'cake.png', file: files.cake, info})})).json()
  await text(bob, 'Which one should go on the poster?')
  await text(alice, 'I like this one', lake)
  await text(bob, 'Not this one?', boat)
  await text(alice, 'Is there any left?', cake)
  await text(bob, 'so tall', tower)
  await text(alice, 'You nearly fell in!', film)
  await text(bob, 'don’t look yet', hidden)
  await text(alice, 'Hm', clear)
  await text(bob, 'Then it’s settled: the lake goes on the poster', lake)
  await openRoom(page, /Secret plans/)
  const answers = page.locator('.message', {hasText: 'Then it’s settled'})
  await answers.waitFor()
  const end = () => page.locator('.timeline').evaluate(element => { element.scrollTop = element.scrollHeight })
  const settled = () => page.waitForTimeout(1500) // eslint-disable-line
  for (const [size, width, height] of [['phone', 390, 844], ['narrow', 320, 640], ['computer', 1280, 860]]) {
    await page.setViewportSize({width, height})
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({colorScheme})
      await end()
      await settled()
      await shot(`${size}-${colorScheme}`)
    }
  }
  step('shots')
}
