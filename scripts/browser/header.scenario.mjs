// The header of a chat: it says so when the chat isn't encrypted, and otherwise nothing about that.
import assert from 'node:assert/strict'
import {encryption, openRoom, plainText, receiptsIn, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'widths and signs: what the header says has fast tests'

const LONG = 'Everybody who helps with the garden behind the old school on weekends'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const me = alice.getUserId()
  const {room_id: openId} = await bob.createRoom({name: LONG, invite: [me]})
  await alice.joinRoom(openId)
  const {event_id: rootId} = await (await plainText(bob, openId, 'who brings the rake?')).json()
  const {event_id: replyId} = await sendInThread(bob, openId, rootId, 'I do')
  await page.goto(app)
  await signIn()
  await unlock()

  const header = page.locator('.conversation > header')
  const warning = header.getByText('Not encrypted')
  const threads = header.getByRole('button', {name: /^Threads(, |$)/})
  const isWhole = async (what, within) => {
    await what.waitFor()
    const [box, around, needs] = await Promise.all([what.boundingBox(), within.boundingBox(), what.evaluate(element => element.scrollWidth)])
    return box.x >= around.x && box.x + box.width <= around.x + around.width && needs <= Math.ceil(box.width)
  }
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()

  await openRoom(page, new RegExp(LONG))
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({width, height: 844})
    await shot(`open-${width}`)
    assert.ok(await isWhole(warning, header), `at ${width} px a long name must leave the warning whole`)
    assert.ok((await header.getByRole('link', {name: LONG}).boundingBox()).width > 60, `at ${width} px the name must still be there`)
    assert.ok(await isWhole(threads, header), `at ${width} px a long name must leave the way to the threads whole`)
    const [icon, name] = await Promise.all([threads, header.locator('.name')].map(each => each.boundingBox()))
    assert.ok(icon.y < name.y + name.height && name.y < icon.y + icon.height, `at ${width} px it must be in the same row as the name`)
  }
  // As the controls of an extension, which can be of any width.
  await threads.evaluate(link => { for (let i = 0; i < 3; i++) link.after(Object.assign(document.createElement('span'), {id: 'more', className: 'chip', textContent: 'By an extension'})) })
  await page.setViewportSize({width: 320, height: 844})
  assert.ok(await isWhole(warning, header), 'other controls in the header must leave the warning whole')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320, 'nor may they make the page wider than the screen')
  await shot('crowded')
  await page.evaluate(() => document.querySelectorAll('#more').forEach(chip => chip.remove()))
  await page.setViewportSize({width: 390, height: 844})
  await warning.click()
  await page.getByText('Not encrypted: whoever runs the servers').waitFor()
  await shot('about-open')
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  step('that a chat isn’t encrypted is never pushed out by its name, and a tap says what it means')

  await page.getByRole('link', {name: /1 reply/}).click()
  const thread = page.getByRole('region', {name: 'Thread'})
  const above = thread.locator('header')
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height: 844})
    for (const what of [above.getByText('Not encrypted'), above.getByRole('heading').getByText('Thread'), above.getByRole('button', {name: 'All threads'})]) assert.ok(await isWhole(what, above), `at ${width} px`)
  }
  await shot('thread')
  await until('the reply to count as read', async () => (await receiptsIn(alice, openId))[replyId]?.['m.read']?.[me]?.thread_id === rootId)
  await thread.getByRole('button', {name: 'Back to the conversation'}).click()
  step('a thread that covers the chat says it too')

  // Each word that was ever there, because a wrong one would be gone again a moment later.
  await page.evaluate(() => {
    window.said = new Set()
    const read = () => document.querySelectorAll('.conversation > header').forEach(header => window.said.add(header.textContent))
    new MutationObserver(read).observe(document.body, {subtree: true, childList: true, characterData: true})
  })
  await back()
  await bob.createRoom({name: 'New and secret', invite: [me], initial_state: [encryption]})
  await openRoom(page, /New and secret/)
  await page.getByRole('button', {name: 'Accept'}).click()
  await page.getByRole('textbox', {name: 'Message'}).waitFor()
  await header.getByRole('link', {name: 'New and secret'}).click()
  await page.getByText('Encrypted: only the people in this chat').waitFor()
  const said = await page.evaluate(() => [...window.said].filter(words => !words.includes('Everybody')))
  assert.ok(said.length > 0 && said.every(words => !words.includes('Not encrypted')), `It said ${said}`)
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await back()
  step('an encrypted chat is at no moment called not encrypted, also right after joining')

  await openRoom(page, new RegExp(LONG))
  await warning.waitFor()
  await bob.sendStateEvent(openId, encryption.type, encryption.content, '')
  await warning.waitFor({state: 'detached'})
  step('the warning goes once somebody turns encryption on')

  await back()
  const {room_id: otherId} = await bob.createRoom({name: 'Choir', invite: [me]})
  const {room_id: mutedId} = await bob.createRoom({name: 'Market', invite: [me]})
  await alice.setRoomMutePushRule('global', mutedId, true)
  for (const id of [otherId, mutedId]) await alice.joinRoom(id)
  await page.getByRole('link', {name: /Choir/}).waitFor()
  await openRoom(page, /Choir/)
  await page.getByRole('textbox', {name: 'Message'}).waitFor()
  await back()
  await openRoom(page, new RegExp(LONG))
  const way = header.getByRole('link', {name: 'Back to rooms'})
  const badge = way.locator('.badge')
  const places = async () => JSON.stringify(await Promise.all([way, header.locator('.name')].map(each => each.boundingBox())))
  const atFirst = await places()
  const waiting = () => page.evaluate(() => Number(/^\((\d+)\)/.exec(document.title)?.[1] ?? 0))
  const count = async () => (await badge.count() ? Number(await badge.innerText()) : 0)
  const [before, inThisChat] = [await count(), await waiting() - await count()]
  await plainText(bob, mutedId, 'nobody is told')
  for (let i = 0; i < 12; i++) await plainText(bob, otherId, `la ${i}`)
  await until('the count', async () => await count() === before + 12, 20_000)
  await until('the tab to say the same', async () => await waiting() - inThisChat === before + 12)
  await shot('waiting')
  await badge.evaluate(element => { element.textContent = '99+' })
  await shot('waiting-many')
  assert.equal(await places(), atFirst, 'nothing in the header may move when the count comes or grows')
  const [number, name] = await Promise.all([badge.boundingBox(), header.locator('.name').boundingBox()])
  assert.ok(number.x + number.width < name.x, `the longest count must leave the name alone: ${number.x + number.width} of ${name.x}`)
  await page.setViewportSize({width: 1280, height: 844})
  assert.ok(!await badge.isVisible(), 'the list is in sight there')
  await page.setViewportSize({width: 390, height: 844})
  step('the way back says how much waits in other chats, as the browser’s tab does, and moves nothing')

  const inHeader = async () => JSON.stringify(await Promise.all([threads, header.locator('.name')].map(each => each.boundingBox())))
  await header.getByRole('button', {name: 'Threads', exact: true}).waitFor()
  await shot('no-new-replies')
  const withoutNews = await inHeader()
  await sendInThread(bob, openId, rootId, 'and a hose')
  await header.getByRole('button', {name: 'Threads, 1 new', exact: true}).getByText('1', {exact: true}).waitFor()
  await shot('new-reply')
  assert.equal(await inHeader(), withoutNews, 'nothing in the header may move when a number of new replies comes')
  step('the way to the threads is always there, and the number on it moves nothing')

  await badge.click()
  await page.getByRole('link', {name: /Choir/}).waitFor()
}
