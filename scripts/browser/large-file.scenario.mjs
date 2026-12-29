// A large file on its way: how far it is, that an upload which keeps breaking off is named, and that the rest goes once it's given up.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chooseFiles, hold, openRoom, openSettings, signOut, until} from './fixture.mjs'

/** A film's picture always comes, and is white. On GitHub's machines WebKit now and then refuses to play any film, and then achat sends it without
 *  one. This is about uploads: whether real films get theirs is for the scenario `media`. */
const alwaysTakePictures = () => {
  const create = document.createElement.bind(document)
  document.createElement = (kind, ...more) => {
    const element = create(kind, ...more)
    if (kind === 'video') {
      Object.defineProperties(element, {
        src: {set: () => { setTimeout(() => element.dispatchEvent(new Event('loadedmetadata'))) }},
        duration: {value: 2}, videoWidth: {value: 320}, videoHeight: {value: 240},
        play: {value: async () => {}}, requestVideoFrameCallback: {value: act => setTimeout(act)},
      })
    }
    return element
  }
}

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  const accept = dialog => dialog.accept()
  page.on('dialog', accept) // giving something up asks first
  await page.addInitScript(alwaysTakePictures)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const line = page.locator('.unsent')
  const contents = () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(event => event.getContent())
  /** A film, because the engine doesn't say how large one is, and a picture of it goes out first. What's after its end is never looked at. */
  const clip = readFileSync(new URL('clip.webm', import.meta.url))
  const sendFile = async (name, size) => {
    await chooseFiles(page, [{name, mimeType: 'video/webm', buffer: Buffer.concat([clip, Buffer.alloc(size - clip.length)])}])
    await staging.getByRole('button', {name: 'Send', exact: true}).click()
    await staging.waitFor({state: 'hidden'})
  }
  const say = async text => {
    await page.getByLabel('Message', {exact: true}).fill(text)
    await page.getByRole('button', {name: 'Send', exact: true}).click()
  }
  const bar = page.getByRole('progressbar', {name: 'Uploading'})
  const isUpload = ({method, path}) => method === 'POST' && /\/media\/.*upload/.test(path)
  let covers = 0

  // As behind a proxy: all of it is taken at once, and the answer comes only much later.
  const answerLater = () => {
    let answer
    const later = new Promise(resolve => (answer = () => resolve(null)))
    gate.meddle = asked => (isUpload(asked) && asked.body.length > 1e6 ? later : null)
    return () => {
      gate.meddle = null
      answer()
    }
  }
  const answerFirst = answerLater()
  await sendFile('first.webm', 5e6)
  await page.getByText('The server is taking it in', {exact: true}).waitFor()
  assert.equal(await bar.getAttribute('value'), null, 'nobody knows yet how long it takes')
  await shot('taken-in-first')
  answerFirst()
  await until('the first film', () => contents().some(({body}) => body === 'first.webm'), 30_000)
  await bar.waitFor({state: 'detached'})
  await page.evaluate(() => localStorage.setItem('achat.upload-speeds', '[250000]')) // so 5 MB take 20 s
  const answerSecond = answerLater()
  await sendFile('second.webm', 5e6)
  await page.getByText(/^The server is taking it in, about (20|15) s more$/).waitFor()
  const early = await bar.evaluate(({value}) => value)
  await until('the bar to go on by itself', async () => await bar.evaluate(({value}) => value) > early)
  assert.ok(await bar.evaluate(({value}) => value) < 1)
  await shot('taken-in')
  answerSecond()
  await until('the second film', () => contents().some(({body}) => body === 'second.webm'), 30_000)
  await bar.waitFor({state: 'detached'})
  step('while the server takes a file in, the bar goes on, and says about how long it takes')

  gate.uploadsHeldFrom = 1e6 // so its picture goes through
  // The server takes only what fits on the way to it.
  const letGo = hold(gate, 'uploadsHeld')
  await sendFile('film.webm', 46e6)
  await until('the bar to move', async () => {
    const share = await bar.evaluate(({value}) => value)
    return share > 0 && share < 1
  })
  await shot('going')
  letGo()
  await until('the film', () => contents().some(({body}) => body === 'film.webm'), 30_000)
  await bar.waitFor({state: 'detached'})
  step('the bar goes no further than what has gone out')

  gate.meddle = asked => {
    if (!isUpload(asked)) return null
    if (asked.body.length < 1e6) covers++
    return 'cut' // so the film itself never gets its turn
  }
  await sendFile('hike.webm', 46e6)
  await say('did you get it?')
  await line.getByText(/^“hike.webm” wasn’t sent yet: The upload keeps breaking off.*What you wrote after it waits.$/).waitFor({timeout: 60_000})
  assert.equal(contents().some(({body}) => body === 'did you get it?'), false)
  assert.ok(covers >= 3, 'its picture is what failed')
  await shot('stuck')
  await line.getByRole('button', {name: 'Don’t send'}).click()
  await line.waitFor({state: 'detached'})
  await until('what waited', () => contents().some(({body}) => body === 'did you get it?'), 60_000)
  assert.equal(contents().some(({body}) => body === 'hike.webm'), false)
  step('an upload that keeps breaking off is named, and giving it up lets the rest go')

  gate.meddle = null
  const letGoAgain = hold(gate, 'uploadsHeld')
  await sendFile('regret.webm', 46e6)
  await until('it to begin', () => bar.evaluate(({value}) => value > 0))
  await page.getByRole('button', {name: 'Cancel'}).click()
  await page.locator('.message', {hasText: 'regret.webm'}).waitFor({state: 'detached'})
  await say('and now?')
  await until('the next message', () => contents().some(({body}) => body === 'and now?'), 30_000)
  letGoAgain()
  assert.equal(contents().some(({body}) => body === 'regret.webm'), false)
  step('one that’s on its way can be cancelled, and holds nothing up')

  // What a proxy says, not the Matrix server.
  gate.meddle = asked => (isUpload(asked) && asked.body.length > 1e6 ? {status: 413, json: 'too much'} : null)
  await sendFile('huge.webm', 2e6)
  await line.getByText('“huge.webm” wasn’t sent: It’s larger than the server takes.').waitFor({timeout: 30_000})
  await line.getByRole('button', {name: 'Don’t send'}).click()
  await line.waitFor({state: 'detached'})
  gate.meddle = null
  step('a proxy that finds a file too large is understood')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openSettings(page)
  const notes = page.locator('details', {hasText: 'Last uploads'})
  await notes.locator('summary').click()
  await notes.getByText(/46.0 MB, sent after 1 try/).waitFor()
  await notes.getByText(/46.0 MB, cancelled after 1 try/).waitFor()
  await notes.getByText(/2.0 MB, not sent after 1 try/).waitFor()
  await notes.getByText(/answer 413 after/).waitFor()
  await notes.scrollIntoViewIfNeeded()
  await shot('notes')
  await page.goBack()
  page.off('dialog', accept) // signing out answers its own
  await signOut(page)
  assert.deepEqual(await page.evaluate(() => ['achat.uploads', 'achat.upload-speeds'].map(key => localStorage.getItem(key))), [null, null])
  step('Settings lists the last uploads, and signing out forgets them')
}
