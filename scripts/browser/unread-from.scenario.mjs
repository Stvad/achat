// Marking a conversation as unread from a message on, on this device and on another one.
import assert from 'node:assert/strict'
import playwright from 'playwright'
import {fillSignIn, menuOf, openRoom, plainText, until} from './fixture.mjs'

export const run = async ({page, app, gate, alice, bob, me, homeserver, browserName, signIn, step, shot}) => {
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(id)
  for (let i = 1; i <= 60; i++) await plainText(i % 10 ? bob : alice, id, `line ${i}.`)
  const mark = async () => (await fetch(`${homeserver}/_matrix/client/v3/user/${encodeURIComponent(alice.getUserId())}/rooms/${encodeURIComponent(id)}/account_data/m.marked_unread`,
    {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()

  const text = (on, body) => on.locator('.message', {hasText: body})
  const row = on => on.getByRole('link', {name: /Lake house/})
  const dot = on => row(on).getByLabel('Marked unread')
  const isInView = async (on, body) => await text(on, body).count() && text(on, body).evaluate(element => {
    const [{top, bottom}, frame] = [element.getBoundingClientRect(), document.querySelector('.timeline').getBoundingClientRect()]
    return top >= frame.top && bottom <= frame.bottom
  })
  const newestIn = on => on.getByRole('button', {name: 'Go to the newest message'})
  const toEnd = async on => {
    await newestIn(on).click()
    await newestIn(on).waitFor({state: 'detached'})
  }
  const toList = () => page.getByRole('link', {name: 'Back to rooms'}).click()
  const readAll = async on => {
    await openRoom(on, /Lake house/)
    const newest = newestIn(on)
    await until('it to open', async () => await on.locator('.message').count() && !(await on.locator('.timeline[data-opening]').count()))
    if (await newest.count()) await toEnd(on)
  }
  const markFrom = async (on, body) => {
    await text(on, body).evaluate(element => element.scrollIntoView({block: 'center'}))
    await (await menuOf(on, body)).getByRole('button', {name: 'Mark as unread from here'}).click()
    await dot(on).waitFor()
  }
  /** Until achat has heard that the mark is gone, it opens there again. */
  const untilItKnows = () => until('achat to hear that the mark is gone', () => gate.heardOf(id, 'm.marked_unread').at(-1)?.unread === false)
  const isAtLine = async (on, body) => {
    await on.locator('.unread-line').waitFor()
    assert.ok((await on.locator('.unread-line').evaluate(line => line.nextElementSibling.innerText)).includes(body))
    await until(`“${body}” to be on screen`, () => isInView(on, body))
  }
  const opensAt = async (on, body) => {
    await openRoom(on, /Lake house/)
    await isAtLine(on, body)
  }

  await page.goto(app)
  await signIn()
  await readAll(page)
  await markFrom(page, 'line 30.')
  await shot('marked')
  await opensAt(page, 'line 30.')
  await shot('opened')
  await until('the mark to go', async () => (await mark()).unread === false)
  await toEnd(page)
  await toList()
  await row(page).waitFor() // or there's no dot only because there's no list yet
  await dot(page).waitFor({state: 'detached'})
  await untilItKnows()
  await openRoom(page, /Lake house/)
  await until('the end', () => isInView(page, 'line 60.'))
  assert.equal(await page.locator('.unread-line').count(), 0)
  step('a conversation marked as unread from a message on opens there again, once')

  const browser = await playwright[browserName].launch()
  try {
    const other = await (await browser.newContext({viewport: {width: 1280, height: 800}})).newPage()
    await other.goto(app)
    await fillSignIn(other, gate.url, me)
    await row(other).waitFor()
    await readAll(other)
    // It's open on the phone all the while.
    await markFrom(other, 'line 40.')
    await until('it to lead back to the list, or the next message would mark it as read', () => new URL(other.url()).hash === '#/')
    await isAtLine(page, 'line 40.')
    await plainText(bob, id, 'one more')
    await text(page, 'one more').waitFor({state: 'attached'})
    assert.equal((await mark()).unread, true, 'being in sight somewhere else doesn’t undo it')
    await text(page, 'line 41.').locator('.bubble').click()
    await until('the mark to go', async () => (await mark()).unread === false)
    step('where it’s open on another device, it goes there too, and stays unread until somebody touches it')

    await untilItKnows() // or it goes on taking the mark away, also a new one
    await toEnd(page)
    await toList()
    await until('the phone to have told what was read there', () => ![...gate.unanswered].some(({url}) => /\/(read_markers|receipt|m\.marked_unread)/.test(url)))
    await readAll(other)
    await markFrom(other, 'line 35.')
    await dot(page).waitFor()
    await opensAt(page, 'line 35.')
    await dot(other).waitFor({state: 'detached'})
    step('it opens there on another device, and that takes the mark away here')
  } finally {
    await browser.close()
  }
}
