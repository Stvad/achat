// What someone wrote, picked or recorded is still there after achat closed: in a browser's own storage, once for each kind and each way that achat can end.
// What comes back into which text box or form is in src/app/composers.test.ts, src/features/media/staging.test.ts and src/features/halfFilled.test.tsx.
import assert from 'node:assert/strict'
import {chooseFiles, eventsIn, menuOf, openRoom, PASSWORD, post, signOut, until} from './fixture.mjs'

export const everyFewHours = 'that text is there after a restart has fast tests (composers.test.ts), and so do files (drafts.test.ts)'

export {prepare} from './voice-recording.scenario.mjs'

export const run = async ({page: first, context, app, homeserver, gate, me, bob, roomId, signIn, unlock, step, shot: take}) => {
  let page = first
  const shot = label => take(label, page)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = () => page.getByLabel('Message', {exact: true})
  const mode = () => page.locator('.composer .mode')
  const staging = () => page.getByRole('dialog', {name: 'Send files'})
  const events = () => bob.getRoom(roomId).getLiveTimeline().getEvents()
  const written = text => until(`“${text}” to be in the box`, async () => await box().inputValue().catch(() => '') === text)
  const send = () => page.getByRole('button', {name: 'Send', exact: true}).click()
  /** It takes a moment to be on the device, which nothing on the screen shows. */
  const kept = count => until(`${count} to be kept`, () => page.evaluate(count => new Promise(resolve => {
    indexedDB.open('achat-drafts').onsuccess = ({target: {result: database}}) => {
      database.transaction('pieces').objectStore('pieces').count().onsuccess = ({target}) => { database.close(); resolve(target.result === count) }
    }
  }), count))
  await bob.sendTextMessage(roomId, 'are you coming?')
  await box().fill('my old words')
  await send()
  await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: 'my old words'}).count())

  await (await menuOf(page, 'are you coming?')).getByRole('button', {name: 'Reply', exact: true}).click()
  await box().fill('yes, and I’ll bring')
  await page.reload()
  await written('yes, and I’ll bring')
  await mode().getByText('are you coming?').waitFor()
  await shot('reply-again')
  await box().fill('yes, and I’ll bring cake')
  await send()
  const {event_id: asked} = events().find(event => event.getContent().body === 'are you coming?').event
  const reply = await until('the reply', () => events().find(event => event.getContent().body === 'yes, and I’ll bring cake'))
  assert.equal(reply.getContent()['m.relates_to']['m.in_reply_to'].event_id, asked)
  await page.locator('.message[data-status=sent]', {hasText: 'bring cake'}).waitFor()
  step('after a reload, a reply is still there with what it answers')

  await box().fill('my draft')
  await (await menuOf(page, 'my old words')).getByRole('button', {name: 'Edit'}).click()
  await box().fill('my new words')
  // As when the phone ends the app: nothing in the page gets to run.
  const next = await context.newPage()
  await page.close({runBeforeUnload: false})
  page = next
  await page.goto(app)
  const row = page.getByRole('link', {name: /Secret plans/})
  await row.getByText('my new words').waitFor()
  await shot('draft-in-list', page)
  await row.click()
  await written('my new words')
  await mode().getByText('Editing your message').waitFor()
  await send()
  await until('the change', () => events().some(event => event.replacingEvent()?.getContent()['m.new_content'].body === 'my new words'))
  await written('my draft')
  step('after achat was ended, a change to a message is still there, and so is the draft beside it')

  const files = ['a.txt', 'b.txt'].map(name => ({name, mimeType: 'text/plain', buffer: Buffer.from(`this is ${name}`)}))
  await chooseFiles(page, files)
  await staging().getByLabel('Caption').fill('the list')
  await kept(2)
  await page.goto(`${app}/#/`)
  await page.reload()
  await row.getByText('Draft', {exact: true}).waitFor()
  await row.click()
  await staging().getByText('b.txt').waitFor()
  assert.equal(await staging().getByLabel('Caption').inputValue(), 'the list')
  await shot('files-again', page)
  await staging().getByRole('button', {name: 'Send 2'}).click()
  await until('both files', () => events().filter(event => event.getContent().msgtype === 'm.file').length === 2)
  await staging().waitFor({state: 'hidden'})
  await written('')
  assert.deepEqual(events().map(event => event.getContent()).filter(({msgtype}) => msgtype === 'm.file').map(({body}) => body), ['a.txt', 'the list'])
  step('files that were picked are still there, with their caption')

  await chooseFiles(page, {...files[0], name: 'sent.txt'})
  await kept(1)
  // achat ends as soon as the file is gone from the screen, while the storage is still busy with something else.
  await Promise.all([page.waitForEvent('load'), page.evaluate(async () => {
    const {result: database} = await new Promise(resolve => { indexedDB.open('achat-drafts').onsuccess = ({target}) => resolve(target) })
    const store = database.transaction('pieces', 'readwrite').objectStore('pieces')
    const goOn = () => { store.count().onsuccess = goOn }
    goOn()
    const {close} = HTMLDialogElement.prototype
    HTMLDialogElement.prototype.close = function () {
      close.call(this)
      location.reload()
    }
    ;[...document.querySelectorAll('dialog.staging button')].find(({textContent}) => textContent === 'Send').click()
  }).catch(error => { if (!/context was destroyed/.test(error.message)) throw error })]) // the new page can be there before its answer
  await box().waitFor()
  await kept(0)
  // Shown in the order they were picked, so by now the one before would be there too.
  await chooseFiles(page, files[1])
  await staging().getByText('b.txt').waitFor()
  assert.equal(await staging().getByText('sent.txt').count(), 0, 'it must not come back')
  await staging().getByRole('button', {name: 'Cancel'}).click()
  await staging().waitFor({state: 'hidden'})
  await until('the one that was sent', () => events().some(event => event.getContent().body === 'sent.txt'))
  await until('nothing to be left to delete', () => page.evaluate(() => !Object.keys(localStorage).some(key => key.startsWith('achat.dropped'))))
  step('a file that was sent never comes back, even when achat ends before it’s deleted')

  if (await page.evaluate(() => globalThis.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus'))) {
    await box().fill('')
    const bar = page.getByRole('group', {name: 'Voice message'})
    await page.getByRole('button', {name: 'Record a voice message'}).click()
    await until('three seconds', async () => (await bar.getByRole('timer').innerText().catch(() => '')) >= '0:03')
    await page.reload()
    await bar.getByRole('button', {name: 'Play'}).waitFor()
    await shot('recording-again', page)
    await bar.getByRole('button', {name: 'Play'}).click()
    await bar.getByRole('button', {name: 'Pause'}).waitFor()
    await page.getByRole('button', {name: 'Send voice message'}).click()
    const voice = await until('the voice message', () => events().find(event => event.getContent().msgtype === 'm.audio'))
    const {duration} = voice.getContent()['org.matrix.msc1767.audio']
    assert.ok(duration >= 1500 && duration < 6000, `kept ${duration} ms`)
    await bar.waitFor({state: 'detached'})
    step('a recording that was cut off is there up to about the last second')
  } else step('this build can’t record, so recordings aren’t tested here')
  await box().fill('my draft')

  const unkept = () => page.getByText('What you’re writing isn’t kept on this device')
  await page.evaluate(() => {
    for (let more = 'x'.repeat(2 ** 24); more; ) {
      try {
        localStorage.setItem('filler', (localStorage.getItem('filler') ?? '') + more)
      } catch {
        more = more.slice(0, Math.floor(more.length / 2))
      }
    }
  })
  assert.equal(await unkept().count(), 0, 'what was there is still kept')
  await box().fill('my longer draft')
  await unkept().waitFor()
  await shot('text-not-kept', page)
  await box().fill('my words')
  await unkept().waitFor({state: 'detached'})
  await page.reload()
  await written('my words')
  await page.evaluate(() => localStorage.removeItem('filler'))
  await box().fill('my draft')
  step('on a device that is full, text says that it isn’t kept, until it is')

  const inThread = () => page.getByLabel('Reply in the thread', {exact: true})
  await (await menuOf(page, 'bring cake')).getByRole('button', {name: 'Reply in a thread'}).click()
  await inThread().fill('I can bring plates')
  await chooseFiles(page, files[0])
  await kept(1)
  await page.reload()
  await staging().getByRole('button', {name: 'Send'}).click()
  await staging().waitFor({state: 'hidden'})
  const answer = await until('the answer', () => eventsIn(bob, roomId).find(event => event.getContent().body === 'I can bring plates'))
  assert.equal(answer.getWireContent()['m.relates_to'].rel_type, 'm.thread')
  assert.equal(answer.getContent().filename, 'a.txt', 'the words that were in the thread’s text box go with the file')
  await kept(0)
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
  await written('my draft')
  step('a file that waited in a thread goes out there, and the room keeps what’s written in it')

  const second = await context.newPage()
  await second.goto(app)
  await second.getByRole('button', {name: 'Use it here'}).click()
  await second.getByRole('link', {name: /Secret plans/}).click()
  await until('the draft in the other tab', async () => await second.getByLabel('Message', {exact: true}).inputValue() === 'my draft')
  await second.getByLabel('Message', {exact: true}).fill('my longer draft')
  await second.close()
  await page.getByRole('button', {name: 'Check again'}).click()
  await written('my longer draft')
  step('a draft goes along to another tab and back')

  await page.goto(`${app}/#/`)
  assert.equal((await post(`${homeserver}/_matrix/client/v3/logout`, gate.token)).status, 200)
  await page.getByRole('button', {name: 'Sign in again'}).click()
  await page.getByLabel('Server', {exact: true}).fill(gate.url)
  await page.getByRole('button', {name: 'Continue'}).click()
  await page.getByLabel('Username').fill(me)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', {name: 'Sign in'}).click()
  await page.getByRole('link', {name: /Secret plans/}).click()
  await written('my longer draft')
  step('after the server signed this device out, the draft is there on signing in again')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  assert.match(await signOut(page), /haven’t sent is deleted too/)
  assert.deepEqual(await page.evaluate(async () => [Object.keys(localStorage).filter(key => /^achat\.dr(aft|opped)/.test(key)), (await indexedDB.databases()).filter(({name}) => name === 'achat-drafts')]), [[], []])
  step('signing out says that it deletes drafts, and does')
}
