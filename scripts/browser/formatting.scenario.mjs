// What Markdown becomes: headings, nested lists, tables and lines, on a phone and on a big screen.
import assert from 'node:assert/strict'
import {toHtml} from '../../shared/markdown.ts'
import {menuOf, openRoom, until} from './fixture.mjs'

export const everyFewHours = 'how it looks: what Markdown becomes has fast tests'

const NOTES = `# Weekend
Bring **warm** clothes. *Really.*

1. Friday
   - train at \`17:05\`
   - dinner
     - for five
2. Saturday
   \`\`\`sh
   ls -la /a/very/long/path/that/does/not/fit/on/a/phone | grep something
   \`\`\`

---
## Who pays what

| What | Who | How much | When it has to be paid |
|---|---|--:|---|
| House | **Ann** | 240 | before the end of the month, better this week |
| Food | everyone | 95 | there |

> Is there wifi?
No.`

const DAYS = `| Mo | Tue | Wed | Thu | Fri | Sat | Sun |
|---|---|---|---|---|---|---|
| kitchen | bathroom | stairs | windows | nobody | garden | nobody |`

const CODE = `\`\`\`js
// Who brings what
const cakes = new Map([['Ann', 2], ['Bob', 0]])

export const missing = async (names) => {
  const none = names.filter(name => !cakes.get(name))
  return \`Ask \${none.join(' and ')}\`
}
\`\`\``

export const run = async ({page, app, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  await box.fill(NOTES)
  await page.getByRole('button', {name: 'Send'}).click()
  const notes = page.locator('.message[data-status=sent]', {has: page.getByRole('heading', {name: 'Weekend'})})
  await notes.waitFor()
  assert.equal(await notes.locator('ol > li > ul > li > ul > li').innerText(), 'for five')
  assert.match(await notes.locator('ol > li > pre').innerText(), /^ls -la/)
  assert.equal(await notes.locator('hr').count(), 1)
  assert.equal(await notes.locator('blockquote').innerText(), 'Is there wifi?')
  const fits = () => page.evaluate(() => {
    const timeline = document.querySelector('.timeline')
    return timeline.scrollWidth <= timeline.clientWidth
  })
  const scrolls = element => element.evaluate(element => element.scrollWidth > element.clientWidth)
  assert.ok(await fits(), 'only code and tables may scroll sideways')
  await notes.getByRole('heading', {name: 'Weekend'}).scrollIntoViewIfNeeded()
  await shot('phone-top')
  await notes.locator('blockquote').scrollIntoViewIfNeeded()
  await shot('phone-bottom')
  assert.ok(await scrolls(notes.locator('pre')))
  await box.fill(DAYS)
  await page.getByRole('button', {name: 'Send'}).click()
  const days = page.locator('.message[data-status=sent]', {hasText: 'stairs'})
  await days.waitFor()
  assert.ok(await scrolls(days.locator('.wide')) && await fits())
  await shot('phone-table')
  await page.getByRole('link', {name: /Mo Tue Wed/, includeHidden: true}).waitFor({state: 'attached'})
  await page.setViewportSize({width: 1100, height: 900})
  assert.ok(await fits())
  await notes.locator('blockquote').scrollIntoViewIfNeeded()
  await shot('wide')
  await page.setViewportSize({width: 390, height: 844})
  step('headings, nested lists, tables, code and lines show, and only what’s too wide scrolls sideways')

  await bob.sendMessage(roomId, {msgtype: 'm.text', body: CODE, format: 'org.matrix.custom.html', formatted_body: toHtml(CODE)})
  await box.fill(CODE)
  await page.getByRole('button', {name: 'Send'}).click()
  for (const block of [page.locator('.message:not(.mine) pre', {hasText: 'cakes'}), page.locator('.message.mine[data-status=sent] pre', {hasText: 'cakes'})]) {
    await block.locator('.code-comment', {hasText: 'Who brings what'}).waitFor()
    assert.equal(await block.locator('.code-keyword').first().innerText(), 'const')
    assert.equal((await block.innerText()).trim(), CODE.split('\n').slice(1, -1).join('\n'), 'every character is still there')
  }
  await shot('code')
  await page.emulateMedia({colorScheme: 'dark'})
  await shot('code-dark')
  await page.emulateMedia({colorScheme: null})
  step('code that says its language has colours')

  const received = await until('Bob to get it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === NOTES))
  assert.match(received.getContent().formatted_body, /<table><thead><tr><th>What <\/th>/)
  let warned = false
  page.on('dialog', dialog => { warned = true; void dialog.dismiss() })
  await (await menuOf(page, 'Weekend')).getByRole('button', {name: 'Edit'}).click()
  await until('the text to edit', async () => await box.inputValue() === NOTES)
  assert.equal(warned, false)
  step('other apps get it as HTML, and it can be edited without losing anything')

  const said = Array.from({length: 24}, (_, i) => `n${i} ${'and more '.repeat(i)}`.trim())
  for (const some of [said.slice(0, 12), said.slice(12)]) { // an answer to the app brings twenty at most, and the first ones are needed below
    for (const body of some) await bob.sendMessage(roomId, {msgtype: 'm.text', body})
    await page.getByRole('main').getByText(some.at(-1), {exact: true}).waitFor()
  }
  for (const sign of ['\u202B', '\u2067', '\u202E']) await bob.sendMessage(roomId, {msgtype: 'm.text', body: `${sign}never ended, so it may not move the time`})
  await bob.sendMessage(roomId, {msgtype: 'm.text', body: `${'and more '.repeat(5)}https://example.org/map`})
  await page.getByRole('main').getByRole('link', {name: 'https://example.org/map'}).waitFor()
  const looks = await page.evaluate(() => [...document.querySelectorAll('.bubble:has(> .text)')].map(bubble => {
    const [words, time] = [bubble.querySelector(':scope > .text'), bubble.querySelector(':scope > .meta').getBoundingClientRect()]
    const range = document.createRange()
    range.selectNodeContents(words)
    const covers = ({left, right, top, bottom}) => left < time.right && right > time.left && top < time.bottom - 2 && bottom > time.top + 2
    return {said: words.textContent, covered: [...range.getClientRects()].some(covers), isOneLine: time.bottom - words.getBoundingClientRect().top < 30}
  }))
  assert.deepEqual(looks.filter(({covered}) => covered), [], 'the time may not lie over the words')
  assert.deepEqual(looks.filter(({said}) => ['n0', 'n1 and more'].includes(said)).map(({isOneLine}) => isOneLine), [true, true], 'it stands beside a short message, not under it')
  const link = page.getByRole('main').getByRole('link', {name: 'https://example.org/map'})
  await link.click({trial: true}) // fails if the time is over it
  await shot('times')
  step('the time stands in the last line of the words, never over them')
}
