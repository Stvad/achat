// The ways to something far back that isn't loaded, what's around it there without all that came after it, and the way back.
import assert from 'node:assert/strict'
import {inTens, onScreen, openRoom, plainText, press, receiptsIn, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'where the view stands: nothing gets lost'

/** An older place loads some 25 on each side by itself, and there have to be more than that. */
const [LINES, OLD] = [91, 40]
/** Nobody has reacted to it otherwise. */
const HERS = OLD + 4
const SECOND_TAP_MS = 400

export const run = async ({page, context, gate, app, alice, bob, signIn, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Old times', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const say = async (body, more, client = bob) => (await (await plainText(client, roomId, body, more)).json()).event_id
  const ids = []
  const sayLine = async i => { ids[i] = await say(`line ${i}.`, {}, i === HERS ? alice : bob) }
  await inTens(OLD, sayLine)
  await sayLine(OLD) // alone: Synapse leaves out what was sent at the same moment, when it's asked what's around a message
  await inTens(LINES - OLD - 1, i => sayLine(OLD + 1 + i))
  /** Which of them were sent at once, so that their order is up to the server. */
  const batchOf = n => (n <= OLD ? Math.floor(n / 10) : 1 + Math.floor((n - 1) / 10))
  const react = (client, eventId, key) => client.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: eventId, key}})
  const {event_id: party} = await react(bob, ids[OLD], '🎉') // long after the message
  await sendInThread(bob, roomId, ids[OLD + 1], 'said in the thread')
  await say('remember this?', {'m.relates_to': {'m.in_reply_to': {event_id: ids[OLD]}}})
  for (let i = 0; i < 4; i++) await say(`after that ${i}.`)
  await alice.sendStateEvent(roomId, 'm.room.pinned_events', {pinned: [ids[OLD]]}, '')

  // What the list of the newest would load is held back, so that it has only what the first sync brought: the old one isn't there yet, however fast this goes.
  // So is what the engine reads by itself for the search, which the open room gets too. What's around the old one comes from before it, or goes forwards.
  const depthOf = token => Number(/^t(\d+)-/.exec(token)[1])
  const {start} = await alice.http.authedRequest('GET', `/rooms/${encodeURIComponent(roomId)}/context/${encodeURIComponent(ids[OLD])}`, {limit: 0})
  gate.meddle = ({path}) => {
    const {pathname, searchParams} = new URL(path, app)
    if (!pathname.endsWith('/messages')) return undefined
    const isAround = searchParams.get('limit') === '40' && (searchParams.get('dir') === 'f' || depthOf(searchParams.get('from')) <= depthOf(start))
    return isAround ? undefined : {before: () => new Promise(() => {})}
  }
  await page.goto(app)
  await signIn()
  const row = text => page.locator('.conversation .message', {has: page.locator('.text', {hasText: new RegExp(`^${text.replace(/[.?]/g, '\\$&')}$`)})})
  const line = n => row(`line ${n}.`)
  const conversation = page.locator('.conversation')
  const timeline = page.locator('.conversation .timeline')
  const isOld = page.getByText('You’re looking at older messages')
  const toNewest = page.getByRole('button', {name: /^Go to the newest message/})
  const back = page.getByRole('button', {name: /^Back to where you were/})
  const isAtNewest = async text => {
    await onScreen(row(text))
    await isOld.waitFor({state: 'detached'})
  }
  const isAtOld = async () => {
    await onScreen(line(OLD))
    await isOld.waitFor()
  }
  const numbers = async () => (await page.locator('.conversation .message .text').allInnerTexts()).flatMap(text => /^line (\d+)\.$/.exec(text)?.[1] ?? []).map(Number)
  /** Of those at both ends, some of the same batch can be still to come. */
  const areWhole = (found, ...gone) => {
    const batches = found.map(batchOf)
    assert.deepEqual(batches, batches.toSorted((a, b) => a - b), 'in order, apart from those that were sent at once')
    const isInside = n => batchOf(n) > batches[0] && batchOf(n) < batches.at(-1)
    assert.deepEqual(found.filter(isInside).toSorted((a, b) => a - b), Array.from({length: LINES}, (_, n) => n).filter(n => isInside(n) && !gone.includes(n)), 'none missing, none twice')
  }
  const quote = row('remember this?').locator('.quote')
  const settled = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  const topOf = row => row.evaluate(element => element.getBoundingClientRect().top)
  /** Remembers where it is at the next tap, and gives what says how far from there it is. Measured only then: if anything is in the way for a moment,
   *  Playwright scrolls to get at what it's to tap. */
  const atNextTap = async row => {
    await row.evaluate(element => document.addEventListener('pointerdown', () => { window.tappedWith = element.getBoundingClientRect().top }, {capture: true, once: true}))
    return async () => {
      await settled()
      return await topOf(row) - await page.evaluate(() => window.tappedWith)
    }
  }

  await openRoom(page, /Old times/)
  await isAtNewest('after that 3.')
  // Until an account has read something in a room, the engine counts nothing as new there.
  await until('the room to be read', async () => Object.keys(await receiptsIn(alice, roomId)).length > 0)
  // Not at the end, where new messages would be followed.
  await timeline.evaluate(element => { element.scrollTop -= 120 })
  await toNewest.waitFor()
  await onScreen(quote)
  assert.equal(await line(OLD).count(), 0, 'it must not be loaded yet for this to mean anything')
  const movedSinceQuote = await atNextTap(row('remember this?'))
  await quote.click()
  await isAtOld()
  await shot('older-place')
  const known = await numbers()
  areWhole(known)
  const [lowest, highest] = [Math.min(...known), Math.max(...known)]
  assert.ok(lowest > 0 && highest < LINES - 1, 'and not all there are')
  await line(OLD).getByRole('button', {name: /🎉/}).waitFor()
  await line(OLD + 1).getByRole('link', {name: /1 reply/}).waitFor()
  step('a quote of an old message shows it among those around it, with reactions that came long after it, and its thread')

  const readBefore = JSON.stringify(await receiptsIn(alice, roomId))
  await say('something new')
  await until('the number of new ones', async () => /, 1 new$/.test(await back.getAttribute('aria-label')))
  assert.equal(await row('something new').count() + await toNewest.count(), 0)
  await react(bob, ids[OLD + 2], '👀')
  await line(OLD + 2).getByRole('button', {name: /👀/}).waitFor()
  await bob.redactEvent(roomId, party)
  await line(OLD).getByRole('button', {name: /🎉/}).waitFor({state: 'detached'})
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: '* a better line', 'm.new_content': {msgtype: 'm.text', body: 'a better line'}, 'm.relates_to': {rel_type: 'm.replace', event_id: ids[OLD + 3]}})
  await row('a better line').waitFor()
  await bob.redactEvent(roomId, ids[OLD + 3])
  await row('a better line').waitFor({state: 'detached'})
  await context.setOffline(true)
  await bob.redactEvent(roomId, ids[OLD - 2])
  await say('said while you were away')
  await onScreen(line(OLD))
  await context.setOffline(false)
  await line(OLD - 2).waitFor({state: 'detached'})
  await until('the number of both', async () => /, 2 new$/.test(await back.getAttribute('aria-label')))
  await shot('news-elsewhere')
  step('new messages only count on the button, and what changes there shows at once, or as soon as there’s a connection again')

  /** Goes near an end and says whether what's in view stays there while more is loaded beyond. */
  const staysWhileLoading = async (end, isMore) => {
    const [id, before] = await timeline.evaluate((element, end) => {
      element.scrollTop = end === 'top' ? 300 : element.scrollHeight - element.clientHeight - 300
      const row = [...element.querySelectorAll('.message')].find(each => each.getBoundingClientRect().top > 200)
      return [row.dataset.event, row.getBoundingClientRect().top]
    }, end)
    await until(`more at the ${end}`, isMore)
    const after = await page.locator(`[data-event="${id}"]`).evaluate(element => element.getBoundingClientRect().top)
    assert.ok(Math.abs(after - before) < 3, `at the ${end}, what was at ${before} must stay there, and is at ${after}`)
  }
  await staysWhileLoading('top', async () => Math.min(...await numbers()) < lowest)
  await staysWhileLoading('bottom', async () => Math.max(...await numbers()) > highest)
  areWhole(await numbers(), OLD - 2, OLD + 3)
  assert.equal(JSON.stringify(await receiptsIn(alice, roomId)), readBefore, 'nothing counts as read')
  step('scrolling loads more both ways, without holes, and nothing counts as read')

  await press(back)
  const wentBack = Date.now()
  await isOld.waitFor({state: 'detached'})
  await until('the quote to be where it was', async () => Math.abs(await movedSinceQuote()) < 2)
  await toNewest.waitFor()
  assert.equal(await back.count(), 0)
  await shot('went-back')
  await until('the next press not to count as the second half of a double tap', () => Date.now() - wentBack > SECOND_TAP_MS)
  await toNewest.click()
  await isAtNewest('said while you were away')
  await until('the button to go', async () => await toNewest.count() === 0)
  step('the button leads back to where you were, and then to the newest message')

  // Also of something that's deleted while nobody looks there.
  const deletionsHeard = () => gate.heardOf(roomId, 'm.room.redaction').length
  const before = deletionsHeard()
  await bob.redactEvent(roomId, ids[OLD + 5])
  await until('achat to hear of it', () => deletionsHeard() > before)
  assert.equal(await line(OLD).count(), 0, 'it must not be loaded yet for this to mean anything')
  await page.getByRole('region', {name: 'Pinned', exact: true}).getByRole('button', {name: /line/}).click()
  await isAtOld()
  await line(OLD).getByText('Pinned', {exact: true}).waitFor()
  await line(OLD + 6).waitFor()
  assert.equal(await line(OLD - 2).count() + await line(OLD + 3).count() + await line(OLD + 5).count() + await line(OLD).getByRole('button', {name: /🎉/}).count(), 0, 'what was deleted stays away')
  step('the line under the header leads to a pinned message far back, where what was deleted meanwhile stays away')

  /** Scrolls a little, and gives what says that it's still like that as at the next tap. */
  const readOn = async () => {
    await timeline.evaluate(element => { element.scrollTop += 90 })
    await settled()
    const moved = await atNextTap(line(OLD))
    return async () => {
      const by = await moved()
      assert.ok(Math.abs(by) < 3, `it must still be where it was, and not ${by} from there`)
    }
  }
  const isStillThere = await readOn()
  const thread = page.locator('.thread')
  await line(OLD + 1).getByRole('link', {name: /1 reply/}).click()
  await thread.getByText('said in the thread').waitFor()
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await thread.waitFor({state: 'detached'})
  await isStillThere()
  await page.goBack()
  await isAtNewest('said while you were away')
  await page.goForward()
  await isAtOld()
  await page.reload()
  await isAtOld()
  step('a thread leads back to the same place there, going back to the newest, and reloading stays')

  await page.setViewportSize({width: 1400, height: 844})
  await onScreen(line(OLD))
  const isUnmoved = await readOn()
  await line(OLD + 1).getByRole('link', {name: /1 reply/}).click()
  await thread.getByText('said in the thread').waitFor()
  await isUnmoved()
  await shot('beside-a-thread')
  await bob.sendTyping(roomId, true, 10_000)
  const [notice, typing] = [conversation.locator('.older-place'), conversation.locator('.typing')]
  await typing.waitFor()
  const [above, below] = [await notice.boundingBox(), await typing.boundingBox()]
  assert.ok(above.y + above.height <= below.y, `who is typing, at ${below.y}, must not lie over what says that these are older messages, down to ${above.y + above.height}`)
  await shot('somebody-types')
  await conversation.getByRole('textbox', {name: 'Message'}).focus()
  await page.keyboard.press('Escape')
  await isAtNewest('said while you were away')
  await thread.getByText('said in the thread').waitFor()
  await page.setViewportSize({width: 390, height: 844})
  step('a thread stays open beside it, whichever messages show')

  await page.evaluate(() => { location.hash = '#/' })
  const entry = page.getByRole('link', {name: /Old times/})
  await entry.waitFor()
  await react(bob, ids[HERS], '❤️')
  await entry.getByLabel('New reaction').waitFor()
  await openRoom(page, /Old times/)
  const toReaction = page.getByRole('button', {name: /with a new reaction$/})
  await toReaction.waitFor()
  await shot('button')
  // Only the page itself can't miss it: what has the ring is over as soon as it's on the screen, and the rest is the ring fading.
  await page.evaluate(() => {
    window.ringed = new Set()
    const look = () => document.querySelectorAll('.message [data-new]').forEach(chip => window.ringed.add(chip.textContent))
    look()
    new MutationObserver(look).observe(document.body, {subtree: true, childList: true, attributeFilter: ['data-new']})
  })
  assert.equal(await line(HERS).count(), 0, 'it must not be loaded yet for this to mean anything')
  await toReaction.click()
  await onScreen(line(HERS))
  await until('a ring around the emoji', () => page.evaluate(() => window.ringed.has('❤️ 1')))
  await shot('at-the-reaction')
  await toReaction.waitFor({state: 'detached'})
  await back.waitFor()
  step('a button leads to a reaction that you haven’t seen, and once it’s on the screen you have')
}
