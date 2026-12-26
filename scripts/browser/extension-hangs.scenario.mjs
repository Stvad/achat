// An extension that never comes back from its work. Nobody may be kept from their messages by it.
import {openRoom, until} from './fixture.mjs'

const CODE = `/** @name Hangs */
export default ({textLinksFacet}) => textLinksFacet.of({id: 'hangs', find: () => { for (;;); }})`

export const run = async ({browserName, context, openAgain, page, app, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()]})
  await alice.joinRoom(roomId)
  await bob.sendTextMessage(roomId, 'still here')
  const {event_id: event} = await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source: CODE}})
  await bob.sendStateEvent(roomId, 'dev.achat.room.extension', {event}, 'one')
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Workshop/)
  await page.getByRole('link', {name: 'This conversation has an extension'}).click()
  await page.getByRole('button', {name: 'Turn on'}).click({noWaitAfter: true})
  // A busy computer can take a second to answer, but not five.
  const answers = () => Promise.race([page.evaluate(() => true).catch(() => false), new Promise(resolve => setTimeout(resolve, 5000))])
  await until('achat to hang', async () => !(await answers()), 30_000)
  step('it hangs')

  // WebKit opens no other page beside one that hangs, so there it's closed and opened again. In Chromium it stays.
  let next
  if (browserName === 'webkit') {
    await context.close()
    next = await (await openAgain()).newPage()
  } else next = await context.newPage()
  await next.goto(app)
  const [taking, room] = [next.getByRole('button', {name: 'Use it here'}), next.getByRole('link', {name: /Workshop/})]
  await taking.or(room).first().waitFor()
  if (await taking.count()) await taking.click()
  await room.click({timeout: 60_000}) // the page that hangs gets time to answer
  await next.locator('.message', {hasText: 'still here'}).waitFor()
  await next.getByRole('main').getByRole('heading').getByRole('link').click()
  await next.getByRole('link', {name: 'Extensions', exact: true}).click()
  await next.getByRole('heading', {name: 'Hangs'}).waitFor()
  await next.getByRole('status').getByText('achat got stuck').waitFor()
  await shot('stuck', next)
  step('at the next start it’s off, and the messages are there')
}
