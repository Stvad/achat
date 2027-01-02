import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {answer, answering, asked} from '@/app/ask.testing'
import {AppProvider} from '@/app/context'
import {formatDate} from '@/app/dates'
import {screensFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {roomHref, settingsHref} from '@/app/route'
import {HALF_TO_HALF_MS, startTapping} from '@/app/settled.testing'
import type {RoomSummary, TrustIssue} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {extensionsFeature} from './index'
import {fillIn} from './Own'

const runtime = resolveFacetRuntimeSync(extensionsFeature)
const [{Component: Page}] = runtime.read(screensFacet)
const CODE = '/** @name Quiet\n * @description Hides the noise. */\nexport default () => []'
const rooms = [{id: '!a:x', name: 'Lunch', encrypted: true, lastActivity: 1, unread: 0, preview: '', picture: null}] as unknown as RoomSummary[]
const FROM = {name: 'Ann', id: '@ann:x', encrypted: false, trustIssue: null, original: CODE}

let clock: ReturnType<typeof startTapping>
let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
let device: ReturnType<typeof createDevice>
let drafts: ReturnType<ReturnType<typeof createDevice>['reopen']>
const put = vi.fn(async () => ({id: 'new', eventId: '$new', addedBy: '@me:x'}))
/** What's called once something comes into sight. */
const watched: (() => void)[] = []
const FOLLOWING = expect.objectContaining({signal: expect.any(AbortSignal)}) as object
let mayChange: boolean
const makeChat = () => standIn({
  rooms: () => rooms, room: () => rooms[0], ownExtensions: {list: () => null}, get drafts() { return drafts },
  identities: {of: () => null, look: async () => ({})},
  roomExtensions: {mayChange: async () => mayChange, current: async () => [], put},
})
/** Whatever takes how long: code is hashed on another thread. */
const until = (isSo: () => void) => vi.waitFor(async () => {
  await clock.pass(0)
  isSo()
}, {interval: 0, timeout: 2000})
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent?.startsWith(name) || (textContent?.includes('Lunch') && name === 'Lunch'))!
const choiceOf = (label: string) => [...page.querySelectorAll('label')].find(({textContent}) => textContent?.startsWith(label))!.querySelector('input')!
const press = async (name: string) => {
  await clock.pass(1000)
  await clock.tap(button(name))
}
const choose = async (label: string) => {
  await clock.pass(1000)
  await act(async () => choiceOf(label).click())
}
const type = (code: string) => act(async () => {
  const field = page.querySelector('textarea')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, code)
  field.dispatchEvent(new Event('input', {bubbles: true}))
})
const open = async () => {
  await act(async () => root.render(null))
  const chat = makeChat()
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Page argument={null} /></AppProvider>))
}
const openSent = async (here?: string) => {
  fillIn(makeChat(), extensions.own.list(), {source: CODE, from: FROM, here})
  await open()
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  keepCodeHere()
  watched.length = 0
  vi.stubGlobal('IntersectionObserver', class {
    constructor(tell: (seen: {isIntersecting: boolean}[]) => void) { watched.push(() => tell([{isIntersecting: true}])) }
    observe() {}
    disconnect() {}
  })
  localStorage.clear()
  put.mockClear()
  mayChange = true
  clock = startTapping()
  device = createDevice()
  drafts = device.reopen()
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})})
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  await clock.pass(5000) // or what waits for the second half of a double tap would still be there in the next test
  extensions.dispose()
  page.remove()
  location.hash = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('begins with what it is where somebody sent it, all of its code and the warnings included, and not with a text box', async () => {
  await openSent()
  expect(page.querySelector('textarea')).toBeNull()
  expect(page.querySelector('h3')!.textContent).toBe('“Quiet”')
  expect(page.textContent).toContain('What the author saysHides the noise.')
  expect(page.textContent).toContain('Sent byAnn@ann:x')
  expect(page.querySelector('pre'), 'folded, with how much it is').toBeNull()
  expect(page.textContent).toContain('Code, 3 lines, 75 B')
  await press('Show code')
  expect(page.querySelector('pre')!.textContent).toBe(CODE)
  const [turnOn, ...warnings] = [button('Turn on'), page.querySelector('.danger')!, [...page.querySelectorAll('.error')].find(({textContent}) => textContent!.includes('can’t tell who wrote this'))!]
  warnings.forEach(warning => expect(warning.compareDocumentPosition(turnOn) & Node.DOCUMENT_POSITION_FOLLOWING, 'before the button').toBeTruthy())
  expect(extensions.own.list()).toEqual([])
})

it('begins with the text box where the person writes it, or had begun to change what was sent', async () => {
  await open()
  await press('Add an extension')
  expect([page.querySelector('textarea')!.value, button('Turn on')]).toEqual(['', undefined])
  await press('Cancel')
  await openSent()
  await press('Edit the code')
  expect([button('Undo my changes'), button('Cancel')], 'there are none').toEqual([undefined, undefined])
  await press('Back')
  await press('Edit the code')
  await type(`${CODE}\n// not so`)
  await press('Undo my changes')
  expect(page.querySelector('pre'), 'folded, with how much it is').toBeNull()
  expect(page.textContent).toContain('Code, 3 lines, 75 B')
  await press('Show code')
  expect(page.querySelector('pre')!.textContent).toBe(CODE)
  await press('Edit the code')
  await type(`${CODE}\n// mine`)
  drafts = device.reopen()
  await open()
  expect(page.querySelector('textarea')!.value).toBe(`${CODE}\n// mine`)
  expect(button('Turn on')).toBeUndefined()
})

it('turns nothing on with the second half of a double tap, neither on “Next” nor on what led here', async () => {
  const add = vi.spyOn(extensions.own, 'put')
  await openSent()
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Turn on'))
  await press('Edit the code')
  await press('Next')
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Turn on'))
  expect(add).not.toHaveBeenCalled()
  await clock.pass(1)
  await clock.tap(button('Turn on'))
  expect(add).toHaveBeenCalledOnce()
})

it('takes nothing for a press on the list with the second half of a double tap that turned one on', async () => {
  const off = vi.spyOn(extensions.own, 'turnOff')
  await openSent()
  await press('Turn on')
  await until(() => expect(button('Turn off')).toBeDefined())
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Turn off'))
  expect(off).not.toHaveBeenCalled()
})

it('is for one conversation only once it’s chosen', async () => {
  await openSent()
  expect(choiceOf('Just me, everywhere in achat').checked).toBe(true)
  await choose('Just me, in one chat')
  expect(button('Turn on').disabled, 'or it would count everywhere').toBe(true)
  await press('Choose a chat')
  await press('Lunch')
  expect(page.textContent).toContain('Just for you, only in Lunch')
  await press('Turn on')
  await until(() => expect(extensions.own.list()).toMatchObject([{name: 'Quiet', rooms: ['!a:x']}]))
})

it('counts everywhere again if that’s chosen after a conversation', async () => {
  await openSent()
  await choose('Just me, in one chat')
  await press('Choose a chat')
  await press('Lunch')
  await choose('Just me, everywhere in achat')
  await press('Turn on')
  await until(() => expect(extensions.own.list()).toMatchObject([{rooms: null}]))
})

it('goes straight into a conversation if it’s for everybody there: on for the person, with nothing of their own left', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// old`, rooms: null}))
  await openSent()
  await choose('Everyone in a chat')
  expect(button('Turn on')).toBeUndefined()
  expect(button('Share').disabled).toBe(true)
  await press('Choose a chat')
  await press('Lunch')
  await until(() => expect(button('Share').disabled).toBe(false))
  expect(page.textContent).toContain('The chat gets a message.')
  expect(page.textContent).toContain('For you it’s on at once, and works only there. The one that’s only yours goes')
  expect(page.textContent, 'also for them').toContain('can’t tell who wrote this')
  expect(page.textContent).toContain('Only turn on code by someone you’d trust')
  expect(put).not.toHaveBeenCalled()
  await press('Share')
  await until(() => expect(decodeURIComponent(location.hash)).toBe('#/room/!a:x/extensions'))
  expect(put.mock.calls).toEqual([['!a:x', {name: 'Quiet', source: CODE}, undefined, [], FOLLOWING]])
  expect(extensions.own.list()).toEqual([])
  expect(extensions.state('!a:x', {id: 'new', eventId: '$new', addedBy: '@me:x'}).kind, 'nobody asks them again').toBe('starting')
  await open()
  expect(page.textContent, 'it isn’t still waiting').toContain('In Lunch, shared with everyone there')
  expect([...page.querySelectorAll('h3')].map(({textContent}) => textContent)).toEqual(['“Quiet”'])
})

it('offers the conversation that the person came from first, and says if they may not change it', async () => {
  mayChange = false
  await openSent('!a:x')
  await choose('Everyone in a chat')
  await until(() => expect(page.querySelector('[role=alert]')?.textContent).toBe('You can’t change extensions in “Lunch”. An admin can allow it for everyone there, on the chat’s page “Extensions”.'))
  expect(button('Share').disabled).toBe(true)
  await choose('Just me, in one chat')
  expect(page.querySelector('[role=alert]')).toBeNull()
  await press('Turn on')
  await until(() => expect(extensions.own.list()).toMatchObject([{rooms: ['!a:x']}]))
})

it('asks right there whether it takes the place of one with its name, and stays for whom that is', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// old`, rooms: ['!a:x']}))
  await openSent()
  expect(page.textContent).toContain('This replaces the version you have, on all your devices.')
  expect(page.textContent).toContain('This version is from someone else.')
  expect(choiceOf('Just me, in one chat').checked).toBe(true)
  await choose('Another one beside it')
  expect(page.textContent).not.toContain('This replaces')
  expect(choiceOf('A new version of the one you have').checked, 'and they can still go back to that').toBe(false)
  await press('Turn on')
  await until(() => expect(extensions.own.list()).toHaveLength(2))
})

it('names the one that it replaces if that has another name', async () => {
  await act(async () => extensions.own.put({name: 'Silent', source: CODE.replace('Quiet', 'Silent'), rooms: null}))
  await open()
  await press('New version')
  await type(CODE)
  await press('Next')
  expect(page.textContent).toContain('This replaces “Silent”, which you have, on all your devices.')
})

it('has the way past the code only while that’s open, for the next code, too', async () => {
  await openSent()
  expect(button('Skip to the end')).toBeUndefined()
  await press('Show code')
  expect(button('Skip to the end')).toBeDefined()
  await press('Edit the code')
  await press('Next')
  expect(button('Skip to the end')).toBeUndefined()
})

it('has the way past a long comparison, too, as long as that’s there', async () => {
  const changed = (lines: number) => `${CODE}\n${Array.from({length: 200}, (_, i) => `// ${i < lines ? 'another ' : ''}${i}\n`).join('')}`
  await extensions.own.put({name: 'Quiet', source: changed(0), rooms: null}, 'one')
  await open()
  await press('New version')
  await type(changed(5))
  await press('Next')
  expect([page.querySelector('.changes') === null, button('Skip to the end')], 'a short one needs none').toEqual([false, undefined])
  await press('Back')
  await type(changed(100))
  await press('Next')
  expect(button('Skip to the end')).toBeDefined()
  await choose('Another one beside it')
  expect([page.querySelector('.changes'), button('Skip to the end')]).toEqual([null, undefined])
})

it('leaves the focus on what comes next, for keys and screen readers', async () => {
  await openSent()
  const at = () => document.activeElement!.textContent
  expect(at()).toBe('“Quiet”')
  await press('Edit the code')
  expect(at()).toBe('Edit the code')
  await press('Next')
  expect(at()).toBe('“Quiet”')
  await press('Turn on')
  await until(() => expect(button('Turn off')).toBeDefined())
  expect(document.activeElement!.closest('section')!.contains(button('Turn off'))).toBe(true)
  await press('New version')
  expect(at()).toBe('A new version')
  await type(`${CODE}\n// better`)
  await press('Next')
  await press('Update')
  await until(() => expect(document.activeElement!.closest('section')?.contains(button('Turn off'))).toBe(true))
  await press('New version')
  await press('Cancel')
  expect(at()).toBe('Add an extension')
})

it.each([['the conversation it’s from', roomHref('!a:x'), 1], ['Settings', settingsHref, 0]])('leads back only to a conversation when the person doesn’t want it: from %s', async (_, before, times) => {
  const back = vi.spyOn(history, 'back').mockImplementation(() => {})
  await openSent()
  history.replaceState({before}, '')
  await press('Cancel')
  const under = vi.fn()
  page.addEventListener('click', under)
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(page)
  expect(under, 'the second half of a double tap would hit something in the conversation').toHaveBeenCalledTimes(1 - times)
  expect(back).toHaveBeenCalledTimes(times)
  expect(drafts.saved('extension').size).toBe(0)
})

const EDITED = `${CODE}\n// mine`
const edit = async () => {
  await press('Edit the code')
  await type(EDITED)
  await press('Next')
  await press('Show code')
  expect(page.querySelector('pre')!.textContent).toBe(EDITED)
}
it('turns on and offers what’s shown, also after somebody changed it', async () => {
  const add = vi.spyOn(extensions.own, 'put')
  await openSent('!a:x')
  await edit()
  await press('Turn on')
  expect(add.mock.calls[0][0]).toMatchObject({source: EDITED})
  await until(() => expect(button('Turn off')).toBeDefined())
  await openSent('!a:x')
  await edit()
  await choose('Everyone in a chat')
  await until(() => expect(button('Share').disabled).toBe(false))
  await press('Share')
  await until(() => expect(put.mock.calls).toEqual([['!a:x', {name: 'Quiet', source: EDITED}, undefined, [], FOLLOWING]]))
})

it('turns nothing on, and takes no other conversation, with the second half of a double tap in a list', async () => {
  const [add, move] = [vi.spyOn(extensions.own, 'put'), vi.spyOn(extensions.own, 'setRooms')]
  await openSent()
  await choose('Just me, in one chat')
  await press('Choose a chat')
  await press('Lunch')
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Turn on'))
  expect(add).not.toHaveBeenCalled()
  await press('Turn on')
  await until(() => expect(button('Send a copy')).toBeDefined()) // the page for adding has a “Change”, too
  await press('Change')
  await press('Just me, in one chat')
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Lunch'))
  expect(move).not.toHaveBeenCalled()
  await press('Lunch')
  expect(move).toHaveBeenCalledOnce()
})

it('still knows after achat was closed that it’s for one conversation, though none was chosen', async () => {
  await openSent()
  await choose('Just me, in one chat')
  drafts = device.reopen()
  await open()
  expect(choiceOf('Just me, in one chat').checked).toBe(true)
  expect(button('Turn on').disabled).toBe(true)
})

it('lets nobody call off or change what’s being done, and forgets no other code that came meanwhile', async () => {
  let done = () => {}
  vi.spyOn(extensions.own, 'put').mockImplementation(() => new Promise<void>(resolve => { done = resolve }))
  await openSent()
  await press('Turn on')
  expect([button('Cancel').disabled, button('Edit the code').disabled, choiceOf('Just me, in one chat').closest('fieldset')!.disabled]).toEqual([true, true, true])
  drafts.save('extension', 'own', {source: EDITED, replacing: null, rooms: null})
  await act(async () => done())
  expect(drafts.saved('extension').get('own')).toMatchObject({source: EDITED})
})

it('moves one that’s there into a conversation and leads there, unless the person went elsewhere meanwhile', async () => {
  const move = async () => {
    await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}))
    await open()
    await press('Change')
    await press('Everyone in a chat')
    await press('Lunch')
    const offer = () => [...page.querySelectorAll<HTMLButtonElement>('dialog button')].find(({textContent}) => textContent === 'Share')!
    await until(() => expect(offer().disabled).toBe(false))
    await press('Another chat')
    expect(offer(), 'back in the list').toBeUndefined()
    await press('Lunch')
    await until(() => expect(offer().disabled).toBe(false))
    await clock.pass(1000)
    await clock.tap(offer())
  }
  location.hash = '#/screen/extensions'
  await move()
  await until(() => expect(decodeURIComponent(location.hash)).toBe('#/room/!a:x/extensions'))
  expect(extensions.own.list()).toEqual([])
  put.mockImplementationOnce(async () => {
    location.hash = '#/room/!b:x'
    return {id: 'another', eventId: '$another', addedBy: '@me:x'}
  })
  location.hash = '#/screen/extensions'
  await move()
  await until(() => expect(extensions.own.list()).toEqual([]))
  expect(location.hash).toBe('#/room/!b:x')
})

it('starts anew for a new version of one in the list, and asks only before it forgets what the person wrote or changed', async () => {
  await act(async () => extensions.own.put({name: 'Other', source: CODE.replace('Quiet', 'Other'), rooms: null}))
  await openSent()
  await press('New version')
  expect([asked(), page.querySelector('textarea')!.value, button('Turn on')], 'it’s still in the message').toEqual([null, '', undefined])
  await openSent()
  await press('Edit the code')
  await type(`${CODE}\n// mine`)
  await press('New version')
  expect(await answer('Cancel')).toBe('Start over with other code?\nYou’ve changed “Quiet” and haven’t added it yet. Your changes are lost then.')
  expect(page.querySelector('textarea')!.value).toBe(`${CODE}\n// mine`)
  await press('New version')
  await answer('Start over')
  expect(page.querySelector('textarea')!.value).toBe('')
  await type('let x')
  await press('New version')
  expect(await answer('Start over')).toContain('You’ve written code for an extension and haven’t added it yet. What you wrote is lost then.')
})

describe('opening code from a message while other code waits', () => {
  const COLOURS = CODE.replace('Quiet', 'Colours')
  const openColours = (source = COLOURS) => fillIn(makeChat(), extensions.own.list(), {source, from: {...FROM, original: source}})
  const waits = () => (drafts.saved('extension').get('own') as {source: string}).source
  const change = async (source: string) => {
    await openSent()
    await press('Edit the code')
    await type(source)
    location.hash = roomHref('!a:x')
  }

  it('asks nothing as long as nobody changed that: it’s still where it came from', async () => {
    await openSent()
    await openColours()
    expect([asked(), waits(), location.hash.startsWith('#/screen/extensions')]).toEqual([null, COLOURS, true])
  })

  it('names both if somebody did, and “no” leads to what they changed', async () => {
    const mine = `${CODE}\n// mine`
    await change(mine)
    const here = location.hash
    await answering(null, () => openColours())
    expect([waits(), location.hash]).toEqual([mine, here])
    const {question} = await answering('Go on with Quiet', () => openColours())
    expect(question).toBe('Open “Colours” instead of “Quiet”?\nYou’ve changed “Quiet” and haven’t added it yet. Your changes are lost then.')
    expect([waits(), location.hash]).toEqual([mine, '#/screen/extensions'])
    location.hash = here
    await answering('Open Colours', () => openColours())
    expect([waits(), location.hash.startsWith('#/screen/extensions/')]).toEqual([COLOURS, true])
  })

  it('asks also if it’s as it came, but can’t be had from there any more', async () => {
    await fillIn(makeChat(), extensions.own.list(), {source: CODE, from: {...FROM, isOnlyHere: true}})
    location.hash = roomHref('!a:x')
    expect((await answering('Go on with Quiet', () => openColours())).question).toBe('Open “Colours” instead of “Quiet”?\n“Quiet” isn’t added yet, and the chat it’s from has lost its code. It’s gone then.')
    expect(waits()).toBe(CODE)
  })

  it.each([
    ['the same name', `${CODE}\n// mine`, `${CODE}\n// newer`, 'Open this “Quiet” instead of yours?'],
    ['no name', 'let x', 'let y', 'Open this code instead of yours?'],
  ])('can be told apart also with %s', async (_, mine, theirs, title) => {
    await change(mine)
    const {question} = await answering('Go on with yours', () => openColours(theirs))
    expect(question.split('\n')[0]).toBe(title)
    await answering('Open this one', () => openColours(theirs))
    expect(waits()).toBe(theirs)
  })

  it('reads long code first, which may be as it came, and says so if that can’t be read', async () => {
    const long = `${CODE}\n//${'x'.repeat(60_000)}`
    const close = async () => {
      await until(() => expect(drafts.saved('extension').get('own')).toHaveProperty('long'))
      drafts = device.reopen()
      location.hash = roomHref('!a:x')
    }
    await openColours(long)
    await close()
    await act(() => openColours())
    expect([asked(), waits()]).toEqual([null, COLOURS])
    await openColours(long)
    await close()
    let read!: () => void
    vi.spyOn(drafts.files, 'all').mockReturnValueOnce(new Promise(resolve => { read = () => resolve([]) }))
    const opening = openColours()
    location.hash = '#/'
    read()
    await opening
    expect([asked(), location.hash], 'they’ve gone elsewhere meanwhile').toEqual([null, '#/'])
    expect(drafts.saved('extension').get('own'), 'and nothing took its place').toHaveProperty('long')
    location.hash = roomHref('!a:x')
    vi.spyOn(drafts.files, 'all').mockRejectedValueOnce(new Error('The storage doesn’t answer.'))
    expect((await answering('Cancel', () => openColours())).question).toMatch(/^Open “Colours” instead of the code that you haven’t added yet\?\n.*can’t read that/)
    expect(location.hash).toBe(roomHref('!a:x'))
  })
})

it('moves only one that’s on', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}))
  await open()
  await press('Turn off')
  await press('Change')
  expect(button('Everyone in a chat').disabled).toBe(true)
  expect(button('Everyone in a chat').textContent).toContain('Turn it on for yourself before you share it.')
})

it('leaves the one they have if they want another one beside it, also if they say so last', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// old`, rooms: null}))
  await openSent('!a:x')
  await choose('Everyone in a chat')
  await until(() => expect(page.textContent).toContain('The one that’s only yours goes'))
  await choose('Another one beside it')
  await until(() => expect(button('Share').disabled).toBe(false))
  expect(page.textContent).not.toContain('The one that’s only yours goes')
  await press('Share')
  await until(() => expect(decodeURIComponent(location.hash)).toBe('#/room/!a:x/extensions'))
  expect(extensions.own.list()).toMatchObject([{name: 'Quiet'}])
})

it('goes back to the version before once, also with a double tap or a held key', async () => {
  await extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'one')
  await extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null}, 'one')
  await open()
  const back = vi.spyOn(extensions.own, 'goBack')
  await press('Go back to the version you had before')
  await until(() => expect(page.textContent).toContain('You’re back to the version you had before.'))
  expect(button('Go back to the version you had before')).toBeUndefined()
  expect(back).toHaveBeenCalledOnce()
  expect(await extensions.own.code(extensions.own.list()[0].hash)).toBe(CODE)
})

it('turns nothing on with the second half of a double tap on “Skip to the end”, which “Turn on” comes under', async () => {
  const add = vi.spyOn(extensions.own, 'put')
  await openSent()
  page.querySelector<HTMLElement>('.decision')!.scrollIntoView = () => {}
  await press('Show code')
  await press('Skip to the end')
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Turn on'))
  expect(add).not.toHaveBeenCalled()
  await clock.pass(1)
  await clock.tap(button('Turn on'))
  expect(add).toHaveBeenCalledOnce()
})

it('has every warning in the part with the button, where “Skip to the end” leads', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// old`, rooms: null}))
  const warningsFor = async (from: {encrypted?: boolean; trustIssue?: TrustIssue}) => {
    fillIn(makeChat(), extensions.own.list(), {source: CODE, from: {...FROM, ...from}})
    await open()
    const decision = page.querySelector<HTMLElement>('.decision')!
    decision.scrollIntoView = () => {}
    await press('Show code')
    await press('Skip to the end')
    expect([document.activeElement, decision.contains(button('Update'))]).toEqual([decision, true])
    return decision.textContent
  }
  const unverified = await warningsFor({encrypted: true})
  expect(unverified).toContain('You haven’t verified Ann.')
  expect(unverified).toContain('This version is from someone else.')
  expect(await warningsFor({encrypted: true, trustIssue: {text: 'Sent from an unknown device', level: 'warning'}})).toContain('Sent from an unknown device. Someone else could have written this')
  expect(await warningsFor({})).toContain('achat can’t tell who wrote this.')
})

it('doesn’t say that nobody notices one that answers by itself', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}))
  const where = () => [...page.querySelectorAll('.where p')].map(({textContent}) => textContent)
  await open()
  expect(where()).toEqual(['Just for you, everywhere in achat. Nobody else is told.'])
  vi.spyOn(extensions.own.answers, 'rooms').mockReturnValue(['!a:x'])
  await open()
  expect(where()).toEqual(['Just for you, everywhere in achat.'])
  await press('Change')
  expect(page.querySelector('dialog')!.textContent).not.toContain('Nobody else is told')
})

const THERE = {id: 'there', eventId: '$there', addedBy: '@me:x'}
const rows = () => [...page.querySelectorAll('section')].map(({textContent}) => textContent!)
it('says beside “Turn off” that the conversation’s one goes on, and whether what runs there answers by itself', async () => {
  await act(async () => extensions.turnOn('!a:x', THERE, CODE))
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'mine'))
  const answering = vi.spyOn(extensions.own.answers, 'rooms').mockImplementation(id => (id === '!a:x there' ? ['!a:x'] : []))
  const state = vi.spyOn(extensions.own.ofRooms, 'state').mockReturnValue({kind: 'own'})
  await open()
  await until(() => expect(rows()).toHaveLength(2))
  expect(rows()[0]).toContain('It’s on as one of Lunch too. If you turn off or remove yours, that one goes on there')
  expect(rows()[1], 'that one waits').not.toContain('Replies by itself there.')
  answering.mockImplementation(id => (id === 'mine' ? ['!a:x'] : []))
  await open()
  expect(rows()[1]).toContain('Replies by itself there.')
  state.mockReturnValue({kind: 'stuck'})
  await open()
  expect(rows()[1]).not.toContain('Replies by itself there.')
  state.mockRestore()
  answering.mockImplementation(() => [])
  await open()
  await press('Turn off')
  await until(() => expect(rows()[0]).toContain('Off.'))
  expect(rows()[0]).not.toContain('It’s on as one of')
})

it('says before it’s added that they have one with this name on another device, which this one doesn’t follow yet', async () => {
  const items = [{id: 'elsewhere', carried: null, name: 'Quiet', from: null, hash: 'h', at: 'a', rooms: null, removed: false, changes: 1, offs: {}}]
  const asking = vi.spyOn(extensions.own, 'asking').mockReturnValue({id: 'list', revision: 1, items: [{...items[0], name: 'Other'}]})
  vi.spyOn(extensions.own, 'codeAsked').mockResolvedValue('elsewhere()')
  const warning = () => page.querySelector('.decision')!.textContent!.includes('You have one with this name on another device.')
  await openSent()
  expect(warning()).toBe(false)
  asking.mockReturnValue({id: 'list', revision: 1, items})
  await openSent()
  expect(warning(), 'beside the button, or “Skip to the end” would lead past it').toBe(true)
})

it('says that the version before was off, and leaves it off', async () => {
  await extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'one')
  extensions.own.turnOff('one')
  await extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null}, 'one')
  await open()
  await press('Go back to the version you had before (off)')
  await until(() => expect(page.textContent).toContain('You’re back to the version you had before.'))
  expect(extensions.own.isOn(extensions.own.list()[0])).toBe(false)
})

it('says from which day the version before is', async () => {
  const sentOn = (day: number) => ({id: '@ann:x', name: 'Ann', isChanged: false, isSure: true, sentAt: Number(new Date(2020, 4, day))})
  await extensions.own.put({name: 'Quiet', source: CODE, rooms: null, from: sentOn(3)}, 'one')
  await extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null, from: sentOn(5)}, 'one')
  await open()
  const which = `the version from ${formatDate(sentOn(3).sentAt, Date.now())}`
  await press(`Go back to ${which}`)
  await until(() => expect(page.textContent).toContain(`You’re back to ${which}.`))
})

it('says beside the way back that answering by itself has to be allowed again', async () => {
  await extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'one')
  await extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null}, 'one')
  vi.spyOn(extensions.own.answers, 'rooms').mockReturnValue(['!a:x'])
  await open()
  expect(page.textContent).toContain('You’ll have to allow that again if you go back.')
})

describe('long code that isn’t added yet', () => {
  const LONG = `${CODE}\n//${'x'.repeat(60_000)}`
  const settle = () => until(() => expect(page.textContent).not.toContain('One moment'))
  const again = async () => {
    drafts = device.reopen()
    await open()
    await settle()
  }

  it('is there again after achat was closed, as it was sent or as it was changed, and gone once that’s called off', async () => {
    fillIn(makeChat(), extensions.own.list(), {source: LONG, from: {...FROM, original: LONG}})
    await clock.pass(10)
    expect(JSON.stringify([...drafts.saved('extension')]).length, 'what the person decided needs room there, too').toBeLessThan(200)
    await again()
    await press('Show code')
    expect(page.querySelector('pre')!.textContent).toBe(LONG)
    expect(page.textContent).toContain('Sent byAnn@ann:x')
    await press('Edit the code')
    await type(`${LONG}\n// mine`)
    await clock.pass(10)
    await again()
    expect(page.querySelector('textarea')!.value).toBe(`${LONG}\n// mine`)
    await press('Cancel')
    await again()
    expect([page.querySelectorAll('textarea').length, device.isEmpty()]).toEqual([0, true])
  })

  it('says so if the device has no room for it', async () => {
    device.fill()
    await open()
    await press('Add an extension')
    await type(LONG)
    await until(() => expect(page.textContent).toContain('achat couldn’t save this code on your device'))
    await type(CODE)
    expect(page.textContent).not.toContain('couldn’t save this code')
  })

  it('says how many characters in it can’t be seen, and marks those once they come into sight', async () => {
    await open()
    await press('Add an extension')
    await type(`${CODE}\n${'x\u200b\n'.repeat(1001)}`)
    await press('Next')
    expect(page.textContent).toContain('This code has 1,001 invisible characters. They’re marked in the code by their numbers')
    await press('Show code')
    expect([page.querySelectorAll('mark').length, page.querySelector('pre')!.textContent.split('\u200b').length]).toEqual([0, 1002])
    await act(async () => watched.forEach(come => come()))
    expect(page.querySelectorAll('mark')).toHaveLength(1001)
  })
})

it('says so if the device doesn’t give what was written there, which comes back with another try, or goes if the person says so', async () => {
  const long = `${CODE}\n// ${'x'.repeat(60_000)}`
  await open()
  await press('Add an extension')
  await type(long)
  await until(() => expect(drafts.saved('extension').get('own')).toHaveProperty('long'))
  const again = async () => {
    drafts = device.reopen()
    vi.spyOn(drafts.files, 'all').mockRejectedValueOnce(new Error('The storage doesn’t answer.'))
    await open()
    await until(() => expect(page.textContent).toContain('achat can’t read it right now'))
    expect(button('Add an extension'), 'or that would take the place of it').toBeUndefined()
  }
  await again()
  await press('Try again')
  await until(() => expect(page.querySelector('textarea')?.value).toBe(long))
  await again()
  await press('Delete it')
  await answer('Keep it')
  expect(drafts.saved('extension').get('own')).toHaveProperty('long')
  await press('Delete it')
  await answer('Delete')
  expect([button('Add an extension') !== undefined, drafts.saved('extension').get('own')]).toEqual([true, undefined])
  await until(async () => expect(await drafts.files.all('extension-code')).toEqual([]))
})
