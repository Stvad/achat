// Videos get smaller before they're sent: by themselves, in the size that people choose, and out of the way if it takes long.
// walk.mov is two seconds of a test picture with a tone, on its side, "taken" in the sea off Nigeria.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chooseFiles, menuOf, openRoom, openSettings, until} from './fixture.mjs'

/** The usual one has no H.264. */
export const channel = 'chromium'

/** The work can be held back, and fail as in Safari when another app is in front. */
export const prepare = context => context.addInitScript(() => {
  const held = []
  window.videoWork = {isHeld: false, fails: 0, begun: 0, letGo: () => { window.videoWork.isHeld = false; held.splice(0).forEach(go => go()) }}
  const Real = window.Worker
  window.Worker = class extends Real {
    #isForVideos
    constructor(url, options) {
      super(url, options)
      this.#isForVideos = /smallerWorker/.test(url)
    }
    postMessage(message, ...more) {
      if (!this.#isForVideos || !message.make) return super.postMessage(message, ...more)
      const work = window.videoWork
      work.begun++
      if (work.fails > 0) {
        work.fails--
        return queueMicrotask(() => this.onmessage({data: {kind: 'failed', why: 'Decoder failure'}}))
      }
      if (work.isHeld) held.push(() => super.postMessage(message, ...more))
      else super.postMessage(message, ...more)
    }
  }
})

const PLACE = '+10.1234+020.5678/'
const decrypted = async (client, {url, key, iv}) => {
  const bytes = await (await fetch(client.mxcUrlToHttp(url, undefined, undefined, undefined, false, true, true), {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})).arrayBuffer()
  const secret = await crypto.subtle.importKey('jwk', key, {name: 'AES-CTR'}, false, ['decrypt'])
  return Buffer.from(await crypto.subtle.decrypt({name: 'AES-CTR', counter: Buffer.from(iv, 'base64'), length: 64}, secret, bytes))
}

export const run = async ({browserName, page, app, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const walk = readFileSync(new URL('walk.mov', import.meta.url))
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const line = page.locator('.unsent.behind')
  const size = staging.getByRole('button', {name: /^Size of the video: /})
  const chosen = async () => (await size.innerText()).split(',')[0]
  const bar = staging.getByRole('progressbar', {name: 'Making it smaller'})
  const contents = () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(event => event.getContent())
  const videos = () => contents().filter(({msgtype}) => msgtype === 'm.video')
  /** The next one that Bob gets. */
  const next = async sent => {
    const before = videos().length
    await sent()
    const content = await until('Bob to get the video', () => videos().length > before && videos().at(-1), 30_000)
    return {...content, bytes: await decrypted(bob, content.file)}
  }
  const pick = (name = 'walk.mov') => chooseFiles(page, [{name, mimeType: 'video/quicktime', buffer: walk}])
  const send = () => staging.getByRole('button', {name: 'Send', exact: true}).click()
  const work = act => page.evaluate(act)
  const show = () => line.getByRole('button', {name: 'Show'}).click()

  await pick()
  // Browsers on Linux may have no encoder. Then all goes as before.
  const canShrink = await until('the video to be looked at', async () => (await size.count()) ? 'yes' : (await staging.getByText('Checking…').count()) ? null : page.evaluate(async () => {
    const config = {codec: 'avc1.42401f', width: 320, height: 180, bitrate: 300_000}
    return globalThis.VideoEncoder && (await VideoEncoder.isConfigSupported(config).catch(() => ({}))).supported ? null : 'no'
  }), 20_000)
  if (canShrink === 'no') {
    const {body, bytes} = await next(send)
    assert.deepEqual([body, bytes.length], ['walk.mov', walk.length])
    return step(`where ${browserName} has no encoder, a video goes as it is`)
  }
  assert.equal(await chosen(), '720p')
  await bar.waitFor({state: 'detached'})
  await until('the picture', () => staging.locator('video').evaluate(video => video.readyState > 1 || !video.error && navigator.userAgent.includes('Version/')))
  await shot('sizes')
  const small = await next(send)
  await staging.waitFor({state: 'hidden'})
  assert.deepEqual([small.body, small.info.mimetype, small.info.w, small.info.h], ['walk.mp4', 'video/mp4', 180, 320])
  assert.ok(small.bytes.length < 0.8 * walk.length, `${small.bytes.length} of ${walk.length}`)
  assert.ok(small.info.duration > 1900 && small.info.duration < 2200)
  assert.equal(small.bytes.includes(PLACE), false)
  assert.equal(small.bytes.includes('Camera of a test'), false)
  step('a video gets smaller by itself, plays the right way up, and says neither where it was taken nor with what')

  await pick()
  await size.click()
  await shot('list')
  const list = page.getByRole('dialog', {name: 'Size of the video'})
  await page.keyboard.press('Escape')
  await list.waitFor({state: 'detached'})
  assert.equal(await staging.getByRole('button', {name: 'Remove walk.mov'}).count(), 1, 'only the list closes')
  await size.click()
  await list.getByRole('button', {name: /^Original/}).click()
  await until('the choice', async () => await chosen() === 'Original')
  const whole = await next(send)
  assert.deepEqual([whole.body, whole.bytes.length, whole.bytes.includes(PLACE)], ['walk.mov', walk.length, false])
  step('it can go as it is, without the place')

  await work(() => { window.videoWork.isHeld = true })
  await pick()
  await staging.getByRole('checkbox', {name: /Include location/}).check()
  await staging.getByLabel('Caption').fill('from our walk')
  await send()
  await staging.waitFor({state: 'hidden'})
  await line.getByText('Making “walk.mov” smaller, then achat sends it. Keep achat open.').waitFor()
  await page.getByLabel('Message', {exact: true}).fill('it’ll take a moment')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await until('what was written meanwhile', () => contents().some(({body}) => body === 'it’ll take a moment'))
  await shot('behind')
  await chooseFiles(page, [{name: 'later.txt', mimeType: 'text/plain', buffer: Buffer.from('x')}])
  await staging.getByText('You can send this once “walk.mov” is on the way.').waitFor()
  await shot('next')
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  await line.waitFor()
  await show()
  await staging.waitFor()
  await bar.waitFor()
  await shot('behind-shown')
  await page.keyboard.press('Escape')
  await staging.waitFor({state: 'hidden'})
  await line.waitFor()
  const late = await next(() => work(() => window.videoWork.letGo()))
  await line.waitFor({state: 'detached'})
  assert.deepEqual([late.filename, late.body, late.bytes.includes(PLACE)], ['walk.mp4', 'from our walk', true])
  step('a long one goes on above the text box, holds nothing up, and keeps the place where the chat does')

  await work(() => { window.videoWork.isHeld = true })
  await pick('lost.mov')
  await until('it to begin', () => work(() => window.videoWork.begun === 3))
  await page.reload()
  await until('the conversation', () => page.getByLabel('Message', {exact: true}).count(), 30_000)
  await staging.waitFor()
  const again = await next(send)
  assert.equal(again.body, 'lost.mp4')
  step('one that achat was closed over is there again, and is made smaller then')

  await work(() => { window.videoWork.fails = 1 })
  await pick('twice.mov')
  assert.equal((await next(send)).body, 'twice.mp4')
  await work(() => { window.videoWork.fails = 2 })
  await pick('never.mov')
  await staging.getByText('“never.mov” couldn’t be made smaller on this device, so it goes as it is.').waitFor()
  await shot('failed')
  assert.equal((await next(send)).body, 'never.mov')
  step('it’s tried again when the browser breaks it off, and goes as it is if that doesn’t help')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openSettings(page)
  const setting = page.getByRole('region', {name: 'Videos you send'})
  await setting.getByRole('radio', {name: /^Original/}).check()
  await setting.evaluate(element => element.scrollIntoView({block: 'center'}))
  await shot('setting')
  await page.goBack()
  await openRoom(page, /Secret plans/)
  await pick()
  await size.waitFor()
  assert.equal(await chosen(), 'Original')
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await (await menuOf(page, 'it’ll take a moment')).waitFor()
  step('what’s chosen in Settings counts for the next video')
}
