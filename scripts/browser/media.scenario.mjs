// Pictures and videos: choosing, pasting and dropping them, captions, the space they take, looking at them.
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {chooseFiles, hold, openRoom, pressLong, sky, until, uploadEncrypted} from './fixture.mjs'
import {jpeg as fromParis, png, pngText} from '../../src/chat/photos.testing.ts'

export const everyFewHours = 'that a photo goes without its place, and hidden if it was, has fast tests (attachments.test.ts)'

const decrypted = async (client, {url, key, iv}) => {
  const bytes = await (await fetch(client.mxcUrlToHttp(url, undefined, undefined, undefined, false, true, true), {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})).arrayBuffer()
  const secret = await crypto.subtle.importKey('jwk', key, {name: 'AES-CTR'}, false, ['decrypt'])
  return Buffer.from(await crypto.subtle.decrypt({name: 'AES-CTR', counter: Buffer.from(iv, 'base64'), length: 64}, secret, bytes))
}

/** A noisy picture, so that its file is as large as a real photo's. */
const photo = (page, width, height, hue) => page.evaluate(async ([width, height, hue]) => {
  const canvas = Object.assign(document.createElement('canvas'), {width, height})
  const context = canvas.getContext('2d')
  const sky = context.createLinearGradient(0, 0, width, height)
  sky.addColorStop(0, `hsl(${hue} 80% 75%)`)
  sky.addColorStop(1, `hsl(${hue + 90} 60% 30%)`)
  context.fillStyle = sky
  context.fillRect(0, 0, width, height)
  for (let i = 0; i < 9000; i++) {
    context.fillStyle = `hsl(${hue + Math.random() * 90} 70% 50% / .3)`
    context.fillRect(Math.random() * width, Math.random() * height, 14, 14)
  }
  const bytes = new Uint8Array(await (await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95))).arrayBuffer())
  return btoa(bytes.reduce((text, byte) => text + String.fromCharCode(byte), ''))
}, [width, height, hue]).then(base64 => Buffer.from(base64, 'base64'))

export const run = async ({page, browserName, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const jpeg = (name, buffer) => ({name, mimeType: 'image/jpeg', buffer})
  const [wide, tall] = [await photo(page, 1600, 1200, 200), await photo(page, 900, 1600, 20)]
  assert.ok(wide.length > 200_000)
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const received = type => bob.getRoom(roomId).getLiveTimeline().getEvents().map(e => e.getContent()).filter(content => content.msgtype === type)
  const pictures = page.locator('.message .photo')

  await chooseFiles(page, [jpeg('lake.jpg', wide), jpeg('tower.jpg', tall), {name: 'unwanted.zip', mimeType: 'application/zip', buffer: Buffer.alloc(2_000_000)}])
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Send 3', 'Enter must send, not remove')
  await staging.getByRole('button', {name: 'Remove unwanted.zip'}).click()
  await staging.getByLabel('Caption').fill('by the lake, see https://example.com')
  await shot('staging')
  await staging.getByRole('button', {name: 'Send 2'}).click()
  await staging.waitFor({state: 'hidden'})
  assert.deepEqual(await page.locator('.composer').evaluate(composer => {
    composer.setAttribute('data-settling', '')
    const takesTaps = element => getComputedStyle(element).pointerEvents !== 'none'
    const now = [composer.querySelector('textarea'), composer.querySelector('dialog.staging'), composer.querySelector('dialog.staging textarea'), composer.querySelector(':scope > button')].map(takesTaps)
    composer.removeAttribute('data-settling')
    return now
  }), [true, true, true, false], 'right after a sheet closed, only the controls beside the text box wait')
  const [first, second] = await until('Bob to get both', () => received('m.image').length === 2 && received('m.image'))
  assert.deepEqual([first.info.w, first.info.h, second.info.w, second.info.h], [1600, 1200, 900, 1600])
  assert.ok(first.info['xyz.amorgan.blurhash'] ?? first.info.blurhash)
  assert.deepEqual([first.info.thumbnail_info.w, first.info.thumbnail_info.h, first.info.thumbnail_info.mimetype], [960, 720, 'image/jpeg'])
  assert.ok(first.info.thumbnail_file.key, 'the thumbnail must be encrypted too')
  assert.ok(first.info.thumbnail_info.size < wide.length / 2)
  assert.deepEqual([first.filename ?? first.body, second.filename, second.body], ['lake.jpg', 'tower.jpg', 'by the lake, see https://example.com'])
  await page.getByRole('link', {name: 'https://example.com'}).waitFor()
  step('several pictures go out in order, with size, blurhash, an encrypted thumbnail and a caption')

  const caption = staging.getByLabel('Caption')
  const bobsName = page.getByRole('option', {name: new RegExp(bob.getUserId().slice(1, 4))})
  const tagged = async words => {
    const event = await until('Bob to get it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().msgtype === 'm.file' && e.getContent().body.endsWith(words)))
    assert.deepEqual(event.getContent()['m.mentions']?.user_ids, [bob.getUserId()], 'the server tells whoever is tagged')
  }
  const notes = {name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x')}
  await chooseFiles(page, [jpeg('lake.jpg', wide)])
  await caption.pressSequentially('this is for @')
  await bobsName.waitFor()
  await shot('tagging')
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  await page.getByLabel('Message', {exact: true}).fill('')
  await chooseFiles(page, [notes])
  await caption.pressSequentially('for @')
  await bobsName.click()
  await caption.pressSequentially('by hand')
  assert.match(await caption.inputValue(), /^for @.+ by hand$/)
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.waitFor({state: 'hidden'})
  await tagged('by hand')
  step('someone can be tagged in a caption')

  const letThrough = hold(gate, 'downloadsHeld')
  const {content_uri: url} = await bob.uploadContent(wide, {type: 'image/jpeg', name: 'from bob.jpg'})
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: 'from bob.jpg', url,
    info: {w: 1600, h: 1200, size: wide.length, mimetype: 'image/jpeg', 'xyz.amorgan.blurhash': 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'}})
  const theirs = pictures.nth(2)
  await theirs.waitFor()
  // Quicker than its key, it's opened with the one from the backup, which doesn't say for sure who wrote it. The sign for that has a line of its own.
  await theirs.locator('xpath=ancestor::*[@data-event][1]').getByRole('button', {name: 'About this message'}).waitFor({state: 'detached'})
  const before = await theirs.boundingBox()
  assert.equal(await theirs.locator('img').count(), 0)
  assert.ok(Math.abs(before.width / before.height - 4 / 3) < 0.02)
  await shot('blur')
  letThrough()
  await until('the picture', () => theirs.locator('img').evaluate(image => image.naturalWidth > 0).catch(() => false))
  assert.deepEqual(await theirs.boundingBox(), before)
  assert.ok(await theirs.locator('img').evaluate(image => image.naturalWidth) <= 1600)
  assert.equal(await pictures.nth(0).locator('img').evaluate(image => image.naturalWidth), 960, 'the thumbnail is enough')
  await shot('pictures')
  step('a picture has its space before it’s there')

  await pictures.nth(1).click()
  const viewer = page.locator('.viewer')
  const shown = viewer.locator('.stage img')
  await until('the full picture', () => shown.evaluate(image => image.naturalWidth === 900))
  await viewer.getByText('by the lake').waitFor()
  await shot('viewer')
  const zoom = () => shown.evaluate(image => Number(/scale\((.+?)\)/.exec(image.style.transform)[1]))
  await shown.dblclick()
  assert.equal(await zoom(), 2.5)
  await shot('zoomed')
  await shown.dblclick()
  assert.equal(await zoom(), 1)
  const middle = await viewer.locator('.stage').boundingBox().then(box => [box.x + box.width / 2, box.y + box.height / 2])
  // Playwright has no wheel for a phone's WebKit.
  await shown.dispatchEvent('wheel', {deltaY: -400, clientX: middle[0], clientY: middle[1]})
  await until('the wheel to zoom', async () => await zoom() > 1.5)
  await shown.dblclick()
  await page.mouse.move(...middle)
  await page.mouse.down()
  await page.mouse.move(middle[0] + 120, middle[1], {steps: 4})
  await page.mouse.up()
  await until('the picture before', () => shown.evaluate(image => image.naturalWidth === 1600))
  await page.keyboard.press('ArrowRight')
  await until('the next one', () => shown.evaluate(image => image.naturalWidth === 900))
  assert.equal(await viewer.locator('.trust').count(), 0)
  await fetch(`${bob.baseUrl}/_matrix/client/v3/rooms/${roomId}/send/m.room.message/forged`, {method: 'PUT', headers: {Authorization: `Bearer ${bob.getAccessToken()}`},
    body: JSON.stringify({msgtype: 'm.image', body: 'forged.jpg', url, info: {w: 1600, h: 1200, mimetype: 'image/jpeg'}})})
  await until('a picture in the clear', async () => (await pictures.count()) === 4)
  await page.keyboard.press('ArrowRight')
  await viewer.getByText(/^bob/).waitFor()
  await page.keyboard.press('ArrowRight')
  await viewer.getByText('Not encrypted').waitFor()
  await page.goBack()
  await viewer.waitFor({state: 'detached'})
  step('the viewer zooms, swipes between pictures, warns like the conversation, and closes with the back button')

  await page.getByLabel('Message', {exact: true}).focus()
  const give = (type, target) => page.evaluate(async ([type, target, base64]) => {
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], `${type}.jpg`, {type: 'image/jpeg'}))
    const event = type === 'paste' ? new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true})
      : new DragEvent(type, {dataTransfer: data, bubbles: true, cancelable: true})
    document.querySelector(target).dispatchEvent(event)
    return event.defaultPrevented
  }, [type, target, tall.toString('base64')])
  assert.ok(await give('paste', '.composer textarea'))
  await staging.getByRole('img', {name: 'paste.jpg'}).waitFor()
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  assert.ok(await give('dragover', '.timeline'))
  await page.getByText('Drop to send').waitFor()
  assert.ok(await give('drop', '.timeline'), 'or the browser would leave the app to open it')
  await staging.getByRole('img', {name: 'drop.jpg'}).waitFor()
  await page.keyboard.press('Escape')
  await staging.waitFor({state: 'hidden'})
  assert.equal(await pictures.count(), 4, 'what goes out shows at once')
  await until('Bob to get the one in the clear, too', () => received('m.image').length === 4)
  step('pictures can be pasted and dropped, and nothing goes out without asking')

  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window)
    window.matchMedia = query => (query === '(pointer: coarse)' && sessionStorage.getItem('has-mouse') ? {matches: false} : real(query))
  })
  await page.evaluate(() => sessionStorage.setItem('has-mouse', 'yes'))
  await page.reload()
  await page.getByLabel('Message', {exact: true}).focus()
  assert.ok(await give('paste', '.composer textarea'))
  await staging.getByRole('img', {name: 'paste.jpg'}).waitFor()
  await page.keyboard.type('up on the hill')
  assert.equal(await staging.getByLabel('Caption').inputValue(), 'up on the hill', 'a space may not press “Send”')
  assert.equal(received('m.image').length, 4)
  await page.keyboard.press('Enter')
  await until('Bob to get it', () => received('m.image').some(({body, filename}) => body === 'up on the hill' && filename === 'paste.jpg'))
  await staging.waitFor({state: 'hidden'})
  await chooseFiles(page, [notes])
  await page.keyboard.type('for @')
  await bobsName.waitFor()
  await page.keyboard.press('Escape')
  await bobsName.waitFor({state: 'detached'})
  assert.ok(await staging.isVisible(), 'the first Escape is for the names')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('@')
  await bobsName.waitFor()
  await page.keyboard.press('Enter')
  await page.keyboard.type('by keys')
  await page.keyboard.press('Enter')
  await tagged('by keys')
  await page.evaluate(() => sessionStorage.removeItem('has-mouse'))
  await page.reload()
  step('on a computer, what’s typed after pasting a picture is its caption')

  const place = staging.getByRole('checkbox', {name: /Include location/})
  const sendFromParis = async tick => {
    const name = `paris-${tick}.jpg`
    await chooseFiles(page, [jpeg(name, Buffer.from(fromParis))])
    await place.waitFor()
    if (tick) await place.click()
    await shot(`place-${tick}`)
    await staging.getByRole('button', {name: 'Send', exact: true}).click()
    const {file} = await until(`Bob to get ${name}`, () => received('m.image').find(({body}) => body === name))
    return decrypted(bob, file)
  }
  const without = await sendFromParis(false)
  assert.ok(without.includes('2026:12:25 10:11:12') && !without.equals(Buffer.from(fromParis)), 'only the place goes')
  assert.ok((await sendFromParis(true)).equals(Buffer.from(fromParis)), 'the photo must go as it is when someone wants that')
  await until('achat to hear of the choice', () => gate.heardOf(roomId, 'dev.achat.photo_location').at(-1)?.keep === true)
  await page.reload()
  await chooseFiles(page, [jpeg('later.jpg', Buffer.from(fromParis))])
  await until('the choice to be remembered', () => place.isChecked())
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await chooseFiles(page, [jpeg('later.jpg', Buffer.from(fromParis))])
  await place.click()
  await until('the place to be left out again', async () => !(await place.isChecked()))
  await staging.getByRole('button', {name: 'Cancel'}).click()
  step('a photo goes without the place it was taken, unless this chat keeps it')

  const converted = png(await pngText('compressed', 'XML:com.adobe.xmp', '<x exif:GPSLatitude="48,51.5N" tiff:Make="A"/>'))
  await chooseFiles(page, [{name: 'converted.png', mimeType: 'image/png', buffer: Buffer.from(await converted.arrayBuffer())}])
  await place.waitFor()
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  const {file: sentPng} = await until('Bob to get the PNG', () => received('m.image').find(({body}) => body === 'converted.png'))
  const [{content}] = await png.texts(new Blob([await decrypted(bob, sentPng)]))
  assert.equal(content.replace(/ +/g, ' '), '<x tiff:Make="A"/>')
  step('a PNG goes without a place that is compressed')

  const poster = Buffer.from('8BPS and more')
  const anyway = staging.getByRole('checkbox', {name: /Send anyway/})
  await chooseFiles(page, [{name: 'poster.psd', mimeType: '', buffer: poster}, jpeg('beside.jpg', Buffer.from(fromParis))])
  await anyway.waitFor()
  await place.click()
  await anyway.waitFor({state: 'detached'})
  await staging.getByRole('button', {name: 'Remove beside.jpg'}).click()
  await staging.getByRole('img', {name: 'beside.jpg'}).waitFor({state: 'detached'})
  assert.equal(await place.count(), 1, 'what lets the poster out has to stay in view')
  await place.click()
  await anyway.waitFor()
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  await chooseFiles(page, [{name: 'poster.psd', mimeType: '', buffer: poster}])
  await anyway.waitFor()
  assert.equal(await place.count(), 0, 'one question is enough')
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.getByRole('alert').getByText('First decide about poster.psd').waitFor()
  await shot('may-tell-place')
  await anyway.click()
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  const {file: sentPoster} = await until('Bob to get the poster', () => [...received('m.image'), ...received('m.file')].find(({body}) => body === 'poster.psd'))
  assert.ok((await decrypted(bob, sentPoster)).equals(poster))
  step('a picture that may tell where it was taken, in a way that can’t be taken out, goes only after a yes')

  // Looking through a large video takes a while on a phone.
  await page.evaluate(() => {
    const {arrayBuffer} = Blob.prototype
    const held = new Promise(resolve => { window.goOnReading = resolve })
    Blob.prototype.arrayBuffer = async function () {
      await held
      return arrayBuffer.call(this)
    }
  })
  const hike = {name: 'hike.mp4', mimeType: 'video/mp4', buffer: Buffer.concat([Buffer.from('\0\0\0\x10ftypisom\0\0\0\0', 'latin1'), Buffer.alloc(5e6, 1)])}
  await chooseFiles(page, [hike])
  await staging.getByRole('status').getByText('Checking…').waitFor()
  await shot('checking')
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.getByRole('button', {name: 'Sending…'}).waitFor()
  await shot('checking-to-send')
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  await page.evaluate(() => window.goOnReading())
  const film = join(mkdtempSync(join(tmpdir(), 'achat-')), 'film.mp4')
  writeFileSync(film, '')
  truncateSync(film, 3e9) // it takes no space
  await chooseFiles(page, film)
  await staging.getByRole('alert').getByText(/film.mp4 is too large. This server takes up to \d+ MB/).waitFor()
  await staging.getByText('Checking…').waitFor({state: 'detached'})
  await shot('too-large')
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  rmSync(dirname(film), {recursive: true})
  assert.ok(![...received('m.video'), ...received('m.file')].some(({body}) => /hike|film/.test(body)), 'a cancelled file must not arrive')
  step('while files are looked through, the dialog says so and can be cancelled, and says at once when one is too large')

  const letUpload = hold(gate, 'uploadsHeld')
  await chooseFiles(page, [jpeg('regret.jpg', wide)])
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  const pending = page.locator('.message', {has: page.getByRole('progressbar', {name: 'Uploading'})})
  await pending.waitFor()
  await pending.scrollIntoViewIfNeeded()
  await until('your own picture while it’s on its way', () => pending.locator('img').evaluate(image => image.naturalWidth > 0).catch(() => false))
  await shot('uploading')
  await page.setViewportSize({width: 1200, height: 800})
  await shot('wide')
  await page.setViewportSize({width: 390, height: 844})
  await pending.getByRole('button', {name: 'Cancel'}).click()
  await pending.waitFor({state: 'detached'})
  letUpload()
  // Looking at a picture while it's sent: its address gets the server's id, which the device can't mix up with another's.
  const letSlowGo = hold(gate, 'uploadsHeld')
  await chooseFiles(page, [jpeg('slow.jpg', wide)])
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.waitFor({state: 'hidden'})
  await page.locator('.message').last().getByRole('button', {name: 'Open slow.jpg'}).click()
  await viewer.getByRole('img', {name: 'slow.jpg'}).waitFor()
  await viewer.evaluate(element => { element.dataset.same = 'yes' })
  letSlowGo()
  await until('it to be sent', () => page.locator('.message[data-status=sent]').getByRole('button', {name: 'Open slow.jpg'}).count())
  assert.equal(await viewer.getAttribute('data-same'), 'yes', 'with its zoom and the keyboard’s place')
  await viewer.getByRole('img', {name: 'slow.jpg'}).waitFor()
  await page.goBack()
  await viewer.waitFor({state: 'detached'})
  step('a picture stays open while it’s sent')

  if (browserName !== 'webkit' || process.platform !== 'linux') { // see `leavePreviewsEmpty`
    // The sound of the first begins before its pictures, as in films from some phones. The second has only sound, and says that it's a video.
    await chooseFiles(page, ['scripts/browser/late.webm', 'scripts/browser/sound.webm'])
    await staging.getByText('sound.webm').waitFor()
    await until('a picture of the video that was chosen', () => staging.locator('video').evaluate(video => {
      const context = new OffscreenCanvas(1, 1).getContext('2d')
      context.drawImage(video, 0, 0, 1, 1)
      return video.paused && !video.ended && context.getImageData(0, 0, 1, 1).data[3] > 0
    }))
    await shot('chosen-video')
    await staging.getByRole('button', {name: 'Cancel'}).click()
    await staging.waitFor({state: 'hidden'})
    step('a video that was chosen shows a picture, also if its sound begins first, and its name if there’s nothing to see')
  }
  await chooseFiles(page, 'scripts/browser/clip.webm')
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  const [clip] = await until('the video', () => received('m.video').length === 1 && received('m.video'))
  assert.ok(!received('m.image').some(({body}) => body === 'regret.jpg'), 'a cancelled upload must not arrive')
  assert.deepEqual([clip.info.w, clip.info.h], [320, 240])
  assert.ok(clip.info.duration >= 1900 && clip.info.duration <= 2200, `took ${clip.info.duration}`)
  assert.ok(clip.info.thumbnail_file)
  step('an upload shows how far it is, and can be cancelled')

  const video = page.getByRole('button', {name: 'Play clip.webm'})
  await until('its first frame', () => video.locator('img').evaluate(image => image.naturalWidth > 0).catch(() => false))
  await shot('video')
  await video.click()
  await until('it to play', () => page.locator('video.frame').evaluate(element => element.currentTime > 0.1).catch(() => false))
  step('a video shows its first frame, and plays')

  const HIDDEN = 'page.codeberg.everypizza.msc4193.spoiler'
  await bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.image', body: 'they-marry.png', file: await uploadEncrypted(bob, await sky(page, 120)), [HIDDEN]: true, [`${HIDDEN}.reason`]: 'the end of the film', info: {w: 400, h: 300, mimetype: 'image/png'},
  })
  const cover = page.getByRole('button', {name: 'Show the hidden photo: the end of the film'})
  const sizeOf = async what => (({width, height}) => [width, height])(await what.boundingBox())
  await cover.waitFor()
  const covered = await sizeOf(cover)
  await cover.click()
  const uncovered = page.getByRole('button', {name: 'Open they-marry.png'})
  await until('the photo', () => uncovered.locator('img').evaluate(image => image.naturalWidth > 0).catch(() => false))
  assert.deepEqual(await sizeOf(uncovered), covered, 'nothing moves')
  await (await pressLong(page, uncovered)).getByRole('button', {name: 'Forward'}).click()
  await page.locator('.pick', {hasText: 'Secret plans'}).click()
  await page.getByRole('dialog', {name: 'Send files'}).getByRole('button', {name: 'Send', exact: true}).click()
  const hers = await until('Bob to get it', () => bob.getRoom(roomId).getLiveTimeline().getEvents()
    .filter(event => event.getSender() !== bob.getUserId()).map(event => event.getContent()).find(({body}) => body === 'they-marry.png'))
  assert.equal(hers[HIDDEN], true, 'still hidden')
  step('a hidden photo has its place before it’s shown, and is still hidden for whoever gets it from here')

  // As on a computer whose browser can show PDFs. Most of those in the tests can't, and download what they're given. WebKit on a Mac shows it.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'pdfViewerEnabled', {value: true})
    const real = window.matchMedia
    window.matchMedia = query => (query === '(pointer: coarse)' ? {matches: false} : real.call(window, query))
    const toUrl = URL.createObjectURL
    URL.createObjectURL = blob => {
      window.lastType = blob.type
      return toUrl.call(URL, blob)
    }
  })
  const sendFile = async (name, text, mimetype) => {
    const {content_uri: url} = await bob.uploadContent(Buffer.from(text), {type: 'application/octet-stream', name})
    await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.file', body: name, filename: name, url, info: {mimetype}})
    return page.getByRole('button', {name: `Open ${name}`})
  }
  const plan = '%PDF-1.4 <script>alert(1)</script>'
  const open = await sendFile('plan.pdf', plan, 'text/html')
  await open.waitFor()
  await shot('file-to-open')
  // Listens as soon as there's a tab: a download can be over before the click is.
  const outcome = page.waitForEvent('popup').then(tab => Promise.any([tab.waitForEvent('download'), tab.waitForURL(/^blob:/).then(() => null)]))
  const [given] = await Promise.all([outcome, open.click()])
  assert.equal(await page.evaluate(() => window.lastType), 'application/pdf', 'it’s a PDF to the browser, whatever its sender said')
  if (given) assert.equal(readFileSync(await given.path(), 'utf8'), plan)
  const fake = await sendFile('page.pdf', '<script>alert(1)</script>', 'application/pdf')
  const [closing] = await Promise.all([page.waitForEvent('popup'), fake.click()])
  await page.getByRole('alert').getByText('This isn’t a PDF').waitFor()
  await until('its tab to close', () => closing.isClosed())
  await shot('not-a-pdf')
  step('a PDF opens in a tab of its own, and what only says that it’s one doesn’t')
}
