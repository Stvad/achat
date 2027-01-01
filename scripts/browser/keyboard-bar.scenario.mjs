// An iPad with a real keyboard: while somebody writes, it shows a small bar over the bottom of the page, which gets lower for it. No browser
// here has that bar, so a lower page stands in for it.
import assert from 'node:assert/strict'
import {openRoom, until} from './fixture.mjs'

export const everyFewHours = 'an iPad’s bar over the text box: a fault shows, and loses nothing'
export const browsers = ['webkit'] // no other has this bar, and achat does nothing for it there

export const prepare = context => context.addInitScript(() => {
  Object.defineProperty(navigator, 'platform', {get: () => 'iPad'})
  Object.defineProperty(navigator, 'standalone', {get: () => window.isInTab !== true})
  Object.defineProperty(window, 'outerHeight', {get: () => 834})
  // As WebKit does now and then: at `resize`, the page still has the height from before.
  const {get} = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')
  let [last, before] = [null, null]
  addEventListener('load', () => { last ??= innerHeight })
  addEventListener('resize', () => {
    before = last
    requestAnimationFrame(() => { [last, before] = [innerHeight, null] })
  })
  Object.defineProperty(Element.prototype, 'clientHeight', {get() {
    return this === document.documentElement && before || get.call(this)
  }})
})

export const run = async ({page, app, signIn, unlock, step, shot}) => {
  const [WIDTH, HEIGHT, BAR] = [1194, 810, 68]
  await page.setViewportSize({width: WIDTH, height: HEIGHT})
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const text = page.getByRole('textbox', {name: 'Message', exact: true})
  await text.waitFor()
  const bottomOf = async place => {
    const {y, height} = await place.boundingBox()
    return y + height
  }
  const [list, main, start] = [page.locator('.shell > nav'), page.getByRole('main'), page.locator('.floating')]
  const setSize = async (height, width = WIDTH) => {
    await page.setViewportSize({width, height})
    await until('the new size', () => page.evaluate(([w, h]) => innerWidth === w && innerHeight === h, [width, height]))
  }
  // As on an iPad. The browsers here report nothing.
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync('html { --below: 20px; }')
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  })
  const under = () => page.locator('.composer').evaluate(element => Math.round(parseFloat(getComputedStyle(element).paddingBottom)))
  assert.equal(await under(), 14, 'little space under the text box, but more than nothing')
  const [listBefore, startBefore] = [await bottomOf(list), await bottomOf(start)]
  await shot('not-writing')

  await text.click()
  await setSize(HEIGHT - BAR)
  await until('the list to be as high as before', async () => await bottomOf(list) === listBefore)
  assert.equal(await bottomOf(main), HEIGHT - BAR, 'the conversation ends above the bar')
  assert.equal(await bottomOf(start), startBefore, 'its button is where it was')
  assert.equal(await under(), 10, 'and nothing is kept free for the bottom of the screen')
  assert.equal(await start.evaluate(element => {
    element.scrollIntoView()
    return document.scrollingElement.scrollTop
  }), 0, 'the page itself doesn’t scroll')
  await shot('bar')
  step('only the conversation makes room for the bar of a real keyboard')

  await setSize(HEIGHT - 360)
  await until('the list to end above a keyboard on the screen', async () => await bottomOf(list) === HEIGHT - 360)
  await setSize(HEIGHT)
  await until('all of it to be back', async () => await bottomOf(main) === HEIGHT && await bottomOf(list) === HEIGHT)
  step('a keyboard on the screen still takes its room from everything, and gives it back')

  await page.evaluate(() => { window.isInTab = true })
  await setSize(HEIGHT - BAR)
  await until('the list to end where the page does', async () => await bottomOf(list) === HEIGHT - BAR)
  await setSize(HEIGHT)
  await page.evaluate(() => { window.isInTab = false })
  step('in a tab, nothing reaches below the page, because Safari’s own bars could be what takes the room')

  await text.blur()
  await setSize(HEIGHT, 820)
  await text.click()
  await setSize(HEIGHT - BAR, 820)
  await until('the list to end above the bar', async () => await bottomOf(list) === HEIGHT - BAR)
  step('where the bar would be over the list, that makes room too')
}
