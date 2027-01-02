// Photos and videos get smaller before they're sent: by themselves, in the size that people choose, and stay the right way up. Where they were taken goes
// along only if the chat keeps that. A video that takes long goes on out of the way.
// walk.mov is two seconds of a test picture with a tone, on its side, "taken" in the sea off Nigeria.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {exif} from '../../src/chat/photos.testing.ts'
import {chooseFiles, decrypted, openRoom, press, until, untilNextPress} from './fixture.mjs'

export const everyFewHours = 'that a photo or video goes without its place, in any size, has fast tests (attachments.test.ts, placeInFile.test.ts, staging.test.ts)'

/** The usual one has no H.264. */
export const channel = 'chromium'

/** The work on videos can be held back, and fail as in Safari when another app is in front. */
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

/** As a phone writes it, on its side: 2600 by 1950, with a corner of each colour and noise in between. Shown, red is at the top right. */
const fromCamera = async page => {
  const base64 = await page.evaluate(async () => {
    const [width, height] = [2600, 1950]
    const canvas = Object.assign(document.createElement('canvas'), {width, height})
    const context = canvas.getContext('2d')
    const colours = context.createLinearGradient(0, 0, width, height)
    colours.addColorStop(0, '#79c')
    colours.addColorStop(1, '#253')
    context.fillStyle = colours
    context.fillRect(0, 0, width, height)
    for (let i = 0; i < 25_000; i++) {
      context.fillStyle = `hsl(${i * 7 % 360} 40% ${20 + i % 60}% / .5)`
      context.fillRect(i * 7919 % width, i * 104_729 % height, 3 + i % 40, 2 + i % 9)
    }
    for (const [colour, x, y] of [['#e00', 0, 0], ['#0c0', width - 580, 0], ['#00e', 0, height - 580]]) {
      context.fillStyle = colour
      context.fillRect(x, y, 580, 580)
    }
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.96))
    return new Promise(done => {
      const reader = Object.assign(new FileReader(), {onload: () => done(reader.result.split(',')[1])})
      reader.readAsDataURL(blob)
    })
  })
  const drawn = Buffer.from(base64, 'base64')
  const said = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exif.subarray(0, 0xf2 - 8)])
  const size = Buffer.alloc(2)
  size.writeUInt16BE(said.length + 2)
  return Buffer.concat([drawn.subarray(0, 2), Buffer.from([0xff, 0xe1]), size, said, drawn.subarray(2)])
}

/** A picture of a screen with nothing but words, as a PNG. */
const fullOfWords = page => page.evaluate(() => {
  const canvas = Object.assign(document.createElement('canvas'), {width: 1440, height: 3200})
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, 1440, 3200)
  context.fillStyle = '#222'
  context.font = '30px sans-serif'
  const words = 'tomorrow at seven works for me and I can bring the tent two chairs our big pot'.split(' ')
  for (let line = 0; line < 84; line++) context.fillText(Array.from({length: 30}, (_, i) => words[(line * 7 + i * i) % words.length]).join(' '), 20 + line % 5, 40 + line * 38)
  return canvas.toDataURL('image/png').split(',')[1]
}).then(base64 => Buffer.from(base64, 'base64'))

/** What a page makes of a picture: its size, and the colour in the middle of each of three corners. */
const seen = (page, bytes) => page.evaluate(async base64 => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))]), {imageOrientation: 'from-image'})
  const canvas = Object.assign(document.createElement('canvas'), {width: 100, height: 100})
  const context = canvas.getContext('2d')
  context.drawImage(bitmap, 0, 0, 100, 100)
  const at = (x, y) => ['red', 'green', 'blue'].filter((_, i) => context.getImageData(x, y, 1, 1).data[i] > 150).join()
  return {width: bitmap.width, height: bitmap.height, corners: [at(90, 10), at(90, 90), at(10, 10)]}
}, bytes.toString('base64'))

const CORNERS = ['red', 'green', 'blue']
const DATE = '2026:12:25 10:11:12'
/** 48° 51' 29.6", as in `exif`. */
const PHOTO_PLACE = Buffer.from('00000030000000010000003300000001', 'hex')
const VIDEO_PLACE = '+10.1234+020.5678/'

export const run = async ({browserName, page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const [photo, walk] = [await fromCamera(page), readFileSync(new URL('walk.mov', import.meta.url))]
  assert.ok(photo.includes(PHOTO_PLACE) && photo.includes(DATE) && photo.length > 1_000_000, `${photo.length}`)
  assert.ok(walk.includes(VIDEO_PLACE))
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const place = staging.getByRole('checkbox', {name: /Include location/})
  const contents = () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(event => event.getContent())
  const files = () => contents().filter(({file}) => file)
  const pickPhoto = (name = 'IMG_1.jpeg', buffer = photo, mimeType = 'image/jpeg') => chooseFiles(page, [{name, mimeType, buffer}])
  const pickVideo = (name = 'walk.mov') => chooseFiles(page, [{name, mimeType: 'video/quicktime', buffer: walk}])
  const send = () => staging.getByRole('button', {name: 'Send', exact: true}).click()
  /** The next one that Bob gets. */
  const next = async (sent = send) => {
    const before = files().length
    await sent()
    const content = await until('Bob to get the file', () => files().length > before && files().at(-1), 30_000)
    await staging.waitFor({state: 'hidden'})
    return {...content, bytes: await decrypted(bob, content.file)}
  }

  const photoSize = staging.getByRole('button', {name: /^Size of the photo: /})
  await pickPhoto()
  await photoSize.waitFor()
  assert.match(await photoSize.innerText(), /^High quality, \d/)
  await shot('photo')
  const high = await next()
  assert.deepEqual([high.body, high.info.mimetype, high.info.w, high.info.h, high.info.size], ['IMG_1.jpg', 'image/jpeg', 1950, 2600, high.bytes.length])
  assert.ok(high.bytes.length < 0.8 * photo.length, `${high.bytes.length} of ${photo.length}`)
  assert.deepEqual([high.bytes.includes(DATE), high.bytes.includes(PHOTO_PLACE)], [true, false])
  assert.deepEqual(await seen(page, high.bytes), {width: 1950, height: 2600, corners: CORNERS})
  step('a photo gets smaller by itself with all its pixels, the right way up, and says when but not where it was taken')

  const videoSize = staging.getByRole('button', {name: /^Size of the video: /})
  const bar = staging.getByRole('progressbar', {name: 'Making it smaller'})
  await pickVideo()
  // Browsers on Linux may have no encoder. Then all goes as before.
  const canShrink = await until('the video to be looked at', async () => (await videoSize.count()) ? 'yes' : (await staging.getByText('Checking…').count()) ? null : page.evaluate(async () => {
    const config = {codec: 'avc1.42401f', width: 320, height: 180, bitrate: 300_000}
    return globalThis.VideoEncoder && (await VideoEncoder.isConfigSupported(config).catch(() => ({}))).supported ? null : 'no'
  }), 20_000) === 'yes'
  if (canShrink) {
    assert.match(await videoSize.innerText(), /^720p,/)
    await bar.waitFor({state: 'detached'})
    await until('the picture', () => staging.locator('video').evaluate(video => video.readyState > 1 || !video.error && navigator.userAgent.includes('Version/')))
    await shot('video')
    const small = await next()
    assert.deepEqual([small.body, small.info.mimetype, small.info.w, small.info.h], ['walk.mp4', 'video/mp4', 180, 320])
    assert.ok(small.bytes.length < 0.8 * walk.length, `${small.bytes.length} of ${walk.length}`)
    assert.ok(small.info.duration > 1900 && small.info.duration < 2200)
    assert.equal(small.bytes.includes(VIDEO_PLACE), false)
    assert.equal(small.bytes.includes('Camera of a test'), false)
    step('a video gets smaller by itself, plays the right way up, and says neither where it was taken nor with what')
  } else {
    const {body, bytes} = await next()
    assert.deepEqual([body, bytes.length, bytes.includes(VIDEO_PLACE)], ['walk.mov', walk.length, false])
    step(`where ${browserName} has no encoder, a video goes as it is, without the place`)
  }

  await pickPhoto()
  await place.check()
  await photoSize.click()
  await shot('list')
  await press(page.getByRole('dialog', {name: 'Size of the photo'}).getByRole('button', {name: /^Smaller/}))
  await until('the choice', async () => /^Smaller/.test(await photoSize.innerText()))
  const small = await next()
  assert.deepEqual(await seen(page, small.bytes), {width: 1536, height: 2048, corners: CORNERS})
  assert.ok(small.bytes.length < high.bytes.length * 0.8, `${small.bytes.length} of ${high.bytes.length}`)
  assert.deepEqual([small.bytes.includes(DATE), small.bytes.includes(PHOTO_PLACE)], [true, true])
  step('a photo can go smaller still, with the place where the chat keeps that')

  await pickPhoto('IMG_1.jpg', high.bytes)
  await staging.getByRole('img', {name: 'IMG_1.jpg'}).waitFor()
  assert.ok((await next()).bytes.equals(high.bytes))
  const screen = await fullOfWords(page)
  assert.ok(screen.length > 500_000, `${screen.length}`)
  await pickPhoto('screen.png', screen, 'image/png')
  const drawing = await next()
  assert.deepEqual([drawing.body, drawing.bytes.length, drawing.info.mimetype], ['screen.png', screen.length, 'image/png'])
  step('one that was made smaller already loses nothing when it’s sent on, and a screenshot with words stays as it is')
  if (!canShrink) return

  const line = page.locator('.unsent.behind')
  const work = act => page.evaluate(act)
  await work(() => Object.assign(window.videoWork, {isHeld: true, fails: 1}))
  await pickVideo()
  await place.waitFor()
  assert.ok(await place.isChecked(), 'the box is there only once it’s known, and right at once')
  await staging.getByLabel('Caption').fill('from our walk')
  await send()
  const sentAt = Date.now()
  await staging.waitFor({state: 'hidden'})
  await line.getByText('Making “walk.mov” smaller, then achat sends it. Keep achat open.').waitFor()
  await page.getByLabel('Message', {exact: true}).fill('it’ll take a moment')
  await untilNextPress(sentAt) // this Send is where the other one was
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await until('what was written meanwhile', () => contents().some(({body}) => body === 'it’ll take a moment'))
  await shot('behind')
  await line.getByRole('button', {name: 'Show'}).click()
  await staging.waitFor()
  await bar.waitFor()
  await shot('behind-shown')
  await page.keyboard.press('Escape')
  await staging.waitFor({state: 'hidden'})
  await line.waitFor()
  assert.equal(await work(() => window.videoWork.begun), 3, 'the second try, without the device’s video chip')
  const late = await next(() => work(() => window.videoWork.letGo()))
  await line.waitFor({state: 'detached'})
  assert.deepEqual([late.filename, late.body, late.bytes.includes(VIDEO_PLACE)], ['walk.mp4', 'from our walk', true])
  step('a long one goes on above the text box, also when the browser broke it off once, holds nothing up, and keeps the place where the chat does')

  await work(() => { window.videoWork.isHeld = true })
  await pickVideo('lost.mov')
  await until('it to begin', () => work(() => window.videoWork.begun === 4))
  await until('achat to hear of the choice', () => gate.heardOf(roomId, 'dev.achat.photo_location').at(-1)?.keep === true)
  await page.reload()
  await until('the conversation', () => page.getByLabel('Message', {exact: true}).count(), 30_000)
  await staging.waitFor()
  await until('the choice to be remembered', () => place.isChecked())
  await place.uncheck()
  const again = await next()
  assert.deepEqual([again.body, again.bytes.includes(VIDEO_PLACE)], ['lost.mp4', false])
  step('one that achat was closed over is there again, and is made smaller then, without the place once the chat doesn’t keep it any more')
}
