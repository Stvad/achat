// On an iPhone or iPad, a tap on a notification may only bring achat up where it was. Then achat sees that one has gone, and asks or goes there.
// The system's part is pretended: nobody can tap a notification here.
import assert from 'node:assert/strict'
import {openSettings, plainText, pretendPush, until} from './fixture.mjs'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => {
    if (location.protocol === 'about:') return
    localStorage.setItem('achat.notifications', '{"wanted":true}')
    Object.defineProperty(navigator, 'platform', {get: () => 'MacIntel'})
    Object.defineProperty(navigator, 'maxTouchPoints', {get: () => 5})
    Object.defineProperty(navigator, 'standalone', {get: () => true}) // opened from the home screen
    self.stillThere = []
    if (self.ServiceWorkerRegistration) ServiceWorkerRegistration.prototype.getNotifications = async () => self.stillThere
    let visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', {get: () => visibility})
    self.turn = to => {
      visibility = to
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })
}

export const run = async ({page, app, browserName, alice, bob, signIn, unlock, step, shot}) => {
  if (browserName !== 'chromium') return step('only where pushes can be made')
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(id)
  await page.goto(app)
  await signIn()
  await unlock()
  await page.getByRole('link', {name: /Secret plans/}).click()
  const {event_id: eventId} = await (await plainText(bob, id, 'who brings the boat?')).json()
  await until('what notifications need to be kept', () => page.evaluate(async () => !!await (await self.keptForNotifications.open()).match('/rooms')))
  /** While achat is in the background, a notification is shown, and it's gone when achat comes up `ago` milliseconds later. */
  const comeAfterOne = ago => page.evaluate(async ([roomId, arrived, ago]) => {
    self.turn('hidden')
    await (await self.keptForNotifications.open()).put('/looked', Response.json({at: Date.now() - ago - 1, there: []}))
    await (await self.keptForNotifications.open()).put('/shown', Response.json([{at: Date.now() - ago, tag: `${roomId} room`, roomId, arrived}]))
    self.turn('visible')
  }, [id, eventId, ago])

  await comeAfterOne(60_000)
  const question = page.getByText('Did you tap a notification from Lake house?').filter({visible: true})
  await question.waitFor()
  assert.equal(await question.count(), 1)
  await shot('asks')
  await page.getByRole('button', {name: 'No', exact: true}).filter({visible: true}).click()
  await question.waitFor({state: 'hidden'})
  await comeAfterOne(60_000)
  await page.getByRole('button', {name: 'Open chat'}).filter({visible: true}).click()
  await page.locator(`[data-room="${id}"]`).waitFor()
  await question.waitFor({state: 'hidden'})
  step('it asks whether one that has gone was tapped, and leads there')

  await page.goBack()
  await page.locator(`[data-room="${id}"]`).waitFor({state: 'detached'})
  await comeAfterOne(2000)
  await page.locator(`[data-room="${id}"]`).waitFor()
  step('and goes there by itself right after the notification came')

  await page.goto(`${app}/#/`)
  await openSettings(page)
  const fronts = page.locator('details', {hasText: 'Last times achat came to the front'})
  await fronts.locator('summary').click()
  await fronts.getByText('achat went to the chat, 1 gone, 0 still there').waitFor()
  await fronts.scrollIntoViewIfNeeded()
  await shot('settings')
  step('Settings says what it saw')
}
