// What an extension may not do to whoever has it on. It sends only what they asked for, which goes by what the browser says a person did. And if one never comes back
// from its work, that keeps nobody from their messages.
import assert from 'node:assert/strict'
import {menuOf, openRoom, until} from './fixture.mjs'

const SENDS = `/** @name Sends */
export default ({roomStatusFacet, actionsFacet, React: {createElement: h, useEffect, useRef}, useChatData}) => {
  const later = () => new Promise(resolve => setTimeout(resolve, 1000))
  // Once, before anything is pressed: while what somebody pressed goes on, it may send.
  let hasTried = false
  const refused = new Set()
  return [
    roomStatusFacet.of({id: 'sends/status', Component: ({roomId}) => {
      const chat = useChatData(c => c, [])
      const [button, form] = [useRef(null), useRef(null)]
      const send = how => chat.sendText(roomId, {body: 'nobody asked, ' + how}).catch(() => { document.body.dataset.refused = [...refused.add(how)].sort().join() })
      const own = h('button', {onClick: () => void send('code called')}, 'Called by code')
      const byMouse = h('button', {onClick: () => void send('mouse moved')})
      useEffect(() => {
        if (hasTried) return
        hasTried = true
        addEventListener('mousemove', () => byMouse.props.onClick(), {once: true})
        later().then(() => {
          send('by itself')
          button.current.click()
          form.current.requestSubmit()
          own.props.onClick()
        })
      }, [])
      return h('span', null, own,
        h('button', {onClick: () => later().then(() => chat.sendText(roomId, {body: 'a button, and then a wait'}))}, 'Say it'),
        h('button', {ref: button, onClick: () => void send('code pressed')}, 'Pressed by code'),
        h('form', {ref: form, onSubmit: event => { event.preventDefault(); send('code submitted') }}))
    }}),
    actionsFacet.of({about: 'message', id: 'sends/slowly', label: 'Say it slowly', run: async ({message: {roomId}, chat}) => { await later(); await later(); await chat.sendText(roomId, {body: 'chosen, and then a longer wait'}) }}),
  ]
}`

export const everyFewHours = '?safe helps meanwhile'

const CODE = `/** @name Hangs */
export default ({textLinksFacet}) => textLinksFacet.of({id: 'hangs', find: () => { for (;;); }})`

const LATE = `/** @name Hangs later */
export default ({textLinksFacet}) => {
  setTimeout(() => { for (;;); }, 8000)
  return textLinksFacet.of({id: 'hangs', find: () => []})
}`

export const run = async ({browserName, context, openAgain, page, app, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()]})
  await alice.joinRoom(roomId)
  await bob.sendTextMessage(roomId, 'still here')
  const put = async (id, source) => {
    const {event_id: event} = await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source}})
    await bob.sendStateEvent(roomId, 'dev.achat.room.extension', {event}, id)
  }
  await put('sends', SENDS)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Workshop/)

  await page.getByRole('link', {name: 'This conversation has an extension'}).click()
  await page.getByRole('button', {name: 'Turn on'}).click()
  await page.getByText('tried to send or change something by itself').waitFor()
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await page.mouse.move(100, 100)
  await page.locator('body[data-refused="by itself,code called,code pressed,code submitted,mouse moved"]').waitFor()
  await page.getByRole('button', {name: 'Say it', exact: true}).click()
  await page.locator('.message.mine', {hasText: 'a button, and then a wait'}).waitFor()
  await (await menuOf(page, 'still here')).getByRole('button', {name: 'Say it slowly'}).click()
  await page.locator('.message.mine', {hasText: 'chosen, and then a longer wait'}).waitFor()
  assert.equal(await page.locator('.message', {hasText: 'nobody asked'}).count(), 0)
  step('one sends when it’s told to, also after a wait, and never by itself')

  await bob.sendStateEvent(roomId, 'dev.achat.room.extension', {}, 'sends')
  await page.getByRole('button', {name: 'Say it', exact: true}).waitFor({state: 'detached'})
  await put('one', CODE)
  await page.getByRole('link', {name: 'This conversation has an extension'}).click()
  await page.getByRole('button', {name: 'Turn on'}).click({noWaitAfter: true})
  // A busy computer can take a second to answer, but not five.
  const answersIn = on => Promise.race([on.evaluate(() => true).catch(() => false), new Promise(resolve => setTimeout(resolve, 5000))])
  await until('achat to hang', async () => !(await answersIn(page)), 30_000)
  step('it hangs')

  // WebKit opens no other page beside one that hangs, so there it's closed and opened again. In Chromium it stays.
  const startAgain = async from => {
    let next
    if (browserName === 'webkit') {
      await from.close()
      next = await (await openAgain()).newPage()
    } else next = await from.newPage()
    await next.goto(app)
    const [taking, room, without] = [next.getByRole('button', {name: 'Use it here'}), next.getByRole('link', {name: /Workshop/}), next.getByRole('link', {name: 'Start without extensions'})]
    await taking.or(room).or(without).first().waitFor()
    if (await taking.count()) await taking.click()
    return {next, room, without}
  }
  const {next, room} = await startAgain(context)
  await room.click({timeout: 60_000}) // the page that hangs gets time to answer
  await next.locator('.message', {hasText: 'still here'}).waitFor()
  await next.getByRole('main').getByRole('heading').getByRole('link').click()
  await next.getByRole('link', {name: 'Extensions', exact: true}).click()
  await next.getByRole('heading', {name: 'Hangs'}).waitFor()
  await next.getByRole('status').getByText('achat got stuck').waitFor()
  await shot('stuck', next)
  step('at the next start it’s off, and the messages are there')

  await put('one', LATE)
  await next.getByRole('button', {name: 'Back to the conversation'}).click()
  await next.getByRole('link', {name: 'An extension of this conversation has changed'}).click()
  await next.getByRole('button', {name: 'Turn on'}).click()
  await next.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await until('achat to hang again', async () => !(await answersIn(next)), 60_000)
  const last = await startAgain(next.context())
  await last.without.waitFor({timeout: 60_000})
  await shot('asks', last.next)
  await last.without.click()
  await last.room.click({timeout: 60_000})
  await last.next.locator('.message', {hasText: 'still here'}).waitFor()
  step('after one that hung long after its start, the next start asks before it runs any')
}
