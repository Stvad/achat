// The message of a large file goes out first, and the file after it: what friends get, and that it gets there whatever comes between.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chooseFiles, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  const accept = dialog => dialog.accept()
  page.on('dialog', accept)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const bar = page.getByRole('progressbar', {name: 'Uploading'})
  const line = page.locator('.unsent')
  const events = () => bob.getRoom(roomId).getLiveTimeline().getEvents()
  const got = name => events().find(event => event.getContent().filename === name || event.getContent().body === name)
  const clip = readFileSync(new URL('clip.webm', import.meta.url))
  /** What's after its end is never looked at. Each has its own size, so that none is taken for another. */
  const film = size => Buffer.concat([clip, Buffer.alloc(size - clip.length, 7)])
  const sendFile = async (name, size) => {
    await chooseFiles(page, [{name, mimeType: 'video/webm', buffer: film(size)}])
    await staging.getByRole('button', {name: 'Send', exact: true}).click()
    await staging.waitFor({state: 'hidden'})
  }
  const say = async text => {
    await page.getByLabel('Message', {exact: true}).fill(text)
    await page.getByRole('button', {name: 'Send', exact: true}).click()
  }
  const asBob = {headers: {Authorization: `Bearer ${bob.getAccessToken()}`}}
  /** What Bob's app gets, decrypted. Null while it isn't there. */
  const fetched = async name => {
    const {url, key, iv} = got(name).getContent().file
    const answer = await fetch(`${bob.mxcUrlToHttp(url, undefined, undefined, undefined, false, true, true)}&timeout_ms=100`, asBob)
    if (!answer.ok) return null
    const secret = await crypto.subtle.importKey('jwk', key, {name: 'AES-CTR'}, false, ['decrypt'])
    return Buffer.from(await crypto.subtle.decrypt({name: 'AES-CTR', counter: Buffer.from(iv, 'base64'), length: 64}, secret, await answer.arrayBuffer()))
  }
  const isDelivery = ({method, path}) => method === 'PUT' && /\/media\/v3\/upload\//.test(path)
  /** All of the file is taken at once, and then nothing happens until the test says so. */
  const holdDeliveries = () => {
    let letGo
    const later = new Promise(resolve => (letGo = () => resolve(null)))
    gate.meddle = asked => (isDelivery(asked) ? later : null)
    return () => {
      gate.meddle = null
      letGo()
    }
  }

  const letGo = holdDeliveries()
  await sendFile('film.webm', 3e6)
  await say('look at that')
  await until('the message, and what was written after it', () => got('film.webm') && got('look at that'), 20_000)
  await page.getByText(/^Still on its way.*Keep achat open\.$/).waitFor()
  assert.equal(await fetched('film.webm'), null)
  assert.ok(got('film.webm').getContent().info.thumbnail_file, 'with its picture')
  await shot('on-its-way')
  letGo()
  await bar.waitFor({state: 'detached'})
  assert.ok((await fetched('film.webm')).equals(film(3e6)))
  step('the message is out at once, with its picture, and the file comes after it')

  const letGoLate = holdDeliveries()
  await sendFile('hike.webm', 3.1e6)
  await until('its message', () => got('hike.webm'), 20_000)
  await page.reload()
  letGoLate()
  await page.getByLabel('Message', {exact: true}).waitFor()
  await until('the file', () => fetched('hike.webm'), 30_000)
  assert.ok((await fetched('hike.webm')).equals(film(3.1e6)))
  await bar.waitFor({state: 'detached'})
  step('one that achat was closed over is delivered the next time')

  gate.meddle = asked => (isDelivery(asked) ? {status: 403, json: {errcode: 'M_FORBIDDEN', error: 'No'}} : null)
  await sendFile('lost.webm', 3.2e6)
  await line.getByText('“lost.webm” didn’t get through, so nobody can open it: The server didn’t take it (error 403).').waitFor({timeout: 30_000})
  await shot('lost')
  const [first] = [got('lost.webm').getId()]
  gate.meddle = null
  await page.reload()
  await line.getByRole('button', {name: 'Send again'}).click({timeout: 30_000})
  await line.waitFor({state: 'detached'})
  await until('it anew, and the first one gone', () => got('lost.webm') && got('lost.webm').getId() !== first && events().find(event => event.getId() === first)?.isRedacted(), 20_000)
  assert.ok((await fetched('lost.webm')).equals(film(3.2e6)))
  step('one that the server refuses is named, also after a restart, and can be sent again')

  // As a friend: a film of Bob's whose file isn't there yet.
  let isThere = false
  gate.meddle = ({path, method}) => (method === 'GET' && /\/download\//.test(path) && !isThere ? {status: 504, json: {errcode: 'M_NOT_YET_UPLOADED', error: 'Media has not been uploaded yet'}} : null)
  const {file, info} = got('film.webm').getContent()
  const {content_uri: again} = await (await fetch(`${gate.url}/_matrix/media/v3/upload`, {method: 'POST', ...asBob, body: await (await fetch(bob.mxcUrlToHttp(file.url, undefined, undefined, undefined, false, true, true), asBob)).arrayBuffer().catch(() => null)})).json()
  await bob.sendMessage(roomId, {msgtype: 'm.video', body: 'his.webm', filename: 'his.webm', file: {...file, url: again}, info: {w: 320, h: 240, mimetype: 'video/webm', size: info.size}})
  await page.getByRole('button', {name: 'Play his.webm'}).click()
  await page.getByText('Still on its way').waitFor()
  await shot('his')
  isThere = true
  await page.locator('video.frame').waitFor({timeout: 30_000})
  step('a friend’s video that’s still on its way says so, and opens by itself once it’s there')
  page.off('dialog', accept)
}
