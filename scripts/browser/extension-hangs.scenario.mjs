// What an extension may not do to whoever has it on. It sends only what they asked for, which goes by what the browser says a person did. And if one never comes back
// from its work, that keeps nobody from their messages.
import assert from 'node:assert/strict'
import {menuOf, openRoom} from './fixture.mjs'
import * as texts from '../../src/features/extensions/texts.ts'

const SENDS = `/** @name Sends */
export default ({roomStatusFacet, actionsFacet, React: {createElement: h, useEffect, useRef}, useChatData}) => {
  const later = (ms = 300) => new Promise(resolve => setTimeout(resolve, ms))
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
        later(1000).then(() => { // until the press that turned it on is over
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

export const everyFewHours = '?safe helps meanwhile, and that one sends nothing by itself has fast tests (offer.test.tsx)'

/** Says so right before. Once it hangs, nobody can ask the page any more. */
const CODE = `/** @name Hangs */
export default ({textLinksFacet}) => textLinksFacet.of({id: 'hangs', find: () => { console.log('hangs from here'); for (;;); }})`

export const run = async ({browserName, context, page, app, alice, bob, signIn, unlock, step, shot}) => {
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

  await page.getByRole('link', {name: texts.extensionHere}).click()
  await page.getByRole('button', {name: texts.turnOn}).click()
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

  // Closing a page that hangs takes Playwright half a minute in WebKit, and no other can be opened beside it there. What achat makes of it is the same.
  if (browserName === 'webkit') return
  await bob.sendStateEvent(roomId, 'dev.achat.room.extension', {}, 'sends')
  await page.getByRole('button', {name: 'Say it', exact: true}).waitFor({state: 'detached'})
  await put('one', CODE)
  await page.getByRole('link', {name: texts.extensionHere}).click()
  await Promise.all([
    page.waitForEvent('console', message => message.text() === 'hangs from here'),
    page.getByRole('button', {name: texts.turnOn}).click({noWaitAfter: true}),
  ])
  const next = await context.newPage()
  await next.goto(app)
  await next.getByRole('button', {name: 'Use it here'}).click()
  await next.getByRole('link', {name: /Workshop/}).click({timeout: 60_000}) // the page that hangs gets time to answer
  await next.locator('.message', {hasText: 'still here'}).waitFor()
  await next.getByRole('main').getByRole('heading').getByRole('link').click()
  await next.getByRole('link', {name: texts.extensions, exact: true}).click()
  await next.getByRole('heading', {name: 'Hangs'}).waitFor()
  await next.getByRole('status').getByText(texts.states.stuck).waitFor()
  await shot('stuck', next)
  step('at the start after one that hangs it’s off, and the messages are there')
}
