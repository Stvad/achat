// The message of a large file goes out first, and the file after it. Here: that the browser delivers the file once achat has left the screen or is closed.
// All the rest is in engine-tests/messageFirst.test.ts.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {alwaysTakePictures, chooseFiles, openRoom, until} from './fixture.mjs'

/** The usual one can't deliver in the background. */
export const channel = 'chromium'

export const run = async ({browserName, page, app, gate, bob, roomId, signIn, unlock, step}) => {
  await page.addInitScript(alwaysTakePictures)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const bar = page.getByRole('progressbar', {name: 'Uploading'})
  const got = name => bob.getRoom(roomId).getLiveTimeline().getEvents().find(event => event.getContent().filename === name || event.getContent().body === name)
  const clip = readFileSync(new URL('clip.webm', import.meta.url))
  /** What's after its end is never looked at. Each has its own size, so that none is taken for another. */
  const film = size => Buffer.concat([clip, Buffer.alloc(size - clip.length, 7)])
  const sendFile = async (name, size) => {
    await chooseFiles(page, [{name, mimeType: 'video/webm', buffer: film(size)}])
    await staging.getByRole('button', {name: 'Send', exact: true}).click()
    await staging.waitFor({state: 'hidden'})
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
  const holdDeliveries = begun => {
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
