// Mentions and formatted text, both ways.
import assert from 'node:assert/strict'
import {menuOf, openRoom, until, pressLong} from './fixture.mjs'

export const run = async ({context, page, app, alice, bob, roomId, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Bob Stone')
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByLabel('Message', {exact: true})
  const send = page.getByRole('button', {name: 'Send'})
  const received = body => until(`Bob to get “${body}”`, () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === body))
  const row = text => page.locator('.message', {hasText: text})

  await box.fill('')
  await box.pressSequentially('hey @sto')
  await page.getByRole('option', {name: /Bob Stone/}).waitFor()
  await shot('suggestions')
  await page.getByRole('option', {name: /Bob Stone/}).click()
  assert.equal(await box.inputValue(), 'hey @Bob Stone ')
  assert.ok(await box.evaluate(element => element === document.activeElement && element.selectionStart === element.value.length), 'writing must go on')
  await page.getByRole('option').first().waitFor({state: 'detached'})
  await box.pressSequentially('**lunch**?')
  await send.tap()
  assert.ok(await box.evaluate(element => element === document.activeElement), 'sending may not close a phone’s keyboard')
  const invitation = (await received('hey @Bob Stone **lunch**?')).getContent()
  assert.deepEqual(invitation['m.mentions'], {user_ids: [bob.getUserId()]})
  assert.equal(invitation.formatted_body, `hey <a href="https://matrix.to/#/${encodeURIComponent(bob.getUserId())}">@Bob Stone</a> <strong>lunch</strong>?`)
  await row('lunch').locator('.mention', {hasText: '@Bob Stone'}).waitFor()
  await row('lunch').locator('strong', {hasText: 'lunch'}).waitFor()
  step('a name completed after @ mentions that person, and Markdown is formatted')

  await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: 'lunch'}).count())
  await (await menuOf(page, 'lunch')).getByRole('button', {name: 'Edit'}).click()
  assert.equal(await box.inputValue(), 'hey @Bob Stone **lunch**?')
  await box.fill('hey @Bob Stone dinner?')
  await send.click()
  await row('dinner').locator('.mention', {hasText: '@Bob Stone'}).waitFor()
  const edit = await until('the edit', () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(e => e.replacingEvent()?.getContent()['m.new_content'] ?? e.getContent()).find(c => c.body === 'hey @Bob Stone dinner?'))
  assert.deepEqual(edit['m.mentions'], {user_ids: [bob.getUserId()]}, 'editing must keep the mention')
  step('editing keeps mentions')

  const mention = row('dinner').locator('.mention', {hasText: '@Bob Stone'})
  await (await pressLong(page, mention)).getByRole('button', {name: 'Reply', exact: true}).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({state: 'detached'})
  await mention.tap()
  const about = page.getByRole('region', {name: 'Person'})
  await about.getByRole('heading', {name: 'Bob Stone'}).waitFor()
  await shot('mentioned-person')
  await about.getByRole('button', {name: 'Back to the conversation'}).click()
  await mention.waitFor()
  step('a tap on a mention opens that person, and holding it the menu of the message')

  if (context.browser()?.browserType().name() === 'chromium') { // only there can a test be a phone's keyboard
    const keyboard = await context.newCDPSession(page)
    const compose = text => keyboard.send('Input.imeSetComposition', {text, selectionStart: text.length, selectionEnd: text.length})
    await box.pressSequentially('hey @')
    await compose('B')
    await page.getByRole('option', {name: /Bob Stone/}).click()
    assert.equal(await box.inputValue(), 'hey @Bob Stone ')
    await compose('x')
    assert.equal(await box.inputValue(), 'hey @Bob Stone x', 'what the keyboard was writing is over')
    await box.fill('')
  }

  await box.pressSequentially(':tada:')
  assert.equal(await box.inputValue(), ':tada:', 'a phone’s keyboard has emoji itself')
  assert.equal(await page.getByRole('option').count(), 0)
  await box.fill('')

  const formatted_body = `<h2>Plan</h2><ol start="2"><li>pack <em>light</em></li><li>go</li></ol><blockquote>as they said</blockquote>
    <pre><code class="language-js">const longLine = 'this one is much too wide for a phone, so it has to scroll by itself'</code></pre>
    <p>See <a href="https://example.com/map">the map</a>, <a href="https://matrix.to/#/${alice.getUserId()}">Alice</a>. <span data-mx-spoiler>It’s Lisbon</span></p>
    <img src="mxc://localhost/nothing" alt=":wave:" onerror="window.hacked = true"><script>window.hacked = true</script>`
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'the plan', format: 'org.matrix.custom.html', formatted_body, 'm.mentions': {user_ids: [alice.getUserId()]}})
  const plan = page.locator('.message', {has: page.getByRole('heading', {name: 'Plan'})})
  await plan.locator('li em', {hasText: 'light'}).waitFor()
  await plan.locator('.mention.me', {hasText: 'Alice'}).waitFor()
  assert.equal(await plan.getByRole('link', {name: 'the map'}).getAttribute('href'), 'https://example.com/map')
  assert.equal(await page.evaluate(() => window.hacked), undefined)
  assert.equal(await plan.locator('img, script').count(), 0)
  assert.ok(await page.evaluate(() => document.querySelector('.timeline').scrollWidth <= document.querySelector('.timeline').clientWidth), 'only the code may scroll sideways')
  await shot('formatted')
  await plan.getByRole('button', {name: 'Show what’s hidden'}).click()
  await plan.getByText('It’s Lisbon').waitFor()
  step('formatting from other apps shows, and nothing in it runs')

  await alice.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'the butler did it', format: 'org.matrix.custom.html',
    formatted_body: '<span data-mx-spoiler>the butler did it</span>'})
  await page.getByRole('button', {name: 'Show what’s hidden'}).last().waitFor()
  await until('it to be sent', () => page.locator('.message.mine .spoiler').count())
  let warning
  page.once('dialog', dialog => { warning = dialog.message(); void dialog.dismiss() })
  await (await menuOf(page, 'the butler did it')).getByRole('button', {name: 'Edit'}).click()
  await until('a warning', () => warning)
  assert.match(warning, /spoiler/)
  assert.equal(await box.inputValue(), '', 'nothing may be edited after saying no')
  step('editing warns before it would reveal hidden words')

  await bob.sendTextMessage(roomId, '🎉🎉')
  await page.locator('.text.jumbo', {hasText: '🎉🎉'}).waitFor()
  await bob.sendTextMessage(roomId, 'two\nlines, see https://example.org/x')
  await page.getByRole('link', {name: 'https://example.org/x'}).waitFor()
  await shot('plain')
  step('plain text keeps its lines and links')

  // As on a tablet, where a finger is the main pointer. Whether there's a keyboard shows only once it's used.
  const hint = page.getByRole('dialog').locator('[data-action=reply] kbd')
  const close = async () => {
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state: 'detached'})
  }
  await page.reload()
  await box.waitFor()
  await box.tap()
  await menuOf(page, '🎉🎉')
  await hint.waitFor({state: 'attached'})
  if (await page.evaluate(() => matchMedia('(hover: none)').matches)) assert.equal(await hint.isVisible(), false, 'a phone has no keys')
  await shot('menu-without-keyboard')
  await close()
  await box.tap()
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

  await box.evaluate(element => element.blur())
  await page.keyboard.type('Right away')
  assert.equal(await box.inputValue(), 'Right away')
  await box.fill('')
  step('and what’s typed anywhere goes to the text box')

  await page.setViewportSize({width: 1000, height: 780}) // the list beside the conversation
  const room = page.locator('.rooms > li', {hasText: 'Secret plans'})
  await room.hover()
  await until('the button of the conversation', () => room.locator('.more').evaluate(button => getComputedStyle(button).opacity === '1' && getComputedStyle(button).pointerEvents !== 'none'))
  await shot('tablet-mouse')
  step('a mouse at a tablet shows the button of a conversation')
}
