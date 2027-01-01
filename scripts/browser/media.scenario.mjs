// Pictures and videos: choosing, pasting and dropping them, captions, the space they take, looking at them.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chooseFiles, hold, openRoom, sky, until, untilNextPress, uploadEncrypted} from './fixture.mjs'

export const everyFewHours = 'that a photo goes without its place, and hidden if it was, has fast tests (attachments.test.ts)'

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
  assert.deepEqual([clip.info.w, clip.info.h], [320, 240])
  assert.ok(clip.info.duration >= 1900 && clip.info.duration <= 2200, `took ${clip.info.duration}`)
  assert.ok(clip.info.thumbnail_file)
  step('a video goes out with its size, its length and a picture')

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
  assert.equal(await page.locator('.message').last().locator('img').count(), 0)
  const covered = await sizeOf(cover)
  await cover.click()
  const uncovered = page.getByRole('button', {name: 'Open they-marry.png'})
  await until('the photo', () => uncovered.locator('img').evaluate(image => image.naturalWidth > 0).catch(() => false))
  assert.deepEqual(await sizeOf(uncovered), covered, 'nothing moves')
  step('a hidden photo has its place before it’s shown')

  // From here on as on a computer with a mouse, where no key was pressed yet.
  await page.evaluate(() => {
    delete document.documentElement.dataset.hasKeyboard
    const real = window.matchMedia
    window.matchMedia = query => (query === '(pointer: coarse)' ? {matches: false} : real.call(window, query))
  })
  await page.getByLabel('Message', {exact: true}).focus()
  assert.ok(await give('paste', '.composer textarea'))
  await staging.getByRole('img', {name: 'paste.jpg'}).waitFor()
  await page.keyboard.type('up on the hill')
  assert.equal(await staging.getByLabel('Caption').inputValue(), 'up on the hill', 'a space may not press “Send”')
  assert.ok(!received('m.image').some(({filename}) => filename === 'paste.jpg'))
  await page.keyboard.type(' with @')
  const bobsName = page.getByRole('option', {name: new RegExp(bob.getUserId().slice(1, 4))})
  await bobsName.waitFor()
  await shot('tagging')
  await bobsName.click() // the sheet may not cut the list off
  const pickedAt = Date.now()
  assert.match(await staging.getByLabel('Caption').inputValue(), /^up on the hill with .*bob.* $/)
  await staging.getByLabel('Caption').press('Enter')
  const tagged = await until('Bob to get it', () => received('m.image').find(({filename}) => filename === 'paste.jpg'))
  assert.match(tagged.body, /^up on the hill with /)
  assert.deepEqual(tagged['m.mentions']?.user_ids, [bob.getUserId()])
  await staging.waitFor({state: 'hidden'})
  step('on a computer, what’s typed after pasting a picture is its caption, and somebody can be picked there to tag')

  // As in a browser that can show PDFs. Most of those in the tests can't, and download what they're given. WebKit on a Mac shows it.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'pdfViewerEnabled', {value: true})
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
  await untilNextPress(pickedAt) // the button can come where the name was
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
