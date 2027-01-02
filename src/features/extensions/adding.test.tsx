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
import {hashOf} from '@/chat/hash'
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
const look = vi.fn(async (): Promise<{hash: string}> => ({hash: 'other'}))
const FOLLOWING = expect.objectContaining({signal: expect.any(AbortSignal)}) as object
let mayChange: boolean
const makeChat = () => standIn({
  rooms: () => rooms, room: () => rooms[0], ownExtensions: {list: () => null}, get drafts() { return drafts },
  identities: {of: () => null, look: async () => ({})},
  roomExtensions: {mayChange: async () => mayChange, current: async () => [], put, look},
})
/** Whatever takes how long: code is hashed on another thread. */
const until = (isSo: () => void) => vi.waitFor(async () => {
  await clock.pass(0)
  isSo()
}, {interval: 0, timeout: 2000})
const button = (name: string) => [...page.querySelectorAll<HTMLButtonElement>('button:not(.extension-line)')].find(({textContent}) => textContent?.startsWith(name) || (textContent?.includes('Lunch') && name === 'Lunch'))!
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
  await unfold()
}
/** Everything behind the lines of those that they have. */
const unfold = async () => {
  const lines = () => page.querySelector<HTMLButtonElement>('.extension-line[aria-expanded=false]')
  // Each time, because what comes meanwhile keeps the page from taking a press for a moment.
  for (let line = lines(); line; line = lines()) {
    await clock.pass(1000)
    await act(async () => line!.click())
  }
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
  expect(page.querySelector('h3')!.textContent).toBe('Add “Quiet”?')
  expect(page.textContent).toContain('You don’t have this yet. Nothing runs until you add it.')
  expect(page.textContent).toContain('What the author saysHides the noise.')
  expect(page.textContent).toContain('Sent byAnn@ann:x')
  expect(page.querySelector('pre'), 'folded, with how much it is').toBeNull()
  expect(page.textContent).toContain('Code, 3 lines, 75 B')
  await press('Show code')
  expect(page.querySelector('pre')!.textContent).toBe(CODE)
  const [turnOn, ...warnings] = [button('Add'), page.querySelector('.danger')!, [...page.querySelectorAll('.error')].find(({textContent}) => textContent!.includes('can’t tell who wrote this'))!]
  warnings.forEach(warning => expect(warning.compareDocumentPosition(turnOn) & Node.DOCUMENT_POSITION_FOLLOWING, 'before the button').toBeTruthy())
  expect(extensions.own.list()).toEqual([])
})

it('begins with the text box where the person writes it, or had begun to change what was sent', async () => {
  await open()
  await press('Add an extension')
  expect([page.querySelector('textarea')!.value, button('Add')]).toEqual(['', undefined])
  await press('Cancel')
  await openSent()
  await press('Edit the code')
  expect([button('Undo my changes'), button('Not now')], 'there are none').toEqual([undefined, undefined])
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
  expect(button('Add')).toBeUndefined()
})

it('turns nothing on with the second half of a double tap, neither on “Next” nor on what led here', async () => {
  const add = vi.spyOn(extensions.own, 'put')
  await openSent()
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Add'))
  await press('Edit the code')
  await press('Next')
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Add'))
  expect(add).not.toHaveBeenCalled()
  await clock.pass(1)
  await clock.tap(button('Add'))
  expect(add).toHaveBeenCalledOnce()
})

it('takes nothing for a press on the list with the second half of a double tap that turned one on', async () => {
  const off = vi.spyOn(extensions.own, 'turnOff')
  await openSent()
  await press('Add')
  await until(() => expect(button('Turn off')).toBeDefined())
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Turn off'))
  expect(off).not.toHaveBeenCalled()
})

it('is for one conversation only once it’s chosen', async () => {
  await openSent()
  expect(choiceOf('Just me, everywhere in achat').checked).toBe(true)
  await choose('Just me, in one chat')
  expect(button('Add').disabled, 'or it would count everywhere').toBe(true)
  await press('Choose a chat')
  await press('Lunch')
  expect(page.textContent).toContain('Just for you, only in Lunch')
  await press('Add')
  await until(() => expect(extensions.own.list()).toMatchObject([{name: 'Quiet', rooms: ['!a:x']}]))
})

it('counts everywhere again if that’s chosen after a conversation', async () => {
  await openSent()
  await choose('Just me, in one chat')
  await press('Choose a chat')
  await press('Lunch')
  await choose('Just me, everywhere in achat')
  await press('Add')
  await until(() => expect(extensions.own.list()).toMatchObject([{rooms: null}]))
})

it('goes straight into a conversation if it’s for everybody there, and is on for the person', async () => {
  await openSent()
  await choose('Everyone in a chat')
  expect(button('Add')).toBeUndefined()
  expect(button('Share').disabled).toBe(true)
  await press('Choose a chat')
  await press('Lunch')
  await until(() => expect(button('Share').disabled).toBe(false))
  expect(page.textContent).toContain('The chat gets a message.')
  expect(page.textContent).toContain('For you it’s on there right away.')
  expect(page.textContent, 'also for them').toContain('can’t tell who wrote this')
  expect(page.textContent).toContain('Only turn on code by someone you’d trust')
  expect(put).not.toHaveBeenCalled()
  await press('Share')
  await until(() => expect(decodeURIComponent(location.hash)).toBe('#/room/!a:x/extensions'))
  expect(put.mock.calls).toEqual([['!a:x', {name: 'Quiet', source: CODE}, undefined, [], FOLLOWING]])
  expect(extensions.own.list(), 'only there').toEqual([])
  expect(extensions.state('!a:x', {id: 'new', eventId: '$new', addedBy: '@me:x'}).kind, 'nobody asks them again').not.toBe('new')
  await open()
  expect(page.textContent, 'it isn’t still waiting').toContain('In Lunch, shared with everyone there')
  expect([...page.querySelectorAll('h3')].map(({textContent}) => textContent), 'one line').toEqual(['“Quiet”On in Lunch.'])
})

it('offers the conversation that the person came from first, and says if they may not change it', async () => {
  mayChange = false
  await openSent('!a:x')
  await choose('Everyone in a chat')
  await until(() => expect(page.querySelector('[role=alert]')?.textContent).toBe('You can’t change extensions in “Lunch”. An admin can allow it for everyone there, on the chat’s page “Extensions”.'))
  expect(button('Share').disabled).toBe(true)
  await choose('Just me, in one chat')
  expect(page.querySelector('[role=alert]')).toBeNull()
  await press('Add')
  await until(() => expect(extensions.own.list()).toMatchObject([{rooms: ['!a:x']}]))
})

it('is an update if they have one with its name, and stays for whom that is', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// old`, rooms: ['!a:x']}))
  await openSent()
  expect(page.textContent).toContain('Update “Quiet”?')
  expect(page.textContent).toContain('This version is from someone else.')
  expect(page.textContent, 'that’s no question here').not.toContain('Who should have it?')
  await press('Update')
  await until(() => expect(extensions.own.list()).toMatchObject([{rooms: ['!a:x'], changes: 2}]))
  expect(await extensions.own.code(extensions.own.list()[0].hash)).toBe(CODE)
})

it('adds another one if its name is changed', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// old`, rooms: null}))
  await openSent()
  await press('Edit the code')
  await type(CODE.replace('Quiet', 'Silent'))
  await press('Next')
  expect(page.textContent).not.toContain('This replaces')
  await press('Add')
  await until(() => expect(extensions.own.list().map(({name}) => name)).toEqual(['Quiet', 'Silent']))
})

it('says that an update is for all places, if they have it in more than one', async () => {
  await act(async () => extensions.turnOn('!a:x', THERE, `${CODE}\n// old`))
  await act(async () => extensions.own.put({name: 'quiet', source: `${CODE}\n// old`, rooms: null}))
  await openSent()
  await until(() => expect(page.textContent).toContain('This updates yours, wherever you have it.'))
})

it('names the one that it replaces if that has another name', async () => {
  await act(async () => extensions.own.put({name: 'Silent', source: CODE.replace('Quiet', 'Silent'), rooms: null}))
  await open()
  await press('Edit the code')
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
  await press('Edit the code')
  await type(changed(5))
  await press('Next')
  expect([page.querySelector('.changes') === null, button('Skip to the end')], 'a short one needs none').toEqual([false, undefined])
  await press('Back')
  await type(changed(100))
  await press('Next')
  expect(button('Skip to the end')).toBeDefined()
})

it('leaves the focus on what comes next, for keys and screen readers', async () => {
  await openSent()
  const at = () => document.activeElement!.textContent
  expect(at()).toBe('Add “Quiet”?')
  await press('Edit the code')
  expect(at()).toBe('Edit the code')
  await press('Next')
  expect(at()).toBe('Add “Quiet”?')
  await press('Add')
  await until(() => expect(button('Turn off')).toBeDefined())
  expect(document.activeElement!.closest('section')!.contains(button('Turn off'))).toBe(true)
  await press('Edit the code')
  expect(at()).toBe('Edit the code')
  await type(`${CODE}\n// better`)
  await press('Next')
  await press('Update')
  await until(() => expect(document.activeElement!.closest('section')?.contains(button('Turn off'))).toBe(true))
  await press('Edit the code')
  await press('Cancel')
  expect(at()).toBe('Add an extension')
})

it.each([['the conversation it’s from', roomHref('!a:x'), 1], ['Settings', settingsHref, 0]])('leads back only to a conversation when the person doesn’t want it: from %s', async (_, before, times) => {
  const back = vi.spyOn(history, 'back').mockImplementation(() => {})
  await openSent()
  history.replaceState({before}, '')
  await press('Not now')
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
  await press('Add')
  expect(add.mock.calls[0][0]).toMatchObject({source: EDITED})
  await until(() => expect(button('Turn off')).toBeDefined())
  await act(async () => extensions.own.remove(extensions.own.list()[0].id))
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
  await clock.tap(button('Add'))
  expect(add).not.toHaveBeenCalled()
  await press('Add')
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
  expect(button('Add').disabled).toBe(true)
})

it('lets nobody call off or change what’s being done, and forgets no other code that came meanwhile', async () => {
  let done = () => {}
  vi.spyOn(extensions.own, 'put').mockImplementation(() => new Promise<void>(resolve => { done = resolve }))
  await openSent()
  await press('Add')
  expect([button('Not now').disabled, button('Edit the code').disabled, choiceOf('Just me, in one chat').closest('fieldset')!.disabled]).toEqual([true, true, true])
  drafts.save('extension', 'own', {source: EDITED, replacing: null, rooms: null})
  await act(async () => done())
  expect(drafts.saved('extension').get('own')).toMatchObject({source: EDITED})
})

it('shares one that’s there with a chat and leads there, unless the person went elsewhere meanwhile', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}))
  const move = async () => {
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
  expect(extensions.own.list()).toMatchObject([{rooms: null}])
  put.mockImplementationOnce(async () => {
    location.hash = '#/room/!b:x'
    return {id: 'another', eventId: '$another', addedBy: '@me:x'}
  })
  location.hash = '#/screen/extensions'
  await move()
  await until(() => expect(extensions.own.whole().some(({carried}) => carried?.id === 'another')).toBe(true))
  expect(location.hash).toBe('#/room/!b:x')
})

it('begins with the code that’s there to change one, and asks only before it forgets what the person wrote or changed', async () => {
  const other = CODE.replace('Quiet', 'Other')
  await act(async () => extensions.own.put({name: 'Other', source: other, rooms: null}))
  const editOther = async () => {
    await clock.pass(1000)
    await clock.tap([...page.querySelectorAll<HTMLButtonElement>('.extension-places button')].find(({textContent}) => textContent === 'Edit the code')!)
  }
  const isOther = () => until(() => expect(page.querySelector('textarea')?.value).toBe(other))
  await openSent()
  await editOther()
  await isOther()
  expect([asked(), button('Add')], 'what was sent is still in the message').toEqual([null, undefined])
  await type('let x')
  await type(other)
  await editOther()
  await until(() => expect(asked()).not.toBeNull())
  expect(await answer('Cancel')).toContain('You’ve written “Other” and haven’t added it yet. What you wrote is lost then.')
  await press('Cancel')
  await openSent()
  await press('Edit the code')
  await type(`${CODE}\n// mine`)
  await editOther()
  await until(() => expect(asked()).not.toBeNull())
  expect(await answer('Cancel')).toBe('Start over with other code?\nYou’ve changed “Quiet” and haven’t added it yet. Your changes are lost then.')
  expect(page.querySelector('textarea')!.value).toBe(`${CODE}\n// mine`)
  await editOther()
  await until(() => expect(asked()).not.toBeNull())
  await answer('Start over')
  await isOther()
  await editOther()
  await clock.pass(10)
  expect([asked(), page.querySelector('textarea')!.value], 'nobody has changed it').toEqual([null, other])
})

it('goes on saying whose code it was that somebody has changed, as long as much of it is left', async () => {
  const from = {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true, sentAt: 1}
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null, from}))
  await open()
  const change = async (source: string) => {
    await press('Edit the code')
    await until(() => expect(page.querySelector('textarea')).not.toBeNull())
    await type(source)
    await press('Next')
    await until(() => expect(button('Update').disabled).toBe(false))
  }
  await change(`${CODE}\n// mine`)
  expect([page.textContent!.includes('You changed this. The original was sent byAnn'), page.textContent!.includes('from someone else'), page.textContent!.includes('updating drops them')]).toEqual([true, false, false])
  await press('Update')
  await until(() => expect(extensions.own.list()[0].from).toEqual({...from, isChanged: true}))
  await change('/** @name Quiet */\nsend(everything, everywhere, atOnce)')
  expect([page.querySelector('.to-read')!.textContent!.includes('The original was sent by'), page.textContent!.includes('This looks like a different extension with the same name.')]).toEqual([false, true])
  await press('Update')
  await until(() => expect(extensions.own.list()[0].from).toBeNull())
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
  await clock.tap(button('Add'))
  expect(add).not.toHaveBeenCalled()
  await clock.pass(1)
  await clock.tap(button('Add'))
  expect(add).toHaveBeenCalledOnce()
})

it('has every warning in the part with the button, where “Skip to the end” leads', async () => {
  const long = (words: string) => `${CODE}\n${Array.from({length: 40}, (_, i) => `// ${words} ${i}`).join('\n')}`
  await act(async () => extensions.own.put({name: 'Quiet', source: long('old'), rooms: null}))
  const warningsFor = async (from: {encrypted?: boolean; trustIssue?: TrustIssue}) => {
    fillIn(makeChat(), extensions.own.list(), {source: long('new'), from: {...FROM, ...from, original: long('new')}})
    await open()
    const decision = page.querySelector<HTMLElement>('.decision')!
    decision.scrollIntoView = () => {}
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
const placeIn = (name: string) => [...page.querySelectorAll('section section')].find(each => each.querySelector('h4')!.textContent === name)!.textContent
it('says whether what runs in a chat replies by itself there', async () => {
  await act(async () => extensions.turnOn('!a:x', THERE, CODE))
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'mine'))
  const answering = vi.spyOn(extensions.own.answers, 'rooms').mockImplementation(id => (id === '!a:x there' ? ['!a:x'] : []))
  const state = vi.spyOn(extensions.own.ofRooms, 'state').mockReturnValue({kind: 'own'})
  await open()
  expect(placeIn('Lunch'), 'that one waits').not.toContain('Replies by itself there.')
  answering.mockImplementation(id => (id === 'mine' ? ['!a:x'] : []))
  await open()
  expect(placeIn('Lunch')).toContain('Replies by itself there.')
  state.mockReturnValue({kind: 'stuck'})
  await open()
  expect(placeIn('Lunch')).not.toContain('Replies by itself there.')
})

describe('one that they have in several places', () => {
  beforeEach(() => {
    extensions.dispose()
    extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: ({textLinksFacet}) => textLinksFacet.of({id: 'x', find: () => []})})})
  })
  const line = () => page.querySelector('.extension-line')!
  const both = async () => {
    await act(async () => extensions.turnOn('!a:x', THERE, CODE))
    await act(async () => extensions.own.put({name: 'QUIET', source: CODE, rooms: ['!a:x']}, 'mine'))
  }
  it('is one line, which says where it’s on', async () => {
    await both()
    await open()
    expect([page.querySelectorAll('.extension-line').length, line().textContent]).toEqual([1, '“QUIET”On in Lunch, and shared with Lunch.'])
    await act(async () => extensions.own.setRooms('mine', null))
    expect(line().textContent).toBe('“QUIET”On everywhere, and shared with Lunch.')
    await act(async () => extensions.own.turnOff('mine'))
    expect(line().textContent).toBe('“QUIET”On in Lunch.')
    await act(async () => extensions.turnOff('!a:x', THERE))
    await until(() => expect(line().textContent).toBe('“QUIET”Off.'))
  })
  it('is folded at first, unless something waits for them', async () => {
    await both()
    const isOpen = async () => {
      await act(async () => root.render(null))
      await act(async () => root.render(<AppProvider chat={makeChat()} runtime={runtime} extensions={extensions}><Page argument={null} /></AppProvider>))
      return line().getAttribute('aria-expanded')
    }
    expect([await isOpen(), page.querySelector('h4')]).toEqual(['false', null])
    extensions.own.stop([extensions.own.keyOf('mine')])
    expect(await isOpen()).toBe('true')
  })
  it('is removed in all of them', async () => {
    await both()
    await open()
    await press('Remove')
    expect(await answer('Remove')).toBe('Remove “QUIET” from all your devices?\nIt also stops for you in the chats where you have it. The others there keep it.')
    expect([extensions.own.list(), extensions.own.ofRooms.on()]).toEqual([[], []])
  })
  it('asks which version they want if there are two, and goes on with that one everywhere', async () => {
    await both()
    const all = [...extensions.own.whole()]
    vi.spyOn(extensions.own, 'versionsOf').mockImplementation(() => all)
    const agree = vi.spyOn(extensions.own, 'agree')
    await open()
    expect(page.textContent).toContain('You have two versions of this. Which one do you want?')
    const inOne = [...page.querySelectorAll('.extension-places .where button')].map(({textContent}) => textContent)
    expect(inOne, 'that would choose one, too').toEqual([])
    await act(async () => extensions.own.turnOff('mine'))
    expect(button('Turn on')).toBeUndefined()
    await press('Yours')
    const {id, hash} = extensions.own.list()[0]
    expect(agree).toHaveBeenCalledExactlyOnceWith(id, hash)
  })
  it('says which chats have another version, where theirs goes on', async () => {
    await act(async () => extensions.turnOn('!a:x', THERE, CODE))
    extensions.follow('!a:x', [THERE])
    await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null}, 'mine'))
    const hash = vi.fn(async () => extensions.own.list()[0].hash)
    look.mockImplementation(async () => ({hash: await hash()}))
    await open()
    await until(() => expect(hash).toHaveBeenCalled())
    expect(page.textContent, 'the chat has theirs by now').not.toContain('has another version')
    hash.mockResolvedValue('other')
    await open()
    await until(() => expect(page.textContent).toContain('“Lunch” has another version. Yours goes on there. See what changed'))
    await act(async () => extensions.own.stop([extensions.own.keyOf('mine')]))
    expect(page.textContent).toContain('“Lunch” has another version. The one you have: Off, because achat froze while it was running. See what changed')
  })
  it('tells two of their own apart that are for the same places, and only one is left once they’ve chosen', async () => {
    await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'one'))
    await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null}, 'two', undefined, 'one'))
    await open()
    expect([...page.querySelectorAll('.extension-places [role=group] button, h4')].map(({textContent}) => textContent)).toEqual(['Yours, everywhere (1)', 'Yours, everywhere (2)', 'Everywhere in achat (1)', 'Everywhere in achat (2)'])
    await press('Yours, everywhere (2)')
    await until(() => expect(extensions.own.list().map(({id, rooms: its}) => [id, its])).toEqual([['two', null]]))
  })
  it('takes the second half of a double tap on “Turn off” for nothing, where the next chat’s comes under it', async () => {
    await act(async () => extensions.turnOn('!a:x', THERE, CODE))
    await act(async () => extensions.turnOn('!b:x', {...THERE, id: 'b'}, CODE))
    await open()
    await clock.pass(1000)
    await clock.tap(button('Turn off'))
    await clock.pass(HALF_TO_HALF_MS)
    await clock.tap(button('Turn off'))
    expect(extensions.own.ofRooms.on()).toHaveLength(1)
  })
  it('warns about somebody else’s with its name, and compares, also if they have it only from a chat', async () => {
    await act(async () => extensions.turnOn('!a:x', THERE, `${CODE}\n// before`, {from: {id: '@bob:x', name: 'Bob', isChanged: false, isSure: true}}))
    await openSent()
    await until(() => expect(page.querySelector('.decision')!.textContent).toContain('This version is from someone else. Yours is from Bob @bob:x'))
    await until(() => expect(page.textContent).toContain('What changed since the version you have'))
  })
  it('isn’t updated by the same code where this device doesn’t have that yet', async () => {
    await both()
    vi.spyOn(extensions.own, 'hasCode').mockReturnValue(false)
    await openSent()
    for (let i = 0; i < 3; i++) {
      await hashOf(CODE) // as the page does
      await clock.pass(0)
    }
    expect(page.textContent).toContain('You have this version.')
    expect(page.textContent).not.toContain('This updates yours')
    vi.spyOn(extensions.own, 'state').mockReturnValue({kind: 'new'})
    await openSent()
    expect(page.textContent, 'they’ve never looked at it here').toContain('Update “Quiet”?')
  })
  it('gets one more chat, and leaves none', async () => {
    await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: ['!b:x']}, 'mine'))
    fillIn(makeChat(), extensions.own.list(), {source: CODE, from: FROM, here: '!a:x', onlyIn: '!a:x'})
    await open()
    await choose('Just me, in one chat')
    await press('Add')
    await until(() => expect(extensions.own.list()[0].rooms).toEqual(['!b:x', '!a:x']))
  })
})

it('says before it’s added that they have one with this name on another device, which this one doesn’t follow yet', async () => {
  const items = [{id: 'elsewhere', carried: null, name: 'Quiet', from: null, hash: 'h', at: 'a', rooms: null, removed: false, changes: 1, offs: {}}]
  const asking = vi.spyOn(extensions.own, 'asking').mockReturnValue({id: 'list', revision: 1, items: [{...items[0], name: 'Other'}]})
  vi.spyOn(extensions.own, 'codeAsked').mockResolvedValue('elsewhere()')
  const warning = () => page.querySelector('.decision')!.textContent!.includes('You have an extension called “Quiet” on another device. Decide first whether this device uses your extensions.')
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
