// On an iPad, a push can come to a second set of WebKit's processes while achat is still in memory. Two browsers on one profile stand in for
// that. Each sees what the other has written to public/sw/kept.js. In the browser's cache it didn't.
import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {webkit} from 'playwright'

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
  try {
    const achat = await start()
    await write(achat, 'make', '/show', 'message')
    await inCache(achat, '/show', 'message')
    const push = await start()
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
    assert.equal(await achat.evaluate(async () => (await indexedDB.databases()).length), 0)
    step('after signing out in one, the other has nothing left and brings nothing back')
  } finally {
    for (const context of sets) await context.close()
    await rm(folder, {recursive: true, force: true})
  }
}
