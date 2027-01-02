// One stored login with two engines in turns. Run by `pnpm test:stored-login`, which builds achat with each of them.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chooseFiles, deviceIdOf, openRoom, until, untilHeard} from './fixture.mjs'

/** How many keys the engine has stored. The messages themselves can't tell: they're kept readable. If a new engine calls
 *  these stores something else, somebody has to look at that, so it's an error. */
const countKeys = page => page.evaluate(async () => {
  const name = (await indexedDB.databases()).map(each => each.name).find(name => /matrix-sdk-crypto$/.test(name))
  if (!name) throw new Error('There’s no store with keys')
  const settled = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
  const db = await settled(indexedDB.open(name))
  try {
    const count = async which => {
      const store = [...db.objectStoreNames].find(name => which.test(name))
      if (!store) throw new Error(`No store is called ${which}, only ${[...db.objectStoreNames]}`)
      return settled(db.transaction(store).objectStore(store).count())
    }
    return {rooms: await count(/^inbound_group_sessions\d*$/), devices: await count(/^session$/)}
  } finally {
    db.close()
  }
})

export const run = async ({page, app, gate, homeserver, alice, bob, roomId, serveFrom, signIn, unlock, step, shot}) => {
  const folder = process.env.STORED_LOGIN
  const entryOf = which => /assets\/index-[\w-]+\.js/.exec(readFileSync(join(folder, which, 'index.html'), 'utf8'))[0]
  assert.notEqual(entryOf('old'), entryOf('new'))
  const runs = which => page.evaluate(entry => [...document.scripts].some(({src}) => src.endsWith(entry)), entryOf(which))
  const box = page.getByLabel('Message', {exact: true})
  const row = text => page.locator('.message', {hasText: text})
  const atBob = text => bob.getRoom(roomId).getLiveTimeline().getEvents().filter(event => event.getContent().body === text).length
  const send = async text => {
    await box.fill(text)
    await page.getByRole('button', {name: 'Send', exact: true}).click()
  }
  const sendFile = async name => {
    await chooseFiles(page, {name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(3000, name)})
    await page.getByRole('dialog', {name: 'Send files'}).getByRole('button', {name: 'Send', exact: true}).click()
  }

  serveFrom(join(folder, 'old'))
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  await row('written before achat existed').waitFor({timeout: 30_000}) // its key comes from the backup
  const device = await deviceIdOf(homeserver, gate.token)
  // A key that got lost would come again from the backup or from her other device, and nobody would notice.
  alice.stopClient()
  let [isSendingRefused, uploads, refused] = [false, 0, 0]
  gate.meddle = ({method, path}) => {
    if (method === 'GET' && /\/room_keys\/keys/.test(path)) return {status: 404, json: {errcode: 'M_NOT_FOUND', error: 'No keys'}}
    if (isSendingRefused && method === 'PUT' && /\/send(ToDevice)?\//.test(path)) {
      if (/\/send\//.test(path)) refused++
      return {status: 503, json: {}}
    }
    if (method === 'POST' && /\/media\/v3\/upload/.test(path)) uploads++
  }

  const all = ['written before achat existed']
  const visit = async (which, nr) => {
    if (nr > 1) {
      const [waiting, half, later] = [`waited ${nr}.`, `half-sent-${nr}.bin`, `not-begun-${nr}.bin`]
      isSendingRefused = true
      ;[uploads, refused] = [0, 0]
      // The first file is there already, and its message isn't. What's behind it hasn't begun.
      await sendFile(half)
      await until('its message to be refused, and so the file to be there', () => refused > 0, 30_000)
      assert.equal(uploads, 1)
      await send(waiting)
      await row(waiting).waitFor()
      await sendFile(later)
      await row(later).waitFor()
      const before = await countKeys(page)
      serveFrom(join(folder, which))
      await until(`the ${which} engine to run`, async () => {
        if (await runs(which)) return true
        await page.reload()
        await box.waitFor({timeout: 30_000})
        await page.waitForLoadState('networkidle', {timeout: 3000}).catch(() => {}) // the next version loads meanwhile
      }, 90_000)
      assert.equal(await deviceIdOf(homeserver, gate.token), device, 'it’s the same login')
      const after = await countKeys(page)
      assert.ok(after.rooms >= before.rooms && after.devices >= before.devices, `no key is lost: ${JSON.stringify({before, after})}`)
      // With the key that came while the other engine ran. His app would send a lost one again once this device has written to it.
      const old = `old key ${nr}.`
      await bob.sendTextMessage(roomId, old)
      await row(old).waitFor({timeout: 30_000})
      isSendingRefused = false
      await untilHeard(bob, 'what waited to go out', () => atBob(half) && atBob(waiting) && atBob(later), 60_000)
      assert.equal(uploads, 2, 'a file that was there isn’t uploaded again')
      all.push(old, half, waiting, later)
    }
    const [his, hers] = [`new key ${nr}.`, `from her ${nr}.`]
    gate.keyUploads = 0
    await bob.getCrypto().forceDiscardSession(roomId)
    await bob.sendTextMessage(roomId, his)
    await row(his).waitFor({timeout: 30_000})
    await until('its key to be in the backup', () => gate.keyUploads > 0, 30_000)
    await send(hers)
    await untilHeard(bob, `Bob to read “${hers}”`, () => atBob(hers), 30_000)
    all.push(his, hers)
    for (const text of all) await until(`“${text}” to be there once`, async () => await row(text).count() === 1)
    await shot(`${nr}-${which}`)
    for (const text of all.filter(text => /waited|from her|\.bin/.test(text))) assert.equal(atBob(text), 1, `Bob has “${text}” once`)
    assert.equal(await page.getByRole('button', {name: 'Enter recovery key'}).count(), 0, 'it’s still unlocked')
    step(`${nr}. the ${which} engine has all ${all.length} messages, and both can write`)
  }
  for (const [i, which] of ['old', 'new', 'old', 'new'].entries()) await visit(which, i + 1)
}
