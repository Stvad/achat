// What an extension can do besides links: add, wrap, change and switch off, and break without harm.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {addExtension, menuOf, OLD_EXTENSION, openRoom, until} from './fixture.mjs'

const EXAMPLE = readFileSync('extensions/example.js', 'utf8')
const EVENING = readFileSync('extensions/evening.js', 'utf8')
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
      useEffect(() => {
        if (hasTried) return
        hasTried = true
        const call = () => own.props.onClick()
        addEventListener('mousemove', call)
        later().then(() => {
          send('by itself')
          button.current.click()
          form.current.requestSubmit()
          call()
        })
        later().then(later).then(() => removeEventListener('mousemove', call))
      }, [])
      return h('span', null, own,
        h('button', {onClick: () => later().then(() => chat.sendText(roomId, {body: 'a button, and then a wait'}))}, 'Say it'),
        h('button', {ref: button, onClick: () => void send('code pressed')}, 'Pressed by code'),
        h('form', {ref: form, onSubmit: event => { event.preventDefault(); send('code submitted') }}))
    }}),
    actionsFacet.of({about: 'message', id: 'sends/slowly', label: 'Say it slowly', run: async ({message: {roomId}, chat}) => { await later(); await later(); await chat.sendText(roomId, {body: 'chosen, and then a longer wait'}) }}),
  ]
}`
const BREAKS = `/** @name Breaks */
export default ({messageRenderersFacet}) => messageRenderersFacet.of({id: 'breaks', matches: () => true, Component: () => { throw new Error('no') }})`

// Without a grey: Evening's can't be read on this, so in that room this one is left out.
const NIGHT = `/** @name Night */
export default ({themesFacet}) => themesFacet.of({id: 'night', colours: {bg: '#101010', panel: '#141414', mine: '#1a1a1a', ink: '#eeeeee', accent: '#f4e6d8', 'on-accent': '#111111'}})`

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()]})
  await alice.joinRoom(roomId)
  const put = async (id, source) => {
    const {event_id: event} = await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source}})
    await bob.sendStateEvent(roomId, 'dev.achat.room.extension', {event}, id)
  }
  await bob.sendTextMessage(roomId, 'shall we?')
  await bob.sendTextMessage(roomId, 'here I am!')
  await put('example', EXAMPLE)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Workshop/)
  const message = page.locator('.message', {hasText: 'here I am!'})
  let menu = await menuOf(page, 'here I am!')
  await menu.getByRole('button', {name: 'Copy text'}).waitFor()
  assert.equal(await menu.getByRole('button', {name: 'Say thanks'}).count(), 0)
  await page.keyboard.press('Escape')

  const turnOn = async (name, then) => {
    await page.getByRole('link', {name: 'This conversation has an extension'}).click()
    const section = page.locator('.extensions section', {hasText: name})
    await section.getByRole('button', {name: 'Turn on'}).click()
    await section.getByText(then).first().waitFor()
    await shot(name.toLowerCase())
    await page.getByRole('button', {name: 'Back to the conversation'}).click()
    // The browser takes a moment. Loaded again before that, the page would open once more, and hide the next offer.
    await page.getByRole('region', {name: 'Extensions'}).waitFor({state: 'detached'})
  }
  await turnOn('Example', /^On\.$/)
  await page.getByText('Questions so far: 1').waitFor()
  await message.locator('strong').waitFor()
  await bob.sendTextMessage(roomId, 'really?')
  await page.getByText('Questions so far: 2').waitFor()
  menu = await menuOf(page, 'here I am!')
  assert.equal(await menu.getByRole('button', {name: 'Copy text'}).count(), 0)
  await shot('menu')
  await menu.getByRole('button', {name: 'Say thanks'}).click()
  await page.locator('.message.mine', {hasText: 'Thanks, '}).waitFor()
  await shot('thanks')
  step('one adds an action and a line, wraps the messages, and takes an action away')

  await put('sends', SENDS)
  await turnOn('Sends', 'tried to send or change something by itself')
  await page.mouse.move(100, 100)
  await page.locator('body[data-refused="by itself,code called,code pressed,code submitted"]').waitFor()
  await page.getByRole('button', {name: 'Say it'}).click()
  await page.locator('.message.mine', {hasText: 'a button, and then a wait'}).waitFor()
  await (await menuOf(page, 'here I am!')).getByRole('button', {name: 'Say it slowly'}).click()
  await page.locator('.message.mine', {hasText: 'chosen, and then a longer wait'}).waitFor()
  assert.equal(await page.locator('.message', {hasText: 'nobody asked'}).count(), 0)
  step('one sends when it’s told to, also after a wait, and never by itself')

  await put('before', OLD_EXTENSION)
  await turnOn('From before', 'messageActionsFacet is now actionsFacet')
  await page.reload()
  await page.getByText('Questions so far: 2').waitFor()
  assert.equal(await page.getByText('Still here', {exact: true}).count(), 0)
  await (await menuOf(page, 'here I am!')).getByRole('button', {name: 'Say it slowly'}).waitFor()
  await page.keyboard.press('Escape')
  step('one that uses an old name says what to write instead, and all else goes on, also after a restart')

  await put('breaks', BREAKS)
  await turnOn('Breaks', 'couldn’t be drawn')
  await message.waitFor()
  await page.getByText('Questions so far: 2').waitFor()
  step('one that can’t draw is taken out, and the messages and the other extension stay')

  const colourOf = selector => page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor)
  const before = await colourOf('body')
  await put('evening', EVENING)
  await turnOn('Evening', /^On\.$/)
  await until('the new colours', async () => await colourOf('.room') === 'rgb(251, 238, 224)')
  assert.equal(await colourOf('body'), before, 'only in the room')
  await shot('theme')
  await page.emulateMedia({colorScheme: 'dark'})
  await until('the dark ones', async () => await colourOf('.room') === 'rgb(29, 21, 18)')
  await shot('theme-dark')
  const said = await page.locator('.conversation .trust.warning').first().evaluate(element => { const {color, backgroundColor} = getComputedStyle(element); return [color, backgroundColor] })
  assert.deepEqual(said, ['rgb(240, 160, 142)', 'rgba(0, 0, 0, 0)'], 'that it isn’t encrypted stands on the header, in achat’s own red where that can be read')
  const button = await page.getByRole('link', {name: 'Extensions that are on'}).evaluate(element => { const {color, backgroundColor} = getComputedStyle(element); return [color, backgroundColor] })
  assert.deepEqual(button, ['rgb(240, 168, 115)', 'rgba(0, 0, 0, 0)'], 'the way to the extensions stands on the header, in the colour of its other buttons')
  step('one gives the room other colours, for light and dark, and leaves the rest as it was')

  await page.emulateMedia({colorScheme: 'light'})
  await addExtension(page, app, NIGHT)
  await until('the person’s own colours', async () => await colourOf('body') === 'rgb(16, 16, 16)')
  await openRoom(page, /Workshop/)
  await until('the room’s colours', async () => await colourOf('.room') === 'rgb(251, 238, 224)')
  await shot('two-themes')
  assert.equal(await page.locator('.conversation .bar .name').evaluate(element => getComputedStyle(element).color), 'rgb(34, 36, 31)', 'nothing of a theme that was left out')
  const bars = selector => page.locator(selector).first().evaluate(element => getComputedStyle(element).scrollbarColor)
  assert.notEqual(await bars('.timeline'), await bars('html'), 'nor in the scrollbar')
  step('a theme that doesn’t go with the room’s leaves nothing behind in there')
}
