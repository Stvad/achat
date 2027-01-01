// Photos get smaller before they're sent, in the size that people choose, and stay the right way up. They say when they were taken, and where only
// if the chat keeps that.
import assert from 'node:assert/strict'
import {exif} from '../../src/chat/photos.testing.ts'
import {chooseFiles, decrypted, openRoom, openSettings, until} from './fixture.mjs'

export const everyFewHours = 'that a photo goes without its place, in any size, has fast tests (attachments.test.ts, placeInFile.test.ts)'

/** As a phone writes it, on its side: 4032 by 3024, with a corner of each colour and noise in between. Shown, red is at the top right. */
const fromCamera = async page => {
  const base64 = await page.evaluate(async () => {
    const [width, height] = [4032, 3024]
    const canvas = Object.assign(document.createElement('canvas'), {width, height})
    const context = canvas.getContext('2d')
    const colours = context.createLinearGradient(0, 0, width, height)
    colours.addColorStop(0, '#79c')
    colours.addColorStop(1, '#253')
    context.fillStyle = colours
    context.fillRect(0, 0, width, height)
    for (let i = 0; i < 60_000; i++) {
      context.fillStyle = `hsl(${i * 7 % 360} 40% ${20 + i % 60}% / .5)`
      context.fillRect(i * 7919 % width, i * 104_729 % height, 3 + i % 40, 2 + i % 9)
    }
    for (const [colour, x, y] of [['#e00', 0, 0], ['#0c0', width - 900, 0], ['#00e', 0, height - 900]]) {
      context.fillStyle = colour
      context.fillRect(x, y, 900, 900)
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
const PLACE = Buffer.from('00000030000000010000003300000001', 'hex')

export const run = async ({page, app, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const photo = await fromCamera(page)
  assert.ok(photo.includes(PLACE) && photo.includes(DATE) && photo.length > 2_000_000, `${photo.length}`)
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const place = staging.getByRole('checkbox', {name: /Include location/})
  const size = staging.getByRole('button', {name: /^Size of the photo: /})
  const pictures = () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(event => event.getContent()).filter(({msgtype}) => msgtype === 'm.image')
  const pick = (name = 'IMG_1.jpeg', buffer = photo, mimeType = 'image/jpeg') => chooseFiles(page, [{name, mimeType, buffer}])
  /** What Bob gets. */
  const sent = async () => {
    const before = pictures().length
    await staging.getByRole('button', {name: 'Send', exact: true}).click()
    const content = await until('Bob to get the photo', () => pictures().length > before && pictures().at(-1), 30_000)
    await staging.waitFor({state: 'hidden'})
    return {...content, bytes: await decrypted(bob, content.file)}
  }
  const choose = async name => {
    await size.click()
    await page.getByRole('dialog', {name: 'Size of the photo'}).getByRole('button', {name}).click()
    await until('the choice', async () => name.test(await size.innerText()))
  }

  await pick()
  await size.waitFor()
  assert.match(await size.innerText(), /^High quality, \d\.\d MB/)
  await shot('sizes')
  const high = await sent()
  assert.deepEqual([high.body, high.info.mimetype, high.info.w, high.info.h, high.info.size], ['IMG_1.jpg', 'image/jpeg', 3024, 4032, high.bytes.length])
  assert.ok(high.bytes.length < 0.8 * photo.length, `${high.bytes.length} of ${photo.length}`)
  assert.deepEqual([high.bytes.includes(DATE), high.bytes.includes(PLACE)], [true, false])
  assert.deepEqual(await seen(page, high.bytes), {width: 3024, height: 4032, corners: CORNERS})
  step('a photo gets smaller by itself with all its pixels, the right way up, and says when but not where it was taken')

  await pick()
  await size.click()
  await shot('list')
  await page.keyboard.press('Escape')
  await place.check()
  await choose(/^Smaller/)
  const small = await sent()
  assert.deepEqual(await seen(page, small.bytes), {width: 1536, height: 2048, corners: CORNERS})
  assert.ok(small.bytes.length < high.bytes.length / 2, `${small.bytes.length} of ${high.bytes.length}`)
  assert.deepEqual([small.bytes.includes(DATE), small.bytes.includes(PLACE)], [true, true])
  await pick()
  await place.waitFor()
  assert.ok(await place.isChecked(), 'the box is there only once it’s known, and right at once')
  await place.uncheck()
  await choose(/^Original/)
  const whole = await sent()
  assert.deepEqual([whole.body, whole.bytes.length, whole.bytes.includes(PLACE)], ['IMG_1.jpeg', photo.length, false])
  step('it can go smaller still or as it is, with the place where the chat keeps that')

  await pick('IMG_1.jpg', high.bytes)
  await staging.getByRole('img', {name: 'IMG_1.jpg'}).waitFor()
  await choose(/^Original/)
  await choose(/^High quality/)
  assert.ok((await sent()).bytes.equals(high.bytes))
  step('one that was made smaller already loses nothing when it’s sent on')

  const screen = await fullOfWords(page)
  assert.ok(screen.length > 500_000, `${screen.length}`)
  await pick('screen.png', screen, 'image/png')
  const drawing = await sent()
  assert.deepEqual([drawing.body, drawing.bytes.length, drawing.info.mimetype], ['screen.png', screen.length, 'image/png'])
  step('a screenshot with words stays as it is')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openSettings(page)
  const setting = page.getByRole('region', {name: 'Photos you send'})
  await setting.evaluate(element => element.scrollIntoView({block: 'center'}))
  await shot('setting')
  await setting.getByRole('radio', {name: /^Smaller/}).check()
  await page.goBack()
  await openRoom(page, /Secret plans/)
  await pick()
  await size.waitFor()
  assert.match(await size.innerText(), /^Smaller, /)
  step('what’s chosen in Settings counts for the next photo')
}
