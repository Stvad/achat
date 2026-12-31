// Pictures only, never for main. The same on the code before and after.
import {encryption, onScreen, openRoom, openSettings, until} from './fixture.mjs'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const isBefore = process.env.WHAT === 'before'
  await alice.setDisplayName('Mia')
  await bob.setDisplayName('Jonas')
  const {room_id: room} = await bob.createRoom({name: 'Lake weekend', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(room)
  await page.goto(app)
  await signIn()
  await unlock()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 2, mobile: true})
  const say = async (who, body) => (await who.sendTextMessage(room, body)).event_id
  await say(bob, 'The weather says sun from Friday on')
  await say(alice, 'Then I’m taking the good tent')
  await say(bob, 'Can you also bring the stove? Mine leaks')
  await say(alice, 'Yes, and the big pot')
  const long = await say(bob, `How to get there, for everybody who comes by car. ${'Take the road along the river until the mill, then the second left after the bridge. There’s a gate, which you can open, but please close it behind you because of the sheep. '.repeat(9)}`)
  await say(bob, 'I found the old map, with the path behind the mill')
  await say(alice, 'Great, bring it along')
  await say(bob, 'ok')
  await openRoom(page, /Lake weekend/)
  const map = page.locator('.message', {hasText: 'the old map'})
  await map.waitFor()
  await page.locator('.timeline').evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.waitForTimeout(600)
  await onScreen(map)
  const twice = async where => {
    const {x, y, width, height} = await where.boundingBox()
    const at = [x + width / 2, Math.max(120, Math.min(760, y + height / 2))]
    await Promise.all([page.touchscreen.tap(...at), page.touchscreen.tap(...at)])
  }
  const freeze = () => page.addStyleTag({content: '.popped > span { animation-play-state: paused !important; animation-delay: -.4s !important; }'}).catch(() => {})
  const both = async name => {
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({colorScheme})
      await page.waitForTimeout(150)
      await shot(`${name}-${colorScheme}`)
    }
  }
  await both('chat')
  if (isBefore) {
    await twice(map.locator('.text'))
    await page.waitForTimeout(1500)
    await both('tapped-twice')
  } else {
    await page.evaluate(() => { const sheet = new CSSStyleSheet(); sheet.replaceSync('.popped > span { animation-play-state: paused !important; animation-delay: -.4s !important; }'); document.adoptedStyleSheets = [sheet] })
    await twice(map.locator('.text'))
    await page.locator('.popped').waitFor()
    await until('the chip', () => map.locator('.chip').count())
    await both('popped')
    await page.evaluate(() => { document.adoptedStyleSheets = [] })
    await page.locator('.popped').waitFor({state: 'detached'})
    await both('tapped-twice')
    await page.waitForTimeout(600)
    await page.evaluate(() => { const sheet = new CSSStyleSheet(); sheet.replaceSync('.popped > span { animation-play-state: paused !important; animation-delay: -.4s !important; }'); document.adoptedStyleSheets = [sheet] })
    const tall = page.locator(`.message[data-event="${long}"]`)
    await tall.evaluate(element => { const list = element.closest('.timeline'); list.scrollTop += element.getBoundingClientRect().top + 250 - 100 })
    await page.waitForTimeout(500)
    await twice(tall.locator('.text'))
    await page.locator('.popped').waitFor()
    await shot('tall-popped')
    await page.evaluate(() => { document.adoptedStyleSheets = [] })
  }
  void freeze
  await page.goto(`${app}/#/`)
  const settings = await openSettings(page)
  if (!isBefore) await settings.getByRole('region', {name: 'Default reaction'}).evaluate(element => element.scrollIntoView({block: 'center'}))
  else await settings.getByRole('region', {name: /What others see/}).evaluate(element => element.scrollIntoView({block: 'center'}))
  await both('settings')
  if (!isBefore) {
    await settings.getByRole('button', {name: 'Change', exact: true}).click()
    await page.getByRole('button', {name: 'grinning face', exact: true}).waitFor()
    await both('choosing')
  }
  step('done')
}
