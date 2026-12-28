// A theme that a friend goes on improving: each new version is one step under his message, shows what changed, and works at once.
import assert from 'node:assert/strict'
import {encryption, inConversation, openRoom, until, verify} from './fixture.mjs'

const theme = ({bg, accent, more = ''}) => `/**
 * @name Mushrooms
 * @description The colours of a forest floor in autumn, for a light and for a dark screen.
 */
export default ({themesFacet}) => themesFacet.of({
  id: 'mushrooms',
  colours: {
    bg: {light: '${bg}', dark: '#1a1512'},
    panel: {light: '#fffaf2', dark: '#261e19'},
    mine: {light: '#ecd9c3', dark: '#4a3426'},
    line: {light: '#e0d0bc', dark: '#40332a'},
    quiet: {light: '#6a5a4b', dark: '#b9a899'},
    accent: {light: '${accent}', dark: '#e8a07a'},
    'on-accent': {light: '#fffaf2', dark: '#2a1509'},${more}
  },
})
// End`
const FIRST = theme({bg: '#f3e9dc', accent: '#8a3b1c'})
const SECOND = theme({bg: '#e4eadb', accent: '#8a3b1c', more: `\n    ink: {light: '#2c2118', dark: '#f0e6da'},`})
const THIRD = theme({bg: '#f7dfd0', accent: '#7c2f3a', more: `\n    // א 1 ב 2`})
const inMessage = (words, code) => `${words}\n\n\`\`\`\n${code}\n\`\`\``
const WIDE = {width: 1440, height: 900}
const NARROW = {width: 390, height: 844}

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Robin')
  await verify(alice, bob)
  const [{room_id: garden}, {room_id: ideas}] = [
    await bob.createRoom({name: 'Garden club', invite: [alice.getUserId()], initial_state: [encryption]}), await bob.createRoom({name: 'Ideas', invite: [alice.getUserId()]}),
  ]
  await Promise.all([alice.joinRoom(garden), alice.joinRoom(ideas)])
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Garden club/)
  await bob.sendTextMessage(garden, 'The chanterelles are out!')
  await inConversation(page, 'The chanterelles are out!').waitFor()
  const mine = page.getByRole('region', {name: 'Your extensions'})
  const said = words => page.locator('.message', {hasText: words})
  const under = words => said(words).locator('.extension-version')
  const background = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'))
  const isUsable = () => until('what has just come to take taps', async () => await page.locator('[data-settling]').count() === 0)
  const inAll = async (label, bring = async () => {}) => {
    for (const [size, viewport] of [['wide', WIDE], ['narrow', NARROW]]) {
      await page.setViewportSize(viewport)
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({colorScheme})
        await bring()
        await shot(`${label}-${size}-${colorScheme}`)
      }
    }
    await page.emulateMedia({colorScheme: 'light'})
    await page.setViewportSize(NARROW)
  }
  /** Every colour that achat's background has from now on, in a row. */
  const watchBackground = () => page.evaluate(() => {
    window.seen = []
    const look = () => {
      const now = document.documentElement.style.getPropertyValue('--bg')
      if (now !== window.seen.at(-1)) window.seen.push(now)
      requestAnimationFrame(look)
    }
    look()
  })
  await page.evaluate(() => { window.sameStart = true })

  await bob.sendTextMessage(garden, inMessage('Colours of mushrooms, as you asked.', FIRST))
  await under('as you asked').getByRole('button', {name: 'Look at this extension'}).click()
  await isUsable()
  await mine.getByRole('button', {name: 'Turn on'}).click()
  await mine.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await page.goto(`${app}/#/room/${encodeURIComponent(garden)}`)
  await until('its colours', async () => (await background()).includes('#f3e9dc'))
  await under('as you asked').getByText('You have this version.').waitFor()
  step('the first version is turned on as ever, and its message says that she has it')

  await bob.sendTextMessage(garden, inMessage('Greener, and with darker letters.', SECOND))
  const update = under('Greener').getByRole('button', {name: 'Update “Mushrooms”'})
  await update.waitFor()
  await inAll('offered', () => update.scrollIntoViewIfNeeded())
  await update.click()
  await mine.getByText('This takes the place of the version you have').waitFor()
  await isUsable()
  assert.deepEqual((await mine.locator('ins').allTextContents()).map(line => line.replace('New: ', '').trim()), ['bg: {light: \'#e4eadb\', dark: \'#1a1512\'},', 'ink: {light: \'#2c2118\', dark: \'#f0e6da\'},'])
  assert.equal(await mine.locator('del').count(), 1)
  await inAll('what-changed', () => mine.getByRole('heading', {name: 'Mushrooms'}).first().scrollIntoViewIfNeeded())
  await isUsable()
  await mine.getByRole('button', {name: 'Update', exact: true}).scrollIntoViewIfNeeded()
  await shot('what-changed-end')
  await mine.getByRole('button', {name: 'Show all of its code'}).click()
  assert.equal((await mine.locator('pre').first().innerText()).trim(), SECOND)
  step('a new version says so under its message, and shows only what changed, with all of the code one press away')

  await watchBackground()
  await mine.getByRole('button', {name: 'Update', exact: true}).click()
  await under('Greener').getByText('You have this version.').waitFor()
  await until('the new colours', async () => (await background()).includes('#e4eadb'))
  await under('as you asked').getByText('You have a newer version.').waitFor()
  assert.equal(await page.evaluate(() => window.sameStart), true, 'achat wasn’t loaded anew')
  assert.deepEqual((await page.evaluate(() => window.seen)).map(colour => /#\w+/.exec(colour)?.[0]), ['#f3e9dc', '#e4eadb'], 'and had no other colours in between')
  await inAll('updated', () => under('Greener').scrollIntoViewIfNeeded())
  step('one press updates it, leads back to the conversation, and the new colours are there at once')

  const back = under('Greener').getByRole('button', {name: 'Back to the one you had before'})
  await back.scrollIntoViewIfNeeded()
  await back.click()
  await until('the colours of before', async () => (await background()).includes('#f3e9dc'))
  await under('as you asked').getByText('You have this version.').waitFor()
  await until('the page to open', async () => { // right after the last tap, one close to it counts as its second half
    if (await update.isVisible()) await update.press('Enter')
    return mine.isVisible()
  })
  await mine.getByText('This is the version that you had before.').waitFor()
  await mine.getByRole('button', {name: 'Update', exact: true}).click()
  await until('the new colours again', async () => (await background()).includes('#e4eadb'))
  step('one press under the message brings back the version before, and the button to update is there again')

  await bob.sendTextMessage(ideas, inMessage('Redder, from a chat that isn’t encrypted.', THIRD))
  await page.goto(`${app}/#/room/${encodeURIComponent(ideas)}`)
  await under('Redder').getByRole('button', {name: 'Update “Mushrooms”'}).click()
  await mine.getByText('achat can’t tell who wrote this.').waitFor()
  await mine.getByText('This code can do everything that you can do in achat').waitFor()
  await mine.getByText('What changed since the version you have').waitFor()
  await mine.getByText('All of its code').waitFor()
  await inAll('not-encrypted', () => mine.getByRole('heading', {name: 'Mushrooms'}).first().scrollIntoViewIfNeeded())
  await isUsable()
  const inOrder = await mine.locator('.changes ins', {hasText: 'א'}).evaluate(line => {
    const text = [...line.childNodes].findLast(({nodeType}) => nodeType === Node.TEXT_NODE)
    const at = ['א', '1', 'ב', '2'].map(letter => {
      const range = document.createRange()
      const start = text.data.indexOf(letter)
      range.setStart(text, start)
      range.setEnd(text, start + 1)
      return range.getBoundingClientRect().left
    })
    return at.every((left, i) => i === 0 || left > at[i - 1])
  })
  assert.ok(inOrder, 'whatever the script, each character is where it is in the file')
  await mine.locator('.changes').scrollIntoViewIfNeeded()
  await shot('not-encrypted-changes')
  await mine.getByRole('button', {name: 'Cancel'}).click()
  await under('Redder').waitFor()
  assert.ok((await background()).includes('#e4eadb'), 'nothing changed')
  step('one from a conversation that isn’t encrypted has every warning, and all of the code')
}
