// On an iPad, a push can come to a second set of WebKit's processes while achat is still in memory. Two browsers on one profile stand in for
// that. Each sees what the other has written to public/sw/kept.js. In the browser's cache it didn't.
import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {webkit} from 'playwright'
import {keptPaths, until} from './fixture.mjs'

export const run = async ({app, browserName, step}) => {
  if (browserName !== 'webkit') return // the others keep a second one from starting
  const folder = await mkdtemp(join(tmpdir(), 'two-sets-'))
  const sets = []
  const start = async () => {
    const context = await webkit.launchPersistentContext(folder)
    sets.push(context)
    const page = await context.newPage()
    await page.goto(`${app}/icon-192.png`)
    await page.addScriptTag({url: `${app}/sw/kept.js`})
    return page
  }
  const write = (page, how, path, text) => page.evaluate(async ([how, path, text]) => (await self.keptForNotifications[how]()).put(path, Response.json(text)), [how, path, text])
  const read = (page, how, path) => page.evaluate(async ([how, path]) => (await (await self.keptForNotifications[how]()).match(path))?.json(), [how, path])
  const inCache = (page, path, text) => page.evaluate(async ([path, text]) => {
    const cache = await caches.open('beside')
    if (text) await cache.put(path, new Response(text))
    return await (await cache.match(path))?.text() ?? null
  }, [path, text])
  /** Tries again, as kept.js does: while both sets are at the file, some of it fails for a moment. */
  const pathsIn = async page => {
    let paths
    await until('the browser to open the database', async () => { paths = await keptPaths(page).catch(() => null); return paths })
    return paths
  }
  try {
    const [achat, push] = [await start(), await start()]
    // Nobody looks yet: the first database of a new profile can break for good if another set lists them just then. A device in use has some.
    await write(achat, 'make', '/show', 'message')
    await inCache(achat, '/show', 'message')
    assert.equal(await read(push, 'open', '/show'), 'message')
    await write(push, 'open', '/pushes', 'came')
    await inCache(push, '/pushes', 'came')
    assert.equal(await read(achat, 'make', '/pushes'), 'came')
    await write(achat, 'make', '/show', 'name')
    assert.equal(await read(push, 'open', '/show'), 'name')
    step(`each sees what the other wrote. In the cache: ${await inCache(achat, '/pushes') ?? 'nothing'}`)

    await achat.evaluate(() => self.keptForNotifications.forget())
    assert.equal(await read(push, 'open', '/show').catch(() => null) ?? null, null)
    await write(push, 'open', '/pushes', 'late').catch(() => {})
    assert.equal(await read(achat, 'open', '/show') ?? null, null)
    step('after signing out in one, the other has nothing left and brings nothing back')

    for (let round = 0; round < 10; round++) {
      const looks = push.evaluate(async () => { for (let i = 0; i < 20; i++) await self.keptForNotifications.open() })
      await write(achat, 'make', '/show', round)
      await looks
      assert.deepEqual([await read(push, 'open', '/show'), await read(achat, 'make', '/show')], [round, round])
      await achat.evaluate(() => self.keptForNotifications.forget())
      assert.deepEqual([await pathsIn(achat), await pathsIn(push)], [[], []])
    }
    step('looks from the other take nothing away while one signs in and out')
  } finally {
    for (const context of sets) await context.close()
    await rm(folder, {recursive: true, force: true})
  }
}
