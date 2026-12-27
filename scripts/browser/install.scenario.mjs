// Offering to install achat. The browser's event is made up: neither browser sends it here, and WebKit never does.
import assert from 'node:assert/strict'
import {openSettings} from './fixture.mjs'

/** The browser is ready before React has drawn anything. */
export const prepare = context => context.addInitScript(() => {
  window.asked = 0
  window.offerInstall = () => {
    const userChoice = new Promise(resolve => { window.answer = outcome => resolve({outcome}) })
    dispatchEvent(Object.assign(new Event('beforeinstallprompt', {cancelable: true}), {userChoice, prompt: () => (window.asked++, userChoice)}))
  }
  // WebKit here says that it's a Mac, and with a touch screen that's an iPad.
  Object.defineProperty(navigator, 'platform', {get: () => sessionStorage.platform ?? 'Linux'})
  document.addEventListener('DOMContentLoaded', () => { if (!sessionStorage.platform) window.offerInstall() })
})

export const run = async ({page, app, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  const line = page.locator('.banner', {hasText: 'Install achat?'})
  const notifications = page.locator('.banner', {hasText: 'Get notified'})
  const setting = page.getByRole('region', {name: 'Install achat'})
  if (await page.evaluate(() => 'PushManager' in window && 'Notification' in window)) {
    await notifications.waitFor()
    assert.equal(await line.count(), 0, 'one question at a time')
    await notifications.getByRole('button', {name: 'Not now'}).click()
  }
  await line.waitFor()
  await shot('line')
  const phone = page.viewportSize()
  await page.setViewportSize({width: 1280, height: 800})
  await shot('line-wide')
  await page.setViewportSize(phone)
  step('the line is there after signing in, once notifications are answered')

  await line.getByRole('button', {name: 'Install'}).click()
  assert.equal(await page.evaluate(() => window.asked), 1)
  await page.evaluate(() => window.answer('dismissed'))
  await line.waitFor({state: 'detached'})
  await page.reload()
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  await openSettings(page)
  await setting.getByRole('button', {name: 'Install'}).waitFor()
  await shot('settings')
  assert.equal(await line.count(), 0)
  await setting.getByRole('button', {name: 'Install'}).click()
  await page.evaluate(() => { dispatchEvent(new Event('appinstalled')); window.answer('accepted') })
  await setting.waitFor({state: 'detached'})
  step('after a no only Settings has it, and once achat is installed that hasn’t either')

  await page.evaluate(() => { localStorage.removeItem('achat.install-answered'); sessionStorage.platform = 'iPhone' })
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {get: () => 'iPhone'}))
  await page.goto(app)
  const byHand = page.locator('.banner', {hasText: 'Add to Home Screen'})
  await byHand.waitFor()
  assert.equal(await page.locator('.banner').count(), 1)
  await shot('iphone')
  await byHand.getByRole('button', {name: 'OK'}).click()
  await byHand.waitFor({state: 'detached'})
  step('an iPhone is told how to do it by hand, in one line')
}
