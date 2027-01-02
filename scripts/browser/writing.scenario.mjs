// Writing with a finger, and how text looks: a phone's keyboard that stays, headings, lists and tables on a phone and a big screen, and the time in the
// last line. What's sent and may show has fast tests.
import assert from 'node:assert/strict'
import {toHtml} from '../../shared/markdown.ts'
import {inTens, menuOf, openRoom, plainText, until} from './fixture.mjs'

export const everyFewHours = 'the focus, a phone’s keyboard and how text looks: who is mentioned (Composer.test.tsx), what of others’ formatting may show (Formatted.test.tsx) and the warning before hidden words show (messageActions.fuzz.test.tsx) have fast tests'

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

export const run = async ({context, page, app, alice, bob, signIn, step, shot}) => {
  await bob.setDisplayName('Bob Stone')
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]}) // not encrypted, so that nothing has a sign of its own for that
  await bob.joinRoom(id)
  await plainText(bob, id, '🎉🎉')
  await page.goto(app)
  await signIn()
  await openRoom(page, /Lake house/)
  const box = page.getByLabel('Message', {exact: true})
  const send = page.getByRole('button', {name: 'Send', exact: true})
  const received = body => until(`Bob to get “${body}”`, () => bob.getRoom(id).getLiveTimeline().getEvents().find(event => event.getContent().body === body))
  const row = text => page.locator('.message', {hasText: text})
  const option = page.getByRole('option', {name: /Bob Stone/})
  const close = async () => {
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state: 'detached'})
  }

  // As on a tablet, where a finger is the main pointer. Whether there's a keyboard shows only once it's used.
  const hint = page.getByRole('dialog').locator('[data-action=reply] kbd')
  await page.locator('.text.jumbo', {hasText: '🎉🎉'}).waitFor()
  await box.tap() // until now a mouse was used
  await menuOf(page, '🎉🎉')
  await hint.waitFor({state: 'attached'})
  if (await page.evaluate(() => matchMedia('(hover: none)').matches)) assert.equal(await hint.isVisible(), false, 'a phone has no keys')
  await shot('menu-without-keyboard')
  await close()

  await box.pressSequentially('hey @sto')
  await option.waitFor()
  await shot('suggestions')
  await option.click()
  assert.equal(await box.inputValue(), 'hey @Bob Stone ')
  assert.ok(await box.evaluate(element => element === document.activeElement && element.selectionStart === element.value.length), 'writing must go on')
  await option.waitFor({state: 'detached'})
  await box.pressSequentially('**lunch**? :tada:')
  assert.equal(await box.inputValue(), 'hey @Bob Stone **lunch**? :tada:', 'a phone’s keyboard has emoji itself')
  assert.equal(await page.getByRole('option').count(), 0)
  await send.tap()
  assert.ok(await box.evaluate(element => element === document.activeElement), 'sending may not close a phone’s keyboard')
  assert.deepEqual((await received('hey @Bob Stone **lunch**? :tada:')).getContent()['m.mentions'], {user_ids: [bob.getUserId()]})
  await row('lunch').locator('.mention', {hasText: '@Bob Stone'}).waitFor()
  await row('lunch').locator('strong', {hasText: 'lunch'}).waitFor()
  if (context.browser().browserType().name() === 'chromium') { // only there can a test be a phone's keyboard
    const keyboard = await context.newCDPSession(page)
    const compose = text => keyboard.send('Input.imeSetComposition', {text, selectionStart: text.length, selectionEnd: text.length})
    await box.pressSequentially('hey @')
    await compose('B')
    await option.click()
    assert.equal(await box.inputValue(), 'hey @Bob Stone ')
    await compose('x')
    assert.equal(await box.inputValue(), 'hey @Bob Stone x', 'what the keyboard was writing is over')
    await box.fill('')
  }
  step('a name completed after @ with a finger mentions that person, and a phone’s keyboard stays open')

  await box.pressSequentially('first')
  await page.keyboard.press('Enter')
  await box.pressSequentially('second')
  assert.equal(await box.inputValue(), 'first\nsecond', 'Enter alone makes a new line')
  await page.keyboard.press('Meta+Enter')
  await received('first\nsecond')
  assert.equal(await box.inputValue(), '')
  await menuOf(page, '🎉🎉')
  await hint.waitFor()
  await shot('menu-with-keyboard')
  await close()
  step('with a keyboard at a tablet, ⌘ and Enter send, and the menu shows its keys')

  const formatted_body = `<h2>Plan</h2><ol start="2"><li>pack <em>light</em></li><li>go</li></ol><blockquote>as they said</blockquote>
    <pre><code class="language-js">const longLine = 'this one is much too wide for a phone, so it has to scroll by itself'</code></pre>
    <p>See <a href="https://example.com/map">the map</a>, <a href="https://matrix.to/#/${alice.getUserId()}">Alice</a>. <span data-mx-spoiler>It’s Lisbon</span></p>
    <img src="mxc://localhost/nothing" alt=":wave:" onerror="window.hacked = true"><script>window.hacked = true</script>`
  await plainText(bob, id, 'the plan', {format: 'org.matrix.custom.html', formatted_body, 'm.mentions': {user_ids: [alice.getUserId()]}})
  const plan = page.locator('.message', {has: page.getByRole('heading', {name: 'Plan'})})
  const fits = () => page.evaluate(() => {
    const timeline = document.querySelector('.timeline')
    return timeline.scrollWidth <= timeline.clientWidth
  })
  await plan.locator('li em', {hasText: 'light'}).waitFor()
  await plan.locator('.mention.me', {hasText: 'Alice'}).waitFor()
  assert.equal(await plan.getByRole('link', {name: 'the map'}).getAttribute('href'), 'https://example.com/map')
  assert.equal(await page.evaluate(() => window.hacked), undefined)
  assert.equal(await plan.locator('img, script').count(), 0)
  assert.ok(await fits(), 'only the code may scroll sideways')
  await shot('formatted')
  await plan.getByRole('button', {name: 'Show what’s hidden'}).click()
  await plan.getByText('It’s Lisbon').waitFor()
  step('formatting from other apps shows, and nothing in it runs')

  await box.fill(NOTES)
  await send.click()
  const notes = page.locator('.message[data-status=sent]', {has: page.getByRole('heading', {name: 'Weekend'})})
  await notes.waitFor()
  assert.equal(await notes.locator('ol > li > ul > li > ul > li').innerText(), 'for five')
  assert.match(await notes.locator('ol > li > pre').innerText(), /^ls -la/)
  assert.equal(await notes.locator('hr').count(), 1)
  assert.equal(await notes.locator('blockquote').innerText(), 'Is there wifi?')
  const scrolls = element => element.evaluate(element => {
    element.scrollLeft = 50
    const isMoved = element.scrollLeft > 0
    element.scrollLeft = 0
    return isMoved
  })
  assert.ok(await fits(), 'only code and tables may scroll sideways')
  await notes.getByRole('heading', {name: 'Weekend'}).scrollIntoViewIfNeeded()
  await shot('phone-top')
  await notes.locator('blockquote').scrollIntoViewIfNeeded()
  await shot('phone-bottom')
  assert.ok(await scrolls(notes.locator('pre')))
  await box.fill(DAYS)
  await send.click()
  const days = page.locator('.message[data-status=sent]', {hasText: 'stairs'})
  await days.waitFor()
  assert.ok(await scrolls(days.locator('.wide')) && await fits())
  await shot('phone-table')
  await page.getByRole('link', {name: /Mo Tue Wed/, includeHidden: true}).waitFor({state: 'attached'})
  await page.setViewportSize({width: 1100, height: 900})
  assert.ok(await fits())
  await notes.locator('blockquote').scrollIntoViewIfNeeded()
  await shot('wide')
  step('headings, nested lists, tables, code and lines show, and only what’s too wide scrolls sideways')

  await page.setViewportSize({width: 390, height: 844})
  await plainText(bob, id, CODE, {format: 'org.matrix.custom.html', formatted_body: toHtml(CODE)})
  await box.fill(CODE)
  await send.click()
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

  await page.setViewportSize({width: 1000, height: 780}) // the list beside the conversation
  const room = page.locator('.rooms > li', {hasText: 'Lake house'})
  await room.hover()
  await until('the button of the conversation', () => room.locator('.more').evaluate(button => getComputedStyle(button).opacity === '1' && getComputedStyle(button).pointerEvents !== 'none'))
  await shot('tablet-mouse')
  await room.locator('.more').tap()
  await page.getByRole('dialog', {name: 'Room options'}).waitFor()
  await close()
  await page.setViewportSize({width: 390, height: 844})
  step('a mouse at a tablet shows the button of a conversation, and a finger can press it')

  // No more than twenty: one answer to the app brings no more, and all are needed below.
  const words = Array.from({length: 12}, (_, i) => `n${i} ${'and more '.repeat(i)}`.trim())
  const turned = ['\u202B', '\u2067', '\u202E'].map(sign => `${sign}never ended, so it may not move the time`)
  const all = [...words, ...turned]
  await inTens(all.length, i => plainText(bob, id, all[i]))
  await plainText(bob, id, `${'and more '.repeat(5)}https://example.org/map`)
  const link = page.getByRole('main').getByRole('link', {name: 'https://example.org/map'})
  await link.waitFor()
  const looks = await page.evaluate(() => [...document.querySelectorAll('.bubble:has(> .text)')].map(bubble => {
    const [words, time] = [bubble.querySelector(':scope > .text'), bubble.querySelector(':scope > .meta').getBoundingClientRect()]
    const range = document.createRange()
    range.selectNodeContents(words)
    const covers = ({left, right, top, bottom}) => left < time.right && right > time.left && top < time.bottom - 2 && bottom > time.top + 2
    return {said: words.textContent, covered: [...range.getClientRects()].some(covers), isOneLine: time.bottom - words.getBoundingClientRect().top < 30}
  }))
  for (const each of all) assert.ok(looks.some(({said}) => said === each), `“${each}” is among them`)
  assert.deepEqual(looks.filter(({covered}) => covered), [], 'the time may not lie over the words')
  assert.deepEqual(looks.filter(({said}) => words.slice(0, 2).includes(said)).map(({isOneLine}) => isOneLine), [true, true], 'it stands beside a short message, not under it')
  await link.click({trial: true}) // fails if the time is over it
  await shot('times')
  step('the time stands in the last line of the words, never over them')
}
