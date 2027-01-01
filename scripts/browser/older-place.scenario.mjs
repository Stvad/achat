// Looking at an old message among those around it, without loading all that came after it.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {onScreen, openRoom, plainText, pressLong, receiptsIn, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'where the view stands: nothing gets lost'

export const run = async ({page, context, gate, app, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Old times', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const ids = []
  const say = async body => {
    const {event_id: id} = await (await plainText(bob, roomId, body)).json()
    ids.push(id)
    return id
  }
  const LINES = 170
  const OLD = 60
  const PHOTO = OLD + 4
  const {content_uri: url} = await bob.uploadContent(readFileSync('public/icon-192.png'), {type: 'image/png', name: 'icon.png'})
  const sendPhoto = async () => ids.push((await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: 'icon.png', url, info: {mimetype: 'image/png', w: 192, h: 192}})).event_id)
  for (let i = 0; i < LINES; i++) await (i === PHOTO ? sendPhoto() : say(`line ${i}.`))
  const react = (client, eventId, key) => client.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: eventId, key}})
  const {event_id: party} = await react(bob, ids[OLD], '🎉') // long after the message
  await sendInThread(bob, roomId, ids[OLD + 1], 'said in the thread')
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'remember this?', 'm.relates_to': {'m.in_reply_to': {event_id: ids[OLD]}}})

  // The engine also reads all of a room's history by itself, for the search, and the open room gets that too.
  const around = Promise.withResolvers()
  let isAsked = false
  gate.meddle = ({path}) => {
    if (/\/messages\?/.test(path) && !/[?&]limit=40(&|$)/.test(path)) return {before: () => new Promise(() => {})}
    if (!/\/context\//.test(path) || !decodeURIComponent(path).includes(ids[OLD])) return undefined
    isAsked = true
    return {before: () => around.promise}
  }
  await page.goto(app)
  await signIn()
  await unlock()
  const row = text => page.locator('.conversation .message', {has: page.locator('.text', {hasText: new RegExp(`^${text.replace(/[.?]/g, '\\$&')}$`)})})
  const line = n => row(`line ${n}.`)
  const conversation = page.locator('.conversation')
  const timeline = page.locator('.conversation .timeline')
  const isOld = page.getByText('You’re looking at older messages')
  const toNewest = page.getByRole('button', {name: 'Go to the newest message'})
  const back = page.getByRole('button', {name: 'Back to where you were'})
  const box = page.getByLabel('Message', {exact: true})
  const send = page.getByRole('button', {name: 'Send'})
  const isAtNewest = async (text = 'remember this?') => {
    await onScreen(row(text))
    await isOld.waitFor({state: 'detached'})
  }
  const isAtOld = async () => {
    await onScreen(line(OLD))
    await isOld.waitFor()
  }
  const numbers = async () => (await page.locator('.conversation .message .text').allInnerTexts()).flatMap(text => /^line (\d+)\.$/.exec(text)?.[1] ?? []).map(Number)
  const areWhole = found => assert.deepEqual(found, Array.from(found, (_, i) => found[0] + i), 'none missing, none twice, in order')
  const goThere = async () => {
    await row('remember this?').locator('.quote').click()
    await isAtOld()
  }

  await openRoom(page, /Old times/)
  await isAtNewest()
  assert.equal(await line(OLD).count(), 0, 'it must not be loaded yet for this to mean anything')
  // Until an account has read something in a room, the engine counts nothing as new there.
  await until('the room to be read', async () => Object.keys(await receiptsIn(alice, roomId)).length > 0)
  await row('remember this?').locator('.quote').click()
  await until('the server to be asked', () => isAsked)
  await page.getByRole('heading', {name: 'Old times'}).getByRole('link').click()
  await page.locator('.panel').waitFor()
  const over = page.url()
  const hasThem = page.waitForResponse(/\/context\//)
  around.resolve()
  await hasThem
  assert.equal(page.url(), over, 'what was opened meanwhile must stay open')
  await page.goBack()
  await isAtOld()
  await shot('older-place')
  areWhole((await numbers()).filter(n => n > PHOTO))
  assert.equal(await line(LINES - 1).count(), 0)
  step('a quote of an old message shows it among those around it')

  await line(OLD).getByRole('button', {name: /🎉/}).waitFor()
  await line(OLD + 1).getByRole('link', {name: /1 reply/}).waitFor()
  step('also with reactions that came long after it, and with its thread')

  const readBefore = JSON.stringify(await receiptsIn(alice, roomId))
  await say('something new')
  await until('the number of new ones', async () => /1 new/.test(await back.getAttribute('aria-label')))
  assert.equal(await row('something new').count(), 0)
  await react(bob, ids[OLD + 2], '👀')
  await line(OLD + 2).getByRole('button', {name: /👀/}).waitFor()
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: '* a better line', 'm.new_content': {msgtype: 'm.text', body: 'a better line'}, 'm.relates_to': {rel_type: 'm.replace', event_id: ids[OLD + 3]}})
  await row('a better line').waitFor()
  await bob.redactEvent(roomId, ids[OLD + 3])
  await row('a better line').waitFor({state: 'detached'})
  await shot('news-elsewhere')
  step('new messages only count on the button, and what changes there shows at once')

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
  const [firstShown, lastShown] = [(await numbers())[0], (await numbers()).at(-1)]
  await staysWhileLoading('top', async () => (await numbers())[0] < firstShown)
  await staysWhileLoading('bottom', async () => (await numbers()).at(-1) > lastShown)
  await until('it all, up to the last', async () => {
    await timeline.evaluate(element => { element.scrollTop = element.scrollHeight })
    return page.getByRole('button', {name: 'Go on to the newest messages'}).count()
  }, 30_000)
  await until('it all, back to the first', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    return line(0).count()
  }, 30_000)
  assert.deepEqual(await numbers(), Array.from({length: LINES}, (_, i) => i).filter(i => i !== OLD + 3 && i !== PHOTO))
  assert.equal(JSON.stringify(await receiptsIn(alice, roomId)), readBefore, 'nothing counts as read')
  step('scrolling loads more both ways, without holes, and nothing counts as read')

  await timeline.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.getByRole('button', {name: 'Go on to the newest messages'}).click()
  await isAtNewest('something new')
  await onScreen(row('something new'))
  step('at the end, reading goes on among the newest')

  await goThere()
  const settled = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  /** Scrolls a little, and gives what says that it's still like that. */
  const readOn = async () => {
    await timeline.evaluate(element => { element.scrollTop += 90 })
    await settled()
    const y = (await line(OLD).boundingBox()).y
    return async () => {
      await settled()
      assert.ok(Math.abs((await line(OLD).boundingBox()).y - y) < 3, `it must still be at ${y}, not at ${(await line(OLD).boundingBox()).y}`)
    }
  }
  const isStillThere = await readOn()
  await line(OLD + 1).getByRole('link', {name: /1 reply/}).click()
  const thread = page.locator('.thread')
  await thread.getByText('said in the thread').waitFor()
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await thread.waitFor({state: 'detached'})
  await isStillThere()
  await (await pressLong(page, line(OLD).locator('.bubble'))).getByRole('button', {name: 'Remind me'}).click()
  await page.locator('.panel').getByRole('button', {name: /In an hour/}).waitFor()
  await page.goBack()
  await isAtOld()
  await page.locator(`[data-event="${ids[PHOTO]}"] img`).click()
  await page.locator('.panel img').first().waitFor()
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await isAtOld()
  await (await pressLong(page, page.locator(`[data-event="${ids[PHOTO]}"] .bubble`))).getByRole('button', {name: 'Forward'}).click()
  await page.locator('.panel').getByRole('button', {name: /Old times/}).waitFor()
  await page.goBack()
  await isAtOld()
  step('threads, reminders, photos and forwarding work from there, and lead back there')

  await line(OLD).getByRole('button', {name: /🎉/}).click()
  await line(OLD).getByRole('button', {name: /🎉 2/}).waitFor()
  await (await pressLong(page, line(OLD).locator('.bubble'))).getByRole('button', {name: 'Reply', exact: true}).click()
  await box.fill('I do')
  await send.click()
  await isAtNewest('I do')
  const answer = await until('Bob to get the answer', () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === 'I do'))
  assert.equal(answer.replyEventId, ids[OLD])
  step('an answer to an old message goes out, and takes you to the newest')

  await goThere()
  await page.goBack()
  await isAtNewest('I do')
  await page.goForward()
  await isAtOld()
  await page.reload()
  await isAtOld()
  step('going back leads to the newest, and reloading stays')

  await line(OLD).getByRole('button', {name: /🎉 2/}).waitFor()
  await bob.redactEvent(roomId, party)
  await line(OLD).getByRole('button', {name: /🎉 2/}).waitFor({state: 'detached'})
  assert.equal(await line(OLD).getByRole('button', {name: /🎉/}).count(), 1)
  step('a reaction that only the server knew goes when it’s taken back')

  await bob.redactEvent(roomId, ids[OLD + 5])
  await line(OLD + 5).waitFor({state: 'detached'})
  await toNewest.click()
  await isAtNewest('I do')
  await goThere()
  assert.equal(await line(OLD + 5).count(), 0)
  step('what was deleted meanwhile stays away')

  await context.setOffline(true)
  await bob.redactEvent(roomId, ids[OLD - 2])
  await say('said while you were away')
  await onScreen(line(OLD))
  await context.setOffline(false)
  await line(OLD - 2).waitFor({state: 'detached'})
  await until('its number', async () => / new/.test(await back.getAttribute('aria-label')))
  step('what happened while offline shows once there’s a connection')

  await toNewest.or(back).click()
  // Back is where the quote was tapped, and the browser may have scrolled for that.
  await row('said while you were away').scrollIntoViewIfNeeded()
  await isAtNewest('said while you were away')
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'and this?', 'm.relates_to': {'m.in_reply_to': {event_id: ids[10]}}})
  const [asked, answered] = [Promise.withResolvers(), Promise.withResolvers()]
  gate.meddle = ({path}) => {
    if (!/\/context\//.test(path) || !decodeURIComponent(path).includes(ids[10])) return undefined
    asked.resolve()
    return {before: () => answered.promise}
  }
  await row('and this?').locator('.quote').click()
  await asked.promise
  await box.fill('never mind')
  await send.click()
  await onScreen(row('never mind'))
  const isAnswered = page.waitForResponse(/\/context\//)
  answered.resolve()
  await isAnswered
  await settled()
  await onScreen(row('never mind'))
  assert.equal(await isOld.count(), 0)
  gate.meddle = null
  step('sending something while achat looks for a message stays among the newest')
  await goThere()

  await page.setViewportSize({width: 1400, height: 844})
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
  step('a thread stays open beside it, whichever messages show')
}
