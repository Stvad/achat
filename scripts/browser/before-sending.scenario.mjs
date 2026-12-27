// An extension of one's own that changes what's sent: it's shown before, and what was typed can go instead.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chooseFiles, inConversation, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await page.goto(`${app}/#/screen/extensions`)
  const mine = page.getByRole('region', {name: 'Your extensions'})
  await mine.getByRole('button', {name: 'Add an extension'}).click()
  await mine.getByLabel('Its code').fill(readFileSync('extensions/arrows.js', 'utf8'))
  await mine.getByRole('button', {name: 'Next'}).click()
  await mine.getByRole('button', {name: 'Turn on'}).click()
  await mine.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await mine.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const instead = page.locator('.instead q')
  await box.fill('Over the pass -> down to the lake...\nand then we’ll see')
  await instead.waitFor()
  assert.equal(await instead.innerText(), 'Over the pass → down to the lake…\nand then we’ll see')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({colorScheme})
    for (const [name, width, height] of [['wide', 1200, 760], ['narrow', 390, 844]]) {
      await page.setViewportSize({width, height})
      await shot(`${name}-${colorScheme}`)
    }
  }
  await page.emulateMedia({colorScheme: 'light'})
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await inConversation(page, 'Over the pass → down to the lake…').waitFor()
  await instead.waitFor({state: 'detached'})
  step('it shows what will be sent, and that’s what is sent')

  await box.fill('a -> b')
  await page.getByRole('button', {name: 'Send as typed'}).click()
  await inConversation(page, 'a -> b').waitFor()
  assert.equal(await box.inputValue(), '')
  step('or it goes as typed')

  await box.fill('at the lake...')
  await instead.waitFor()
  await chooseFiles(page, {name: 'lake.png', mimeType: 'image/png', buffer: readFileSync('public/icon-192.png')})
  const files = page.getByRole('dialog', {name: 'Send files'})
  await files.getByText('This goes as you typed it').waitFor()
  await shot('beside-a-picture')
  await files.getByLabel('Caption').fill('at the lake')
  await files.getByText('This goes as you typed it').waitFor({state: 'detached'})
  await files.getByRole('button', {name: 'Cancel'}).click()
  step('beside a file it says that words go as typed')

  // As somebody types at the end of a long text.
  await box.fill(Array.from({length: 12}, (_, i) => `line ${i}${i === 1 ? ' ->' : ''}`).join('\n'))
  await box.press('End')
  await page.keyboard.type(' and then..')
  const isInSight = text => instead.locator('mark', {hasText: text}).evaluate(mark => {
    const [box, own] = [mark.closest('q'), mark].map(each => each.getBoundingClientRect())
    return own.top >= box.top && own.bottom <= box.bottom
  })
  await instead.locator('mark', {hasText: '→'}).waitFor()
  await page.keyboard.type('.')
  await instead.locator('mark', {hasText: 'then…'}).waitFor()
  await page.getByText('with 2 changes').waitFor()
  assert.deepEqual([await isInSight('then…'), await isInSight('→')], [true, false])
  await shot('many-lines')
  for (let i = 0; i < 10; i++) await box.press('ArrowUp')
  await until('the one where the cursor is', () => isInSight('→'))
  step('of a long text it shows the change that’s being made')

  await box.fill('-> '.repeat(400))
  await instead.waitFor()
  await shot('long')
  assert.ok((await page.locator('.timeline').boundingBox()).height > 200)
  await box.fill('')
  await instead.waitFor({state: 'detached'})
  step('and leaves room for the conversation')
}
