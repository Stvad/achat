// An iPad with a real keyboard: while somebody writes, it shows a small bar over the bottom of the page, which gets lower for it. No browser
// here has that bar, so a lower page stands in for it.
import assert from 'node:assert/strict'
import {openRoom, until} from './fixture.mjs'

export const prepare = context => context.addInitScript(() => {
  Object.defineProperty(navigator, 'platform', {get: () => 'iPad'})
  Object.defineProperty(window, 'outerHeight', {get: () => 834})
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
  const [listBefore, startBefore] = [await bottomOf(list), await bottomOf(start)]
  await shot('not-writing')

  await text.click()
  await setSize(HEIGHT - BAR)
  await until('the list to be as high as before', async () => await bottomOf(list) === listBefore)
  assert.equal(await bottomOf(main), HEIGHT - BAR, 'the conversation ends above the bar')
  assert.equal(await bottomOf(start), startBefore, 'its button is where it was')
  assert.ok(await bottomOf(text) <= HEIGHT - BAR, 'the text box is above the bar')
  await shot('bar')
  step('only the conversation makes room for the bar of a real keyboard')

  await setSize(HEIGHT - 360)
  await until('the list to end above a keyboard on the screen', async () => await bottomOf(list) === HEIGHT - 360)
  await setSize(HEIGHT)
  await until('all of it to be back', async () => await bottomOf(main) === HEIGHT && await bottomOf(list) === HEIGHT)
  step('a keyboard on the screen still takes its room from everything, and gives it back')

  await text.blur()
  await setSize(HEIGHT, 820)
  await text.click()
  await setSize(HEIGHT - BAR, 820)
  await until('the list to end above the bar', async () => await bottomOf(list) === HEIGHT - BAR)
  step('where the bar would be over the list, that makes room too')
}
