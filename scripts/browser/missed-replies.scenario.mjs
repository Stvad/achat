// Replies that came while achat was closed or offline, in a thread that was opened before. The engine hears only of
// those that its next sync brings, so achat asks for the others. What's saved shows meanwhile.
import assert from 'node:assert/strict'
import {onScreen, plainText, receiptsIn, sendInThread, until} from './fixture.mjs'

const MORE_THAN_A_SYNC = 40
const MORE_THAN_AN_ANSWER = 130
/** That achat asks for when somebody goes back in a thread. */
const MORE_THAN_A_PAGE = 45

export const run = async ({page, app, gate, context, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const said = async () => (await thread.locator('.message .text').allInnerTexts()).map(text => text.trim())
  const row = text => thread.locator('.message', {has: page.getByText(text, {exact: true})})
  const line = thread.locator('.unread-line')
  const isOpen = () => until('the thread to open', async () => await thread.count() && !(await thread.locator('.timeline[data-opening]').count()))
  const goTo = (...parts) => page.evaluate(to => { location.hash = to }, `#/room/${parts.map(encodeURIComponent).join('/thread/')}`)
  /** The last thing that Alice is known to have read in a thread. */
  const readIn = async root => Object.entries(await receiptsIn(bob, roomId)).find(([, kinds]) => kinds['m.read']?.[alice.getUserId()]?.thread_id === root)?.[0]
  const begin = async (topic, ...answers) => {
    const {event_id: root} = await bob.sendTextMessage(roomId, topic)
    let last
    for (const answer of answers) ({event_id: last} = await sendInThread(bob, roomId, root, answer))
    await goTo(roomId, root)
    await row(answers.at(-1)).waitFor()
    await thread.getByText('Start of the thread').waitFor()
    await until('it to count as read', async () => await readIn(root) === last)
    return {root, last}
  }
  const inTheRoom = async what => {
    for (let i = 0; i < MORE_THAN_A_SYNC; i += 10) await Promise.all(Array.from({length: 10}, (_, j) => plainText(bob, roomId, `${what} ${i + j}.`)))
    await plainText(bob, roomId, `${what}, the last.`)
  }
  const close = () => page.goto(`${app}/push/key`)
  /** Starts achat, and waits until its first sync has brought the newest message. */
  const start = async newest => {
    await page.goto(`${app}/#/`)
    await page.getByRole('link', {name: new RegExp(`Secret plans.*${newest}`, 's')}).waitFor()
  }

  await page.goto(app)
  await signIn()
  await unlock()
  const {root: lunch} = await begin('lunch?', 'noodles', 'or soup')
  await close()
  await sendInThread(bob, roomId, lunch, 'soup it is')
  await inTheRoom('elsewhere')
  await start('elsewhere, the last')
  let failures = 0
  gate.meddle = ({path}) => /\/relations\//.test(path) && failures++ === 0 && {status: 403} // as a firewall says it, without a word about Matrix
  await goTo(roomId, lunch)
  await row('soup it is').waitFor()
  await isOpen()
  assert.deepEqual(await said(), ['lunch?', 'noodles', 'or soup', 'soup it is'])
  await onScreen(line)
  assert.ok((await line.boundingBox()).y > (await row('or soup').boundingBox()).y, 'the line is above what’s new')
  assert.ok(failures > 1)
  gate.meddle = null
  await shot('missed')
  step('a reply that no sync brought is there when its thread opens, also if something on the way refuses at first')

  const {root: trip, last: hills} = await begin('where to?', 'the lake', 'or the hills')
  await close()
  const missed = Array.from({length: MORE_THAN_AN_ANSWER}, (_, i) => `idea ${i}.`)
  for (const idea of missed) await sendInThread(bob, roomId, trip, idea)
  await start(missed.at(-1).replace('.', '\\.'))
  let answer
  const answers = new Promise(resolve => { answer = resolve })
  gate.meddle = ({path}) => !/\/(sync|receipt|read_markers)/.test(path) && {before: () => answers}
  await goTo(roomId, trip)
  await isOpen()
  await row('or the hills').waitFor()
  await row(missed.at(-1)).waitFor()
  await onScreen(line) // at the first of those that are here
  const before = await said()
  assert.deepEqual(before.slice(0, 3), ['where to?', 'the lake', 'or the hills'])
  assert.ok(before.length < missed.length, 'nothing was missing, so this tests nothing')
  await row(missed.at(-1)).dispatchEvent('pointerdown')
  await shot('waiting')
  answer()
  await until('all of it', async () => (await said()).length === missed.length + 3, 30_000)
  assert.deepEqual(await said(), ['where to?', 'the lake', 'or the hills', ...missed])
  // Until then it's above the first of those that were here.
  await until('the line above the first one', async () => /New messages/i.test((await thread.locator('.unread-line, .message .text').allInnerTexts())[3]))
  assert.equal(await readIn(trip), hills, 'they touched it while something was missing, so nothing more counts as read')
  gate.meddle = null
  await shot('filled')
  step('what’s saved shows while the server takes its time, and all of the rest comes in between, unread')

  await close()
  const {event_id: news} = await bob.sendTextMessage(roomId, 'have you heard?')
  const rumours = Array.from({length: MORE_THAN_A_PAGE}, (_, i) => `rumour ${i}.`)
  for (const text of rumours.slice(0, -1)) await sendInThread(bob, roomId, news, text)
  await inTheRoom('unrelated')
  await sendInThread(bob, roomId, news, rumours.at(-1))
  await start(rumours.at(-1).replace('.', '\\.'))
  await goTo(roomId, news)
  await until('all of the thread', async () => {
    await thread.locator('.timeline').evaluate(element => { element.scrollTop = 0 })
    return (await said()).length >= MORE_THAN_A_PAGE && thread.getByText('Start of the thread').isVisible()
  }, 30_000)
  assert.deepEqual(await said(), ['have you heard?', ...rumours])
  step('a thread of which only the newest reply has come begins with what it’s about')

  const {root: gift} = await begin('what does she want?', 'a book')
  await context.setOffline(true)
  await sendInThread(bob, roomId, gift, 'or a plant')
  await inTheRoom('meanwhile')
  await context.setOffline(false)
  await row('or a plant').waitFor({timeout: 40_000})
  assert.deepEqual(await said(), ['what does she want?', 'a book', 'or a plant'])
  step('a thread that stayed open gets what it missed once there’s a connection again')
}
