// One stored login with two engines in turns. Run by `pnpm test:stored-login`, which builds achat with each of them.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {deviceIdOf, openRoom, until, untilHeard} from './fixture.mjs'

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

  serveFrom(join(folder, 'old'))
  await page.goto(app)
  await signIn()
  await unlock()
  const device = await deviceIdOf(homeserver, gate.token)
  // A key that got lost would come again from the backup or from her other device, and nobody would notice.
  alice.stopClient()
  let isSendingRefused = false
  gate.meddle = ({method, path}) => {
    if (method === 'GET' && /\/room_keys\/keys/.test(path)) return {status: 404, json: {errcode: 'M_NOT_FOUND', error: 'No keys'}}
    if (isSendingRefused && method === 'PUT' && /\/send\//.test(path)) return {status: 503, json: {}}
  }
  await openRoom(page, /Secret plans/)

  const all = []
  const visit = async (which, nr) => {
    if (nr > 1) {
      const waiting = `waited ${nr}.`
      isSendingRefused = true
      await send(waiting)
      await row(waiting).waitFor()
      serveFrom(join(folder, which))
      await until(`the ${which} engine to run`, async () => {
        if (await runs(which)) return true
        await page.reload()
        await box.waitFor({timeout: 30_000})
        await page.waitForLoadState('networkidle', {timeout: 3000}).catch(() => {}) // the next version loads meanwhile
      }, 90_000)
      assert.equal(await deviceIdOf(homeserver, gate.token), device, 'it’s the same login')
      isSendingRefused = false
      await untilHeard(bob, 'what waited to go out', () => atBob(waiting), 60_000)
      all.push(waiting)
      // With the key that came while the other engine ran.
      const old = `old key ${nr}.`
      await bob.sendTextMessage(roomId, old)
      all.push(old)
    }
    const [his, hers] = [`new key ${nr}.`, `from her ${nr}.`]
    await bob.getCrypto().forceDiscardSession(roomId)
    await bob.sendTextMessage(roomId, his)
    await row(his).waitFor({timeout: 30_000})
    await send(hers)
    await untilHeard(bob, `Bob to read “${hers}”`, () => atBob(hers), 30_000)
    all.push(his, hers)
    for (const text of all) await until(`“${text}” to be there once`, async () => await row(text).count() === 1)
    await shot(`${nr}-${which}`)
    for (const text of all.filter(text => /waited|from her/.test(text))) assert.equal(atBob(text), 1, `Bob has “${text}” once`)
    assert.equal(await page.getByText('Unlock your encrypted history').count(), 0, 'it’s still unlocked')
    step(`${nr}. the ${which} engine has all ${all.length} messages, and both can write`)
  }
  for (const [i, which] of ['old', 'new', 'old', 'new'].entries()) await visit(which, i + 1)
}
