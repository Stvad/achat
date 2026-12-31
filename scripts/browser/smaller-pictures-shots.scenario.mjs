// Pictures only, never for main. The same on the code before and after.
import {readFileSync} from 'node:fs'
import {chooseFiles, encryption, openRoom, openSettings, until} from './fixture.mjs'
export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const isBefore = process.env.WHAT === 'before'
  await alice.setDisplayName('Mia')
  await bob.setDisplayName('Jonas')
  const {room_id: room} = await bob.createRoom({name: 'Lake weekend', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(room)
  await page.goto(app)
  await signIn()
  await unlock()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 2, mobile: true})
  await bob.sendTextMessage(room, 'Did you take any pictures up there?')
  await openRoom(page, /Lake weekend/)
  // A lake, drawn: large enough to get smaller.
  const lake = await page.evaluate(async () => {
    const [w, h] = [4032, 3024]
    const canvas = Object.assign(document.createElement('canvas'), {width: w, height: h})
    const c = canvas.getContext('2d')
    const fill = (from, to, stops) => { const g = c.createLinearGradient(0, from, 0, to); stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s)); c.fillStyle = g }
    fill(0, h * .5, ['#4a7fb5', '#a9cbe6', '#f6e3c5']); c.fillRect(0, 0, w, h * .5)
    for (const [base, height, colour, seed] of [[.5, .24, '#7d93ab', 1.3], [.5, .15, '#4f6d74', 2.9], [.5, .07, '#2d4a3f', 5.1]]) {
      c.fillStyle = colour; c.beginPath(); c.moveTo(0, h * base)
      for (let x = 0; x <= w; x += 8) c.lineTo(x, h * (base - height * (.55 + .3 * Math.sin(x / 700 * seed + seed) + .12 * Math.sin(x / 170 * seed) + .03 * Math.sin(x / 23 * seed))))
      c.lineTo(w, h * base); c.fill()
    }
    fill(h * .5, h, ['#dfe0d2', '#6d9cc0', '#1e4564']); c.fillRect(0, h * .5, w, h * .5)
    for (let i = 0; i < 90000; i++) { const y = h * (.5 + .5 * ((i * 7919) % 10007) / 10007); c.fillStyle = `rgba(${i % 3 ? '255,255,255' : '10,40,70'},${.05 + (i % 9) / 60})`; c.fillRect((i * 104729) % w, y, 6 + (y / h) * 60, 2 + i % 4) }
    for (let i = 0; i < 60000; i++) { c.fillStyle = `hsla(${90 + i % 50},35%,${15 + i % 25}%,.8)`; c.fillRect((i * 6151) % w, h * (.44 + .06 * ((i * 31) % 997) / 997), 3 + i % 5, 4 + i % 9) }
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.96))
    return new Promise(done => { const r = Object.assign(new FileReader(), {onload: () => done(r.result.split(',')[1])}); r.readAsDataURL(blob) })
  }).then(base64 => ({name: 'lake.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64')}))
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const size = staging.getByRole('button', {name: /^Size of the photo/})
  const both = async name => {
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({colorScheme})
      await page.waitForTimeout(300)
      await shot(`${name}-${colorScheme}`)
    }
  }
  await chooseFiles(page, [lake])
  if (!isBefore) await size.waitFor({timeout: 25_000})
  await page.waitForTimeout(800)
  await both('sending')
  if (!isBefore) {
    await size.click()
    await both('list')
    await page.keyboard.press('Escape')
  }
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  if (!isBefore) {
    await chooseFiles(page, [lake, {name: 'walk.mov', mimeType: 'video/quicktime', buffer: readFileSync(new URL('walk.mov', import.meta.url))}])
    await size.waitFor({timeout: 25_000})
    await page.waitForTimeout(3000)
    await both('with-video')
    await staging.getByRole('button', {name: 'Cancel'}).click()
  }
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openSettings(page)
  await page.getByRole('region', {name: isBefore ? 'Videos you send' : 'Photos you send'}).evaluate(element => element.scrollIntoView({block: 'start'}))
  await both('setting')
  step('pictures taken')
}
