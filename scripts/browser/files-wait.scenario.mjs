// Files and voice messages sent without a connection, also after a start without one, and one that the server refuses later.
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, truncateSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {chooseFiles, hold, menuOf, openRoom, signOut, until} from './fixture.mjs'
import {jpeg as fromParis} from '../../src/chat/photos.testing.ts'
export {prepare} from './voice-recording.scenario.mjs'

const decrypted = async (client, {url, key, iv}) => {
  const bytes = await (await fetch(client.mxcUrlToHttp(url, undefined, undefined, undefined, false, true, true), {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})).arrayBuffer()
  const secret = await crypto.subtle.importKey('jwk', key, {name: 'AES-CTR'}, false, ['decrypt'])
  return Buffer.from(await crypto.subtle.decrypt({name: 'AES-CTR', counter: Buffer.from(iv, 'base64'), length: 64}, secret, bytes))
}

export const run = async ({page, app, context, gate, problems, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const row = page.getByRole('link', {name: /Secret plans/})
  const line = page.locator('.unsent')
  const message = text => page.locator('.message', {hasText: text})
  const contents = () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(event => event.getContent())
  const arrived = text => contents().filter(({body}) => body === text).length
  const say = async text => {
    await box.fill(text)
    await page.getByRole('button', {name: 'Send', exact: true}).click()
  }
  const sendFile = async (name, buffer, caption = '') => {
    await chooseFiles(page, [{name, mimeType: name.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream', buffer}])
    await staging.getByLabel('Caption').fill(caption)
    await staging.getByRole('button', {name: 'Send', exact: true}).click()
    await staging.waitFor({state: 'hidden'})
  }
  const restart = async () => {
    await page.goto(`${app}/#/`)
    await page.reload()
    await row.waitFor()
    await openRoom(page, /Secret plans/)
  }
  const keptLimit = () => page.evaluate(async () => (await caches.has('achat-upload-limit')) && !!(await (await caches.open('achat-upload-limit')).keys()).length)
  await until('achat and the server’s limit to be kept', async () => await page.evaluate(async () => !!(await (await caches.open('achat-shell-v1')).match('/'))) && await keptLimit(), 30_000)

  await context.setOffline(true)
  await restart()
  await chooseFiles(page, [{name: 'paris.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(fromParis)}])
  await staging.getByRole('checkbox', {name: /Include location/}).waitFor() // that's asked before, not after
  await staging.getByLabel('Caption').fill('from the tower')
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.waitFor({state: 'hidden'})
  await say('and after it')
  const bar = page.getByRole('group', {name: 'Voice message'})
  const canRecord = await page.evaluate(() => !!globalThis.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus'))
  if (canRecord) {
    await until('the microphone to take taps again after sending', async () => {
      await page.getByRole('button', {name: 'Record a voice message'}).click()
      return bar.count()
    })
    await until('two seconds', async () => (await bar.getByRole('timer').innerText().catch(() => '')) >= '0:02')
    await page.getByRole('button', {name: 'Send voice message'}).click()
    await bar.waitFor({state: 'detached'})
  }
  await message('from the tower').getByText('Not sent yet. Trying again…').waitFor()
  await message('and after it').getByText('Sending…').waitFor()
  assert.equal(await line.count(), 0, 'nothing was refused')
  await shot('waiting')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await row.getByText('Not sent yet:').waitFor()
  await shot('waiting-in-list')
  await restart()
  await message('from the tower').waitFor()
  await context.setOffline(false)
  await until('all of it', () => arrived('from the tower') && arrived('and after it') && (!canRecord || contents().some(({msgtype}) => msgtype === 'm.audio')), 60_000)
  const said = contents().filter(({body, msgtype}) => body === 'from the tower' || body === 'and after it' || msgtype === 'm.audio').map(({msgtype}) => msgtype)
  assert.deepEqual(said, ['m.image', 'm.text', ...canRecord ? ['m.audio'] : []], 'each once, in order')
  const photo = await decrypted(bob, contents().find(({body}) => body === 'from the tower').file)
  assert.ok(photo.includes('2026:12:25 10:11:12') && !photo.equals(Buffer.from(fromParis)), 'without the place')
  assert.equal(await staging.isVisible(), false, 'it must not be offered again')
  step('after a start without a connection, files and voice messages wait, and go out once, in order')

  // A connection that lets nothing through. After a restart, the engine has to ask how large a file may be.
  const letGo = hold(gate, 'configHeld')
  await restart()
  const film = join(mkdtempSync(join(tmpdir(), 'achat-')), 'film.mp4')
  writeFileSync(film, '')
  truncateSync(film, 3e9) // it takes no space
  await chooseFiles(page, film)
  await staging.getByText(/film.mp4 is too large. This server takes up to \d+ MB/).waitFor() // which it can only know from before
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  rmSync(dirname(film), {recursive: true})
  await sendFile('small.bin', Buffer.alloc(1000, 1))
  await until('the small one', () => arrived('small.bin'), 30_000)
  letGo()
  step('with a connection that hangs, achat goes by what the server said before')

  await context.setOffline(true)
  await sendFile('regret.bin', Buffer.alloc(1000, 1))
  await say('not held up')
  await message('not held up').waitFor() // it moves the file's "Cancel" up
  await message('regret.bin').getByText('Not sent yet. Trying again…').waitFor() // from then on it asks
  page.once('dialog', dialog => dialog.accept())
  await message('regret.bin').getByRole('button', {name: 'Cancel'}).click()
  await message('regret.bin').waitFor({state: 'detached'})
  await context.setOffline(false)
  await until('the text', () => arrived('not held up'), 60_000)
  assert.equal(arrived('regret.bin'), 0)
  step('one that waits can be taken out, and what was written after it goes on')

  gate.givesNoAddresses = true // or its message would be out before the file: message-first has that
  await context.setOffline(true)
  await sendFile('hike.bin', Buffer.alloc(3e6, 1))
  await say('look at this')
  // Meanwhile the server takes less than it said.
  gate.meddle = ({method, path}) => (method === 'POST' && /\/media\/.*upload/.test(path) ? {status: 413, json: {errcode: 'M_TOO_LARGE', error: 'Too large'}} : null)
  await context.setOffline(false)
  await line.getByText('“hike.bin” wasn’t sent: It’s larger than the server takes. What you wrote after it waits.').waitFor({timeout: 60_000})
  await message('hike.bin').getByRole('button', {name: /^Not sent/}).waitFor()
  assert.equal(arrived('look at this'), 0)
  await shot('refused')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await row.getByText('Not sent: hike.bin').waitFor()
  await shot('refused-in-list')
  await page.reload()
  await row.getByText('Not sent: You: look at this', {exact: true}).waitFor({timeout: 15_000}) // which waits behind the refused one
  await openRoom(page, /Secret plans/)
  page.once('dialog', dialog => dialog.accept())
  await line.getByRole('button', {name: 'Don’t send'}).click()
  await line.waitFor({state: 'detached'})
  await until('the text', () => arrived('look at this'), 60_000)
  assert.deepEqual([arrived('hike.bin'), arrived('look at this')], [0, 1])

  // The engine numbers the messages of a room and of a thread each from the start, so one can be taken for another.
  await page.locator('.message', {hasText: 'written before achat existed'}).waitFor()
  await (await menuOf(page, 'written before achat existed')).getByRole('button', {name: 'Reply in a thread'}).click()
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  await thread.waitFor()
  await chooseFiles(thread, [{name: 'map.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(1000, 1)}])
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await staging.waitFor({state: 'hidden'})
  await line.getByText('“map.bin” wasn’t sent: It’s larger').waitFor({timeout: 30_000})
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
  for (const text of ['the first behind it', 'the second behind it']) await say(text)
  await line.getByText('“map.bin” wasn’t sent in a thread: It’s larger than the server takes. What you wrote after it waits.').waitFor()
  page.once('dialog', dialog => dialog.accept())
  await line.getByRole('button', {name: 'Don’t send'}).click()
  await line.waitFor({state: 'detached'})
  await until('all that waited', () => arrived('the first behind it') && arrived('the second behind it'), 30_000)
  gate.meddle = null
  step('one that the server refuses later is named above the text box and in the room list, and giving it up lets the rest go')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await signOut(page)
  assert.equal(await keptLimit(), false)
  step('signing out forgets what the server takes')

  // Without a connection achat can't load what turns voice messages into text, and says so in the console.
  const others = problems.splice(0).filter(problem => !/\/assets\/|dynamically imported module|transcribe/.test(problem))
  assert.deepEqual(others, [])
}
