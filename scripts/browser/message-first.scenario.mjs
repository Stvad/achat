// The message of a large file goes out first, and the file after it: what friends get, and that it gets there whatever comes between.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {alwaysTakePictures, chooseFiles, menuOf, openRoom, PASSWORD, until} from './fixture.mjs'

/** The usual one can't deliver in the background. */
export const channel = 'chromium'

export const run = async ({browserName, page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  const accept = dialog => dialog.accept()
  page.on('dialog', accept)
  await page.addInitScript(alwaysTakePictures)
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
  const holdDeliveries = (begun = []) => {
    let letGo
    const later = new Promise(resolve => (letGo = () => resolve(null)))
    gate.meddle = asked => {
      if (!isDelivery(asked)) return null
      begun.push(asked)
      return later
    }
    return () => {
      gate.meddle = null
      letGo()
    }
  }

  const letGo = holdDeliveries()
  await sendFile('film.webm', 3e6)
  await say('look at that')
  await until('the message, and what was written after it', () => got('film.webm') && got('look at that'), 20_000)
  // Only Chromium goes on by itself.
  await page.getByText(browserName === 'chromium' ? /^Still on its way(, .*)?\.$/ : /^Still on its way.*\. Keep achat on the screen\.$/).waitFor()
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
  await until('its message', () => got('lost.webm'))
  const first = got('lost.webm').getId()
  gate.meddle = null
  await page.reload()
  await page.getByRole('link', {name: 'Back to rooms'}).click({timeout: 30_000})
  await page.getByText('“lost.webm” in “Secret plans” didn’t get through, so nobody can open it.').waitFor({timeout: 30_000})
  await shot('lost-somewhere')
  await page.getByRole('link', {name: 'Show', exact: true}).click()
  await line.getByRole('button', {name: 'Send again'}).click({timeout: 30_000})
  await line.waitFor({state: 'detached'})
  await until('it anew, and the first one gone', () => got('lost.webm') && got('lost.webm').getId() !== first && events().find(event => event.getId() === first)?.isRedacted(), 20_000)
  assert.ok((await fetched('lost.webm')).equals(film(3.2e6)))
  step('one that the server refuses is named, also after a restart, and can be sent again')

  const ofDeleted = []
  const letGoDeleted = holdDeliveries(ofDeleted)
  await sendFile('regret.webm', 3.4e6)
  await until('it to begin', () => got('regret.webm') && ofDeleted.length)
  await bar.waitFor()
  await (await menuOf(page, 'Still on its way')).getByRole('button', {name: 'Delete for everyone'}).click()
  await ofDeleted[0].ended
  await until('it to be gone', () => !got('regret.webm'))
  await bar.waitFor({state: 'detached'})
  letGoDeleted()
  assert.equal(ofDeleted.length, 1)
  step('deleting the message ends the delivery')

  // As a friend: a film of Bob's whose file isn't there yet.
  let isThere = false
  gate.meddle = async ({path, method}) => {
    if (method !== 'GET' || !/\/download\//.test(path) || path.includes('/none') || isThere) return null
    // The server waits for the file, unless it's asked not to.
    if (!path.includes('timeout_ms=0')) await until('his file', () => isThere, 20_000).catch(() => {})
    return isThere ? null : {status: 504}
  }
  const {file, info} = got('film.webm').getContent()
  const {content_uri: again} = await (await fetch(`${gate.url}/_matrix/media/v3/upload`, {method: 'POST', ...asBob, body: await (await fetch(bob.mxcUrlToHttp(file.url, undefined, undefined, undefined, false, true, true), asBob)).arrayBuffer().catch(() => null)})).json()
  await bob.sendMessage(roomId, {msgtype: 'm.video', body: 'his.webm', filename: 'his.webm', file: {...file, url: again}, info: {w: 320, h: 240, mimetype: 'video/webm', size: info.size}})
  await page.getByRole('button', {name: 'Play his.webm'}).click()
  await page.getByText('Still on its way').waitFor({timeout: 5000})
  await page.getByText('It opens by itself once it’s here').waitFor()
  await shot('his')
  isThere = true
  await page.locator('video.frame').or(page.getByText('This video can’t be played here.')).waitFor({timeout: 30_000}) // WebKit can't play what's after the film's end
  step('a friend’s video that’s still on its way says so, and opens by itself once it’s there')

  // The server gives two addresses, and no more until those are used. The others go as they would without.
  const written = ['1.webm', 'one', '2.webm', '3.webm', 'two', '4.webm', 'three']
  let addresses = 0
  gate.meddle = ({method, path}) => (method === 'POST' && /\/media\/v1\/create$/.test(path) && ++addresses > 2 ? {status: 429, json: {errcode: 'M_LIMIT_EXCEEDED', error: 'Too many'}} : null)
  for (const [i, what] of written.entries()) await (what.endsWith('.webm') ? sendFile(what, 2e6 + i * 1000) : say(what))
  await until('all of them', () => written.every(got), 60_000)
  const names = events().map(event => event.getContent().filename ?? event.getContent().body)
  assert.deepEqual(names.filter(name => written.includes(name)), written)
  // Not one for each: achat doesn't ask if it takes too long to find out who is in the room. Then the file goes before its message.
  assert.ok(addresses > 2, 'one of them was refused an address')
  gate.meddle = null
  step('they come in the order they were written, whether the server gave an address or not')

  // As a bridge, which gets a file from here at once. It has no part in this except that it's there, on another server.
  const {user_id: bridgeId, access_token: asBridge} = await (await fetch(`${gate.url}/_matrix/client/v3/register`, {method: 'POST', body: JSON.stringify({username: `bridge-${Date.now()}`, password: PASSWORD, auth: {type: 'm.login.dummy'}})})).json()
  gate.renamed.push([bridgeId, '@bridge:elsewhere.example'])
  await bob.invite(roomId, bridgeId)
  const go = way => fetch(`${gate.url}/_matrix/client/v3/${way}`, {method: 'POST', headers: {Authorization: `Bearer ${asBridge}`}, body: '{}'})
  await go(`join/${encodeURIComponent(roomId)}`)
  await page.getByText(/bridge-.*joined/).waitFor()
  const early = []
  gate.meddle = ({method, path}) => {
    if (/\/media\/v1\/create$/.test(path) || (method === 'PUT' && /\/upload\//.test(path))) early.push(path)
    return null
  }
  await sendFile('whole.webm', 3.5e6)
  await until('it', () => got('whole.webm'), 30_000)
  assert.ok((await fetched('whole.webm')).equals(film(3.5e6)), 'at once')
  assert.deepEqual(early, [])
  gate.meddle = null
  await go(`rooms/${encodeURIComponent(roomId)}/leave`)
  await page.getByText(/bridge-.*left/).waitFor()
  gate.renamed.length = 0
  step('with somebody on another server there, the file goes first, as ever')

  if (browserName === 'chromium') {
    // Tests' pages always count as being on the screen, so this one says that it isn't.
    const show = state => page.evaluate(state => {
      Object.defineProperty(document, 'visibilityState', {value: state, configurable: true})
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
    const both = []
    const letGoFrozen = holdDeliveries(both)
    await sendFile('frozen.webm', 3.6e6)
    await until('the page to begin', () => got('frozen.webm') && both.length === 1)
    await show('hidden')
    await until('the browser to take it', () => both.length === 2)
    await both[0].ended // the page's own
    // As a phone does it, and more strictly: all that runs of achat stands still, the page and its workers. Only this test's own browser has these.
    const browser = await page.context().browser().newBrowserCDPSession()
    const {processInfo} = await browser.send('SystemInfo.getProcessInfo')
    const own = processInfo.filter(({type}) => type === 'renderer').map(({id}) => id)
    assert.ok(own.length)
    const signal = what => own.forEach(id => { try { process.kill(id, what) } catch { /* it has ended */ } })
    signal('SIGSTOP')
    try {
      letGoFrozen()
      await until('the file, with achat frozen', () => fetched('frozen.webm'), 20_000)
      assert.ok((await fetched('frozen.webm')).equals(film(3.6e6)))
    } finally {
      signal('SIGCONT')
    }
    await show('visible')
    await bar.waitFor({state: 'detached'})
    assert.equal(both.length, 2, 'nobody sent it once more')
    step('the browser goes on alone once achat has left the screen, also while the page is frozen')
  }

  const begun = []
  const letGoLast = holdDeliveries(begun)
  await sendFile('last.webm', 3.3e6)
  await until('its message', () => got('last.webm'), 20_000)
  await until('it to begin', () => begun.length)
  await page.close()
  await begun[0].ended // what the page sent itself is cut off
  letGoLast()
  await until('the file, with achat closed', () => fetched('last.webm'), 9000)
  assert.ok((await fetched('last.webm')).equals(film(3.3e6)))
  step('one that achat is closed over is delivered nevertheless')
}
