import {readFileSync} from 'node:fs'
import {openRoom, press, until} from './fixture.mjs'

const FIRST = readFileSync('extensions/cheers.js', 'utf8')
const SECOND = FIRST.replace('🎉 Cheers', '🥂 Cheers')
const THIRD = SECOND.replace('🥂 Cheers', '🧁 Cheers')
export const run = async ({page, app, alice, roomId, signIn, unlock, step, shot, bob}) => {
  const isAfter = process.env.WHAT !== 'before'
  const offer = async (id, source) => {
    const {event_id: event} = await alice.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {id, source}})
    await alice.sendStateEvent(roomId, 'dev.achat.room.extension', {event}, id)
  }
  await bob.setDisplayName('Bea')
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const panel = `${app}/#/room/${encodeURIComponent(roomId)}/extensions`
  const there = page.locator('.extensions')
  const turnOn = async () => {
    await page.goto(panel)
    await press(there.getByRole('button', {name: 'Turn on', exact: true}))
    await there.getByText('On.', {exact: true}).first().waitFor()
  }
  await offer('first', FIRST)
  await turnOn()
  await alice.sendStateEvent(roomId, 'dev.achat.room.extension', {}, 'first')
  await until('it to be gone', async () => await there.locator('h3').count() === 0)
  await offer('second', SECOND)
  await there.locator('h3').first().waitFor()
  await turnOn()
  const sizes = [['phone', 390, 844], ['computer', 1280, 860]]
  const rest = () => page.waitForTimeout(1200)
  const each = async (name, prepare = async () => {}) => {
    for (const [size, width, height] of sizes) {
      await page.setViewportSize({width, height})
      await prepare()
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({colorScheme})
        await rest()
        await shot(`${name}-${size}-${colorScheme}`)
      }
    }
  }
  await each('conversation', async () => { await page.goto(`${app}/#/`); await page.goto(panel); await there.locator('h3').first().waitFor() })
  if (isAfter) await each('conversation-open', async () => {
    await page.goto(`${app}/#/`)
    await page.goto(panel)
    const show = there.getByRole('button', {name: 'Show its code'}).first()
    await show.waitFor()
    await press(show)
    await there.locator('pre .code-keyword').first().waitFor()
    await there.locator('figcaption', {hasText: 'All of its code'}).first().evaluate(element => element.scrollIntoView())
  })
  await each('settings', async () => { await page.goto(`${app}/#/`); await page.goto(`${app}/#/screen/extensions`); await page.getByRole('region', {name: 'Your extensions'}).locator('h3').first().waitFor() })
  await bob.sendTextMessage(roomId, `Here it is:\n\`\`\`js\n${THIRD}\n\`\`\``)
  const mine = page.getByRole('region', {name: 'Your extensions'})
  await each('preview', async () => {
    await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
    await page.locator('.extension-version button').last().waitFor()
    await rest()
    await page.locator('.extension-version button').last().click()
    await mine.getByRole('button', {name: 'To the end'}).waitFor()
  })
  step('shots')
}
