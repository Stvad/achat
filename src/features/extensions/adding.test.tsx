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
import * as texts from './texts'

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
  expect(page.querySelector('h3')!.textContent).toBe(texts.askAdd('Quiet'))
  expect(page.textContent).toContain(`${texts.youDoNotHaveThis} ${texts.nothingRunsUntil}`)
  expect(page.textContent).toContain(`${texts.authorSays}Hides the noise.`)
  expect(page.textContent).toContain(`${texts.sentBy}Ann@ann:x`)
  expect(page.querySelector('pre'), 'folded, with how much it is').toBeNull()
  expect(page.textContent).toContain(`${texts.code}, ${texts.lines(3)}, 75 B`)
  await press(texts.showCode)
  expect(page.querySelector('pre')!.textContent).toBe(CODE)
  const [turnOn, ...warnings] = [button(texts.add), page.querySelector('.danger')!, [...page.querySelectorAll('.error')].find(({textContent}) => textContent!.includes(texts.unknownWriter))!]
  warnings.forEach(warning => expect(warning.compareDocumentPosition(turnOn) & Node.DOCUMENT_POSITION_FOLLOWING, 'before the button').toBeTruthy())
  expect(extensions.own.list()).toEqual([])
})

it('begins with the text box where the person writes it, or had begun to change what was sent', async () => {
  await open()
  await press(texts.addAnExtension)
  expect([page.querySelector('textarea')!.value, button(texts.add)]).toEqual(['', undefined])
  await press(texts.cancel)
  await openSent()
  await press(texts.editCode)
  expect([button(texts.undoChanges), button(texts.notNow)], 'there are none').toEqual([undefined, undefined])
  await press(texts.back)
  await press(texts.editCode)
  await type(`${CODE}\n// not so`)
  await press(texts.undoChanges)
  expect(page.querySelector('pre'), 'folded, with how much it is').toBeNull()
  expect(page.textContent).toContain(`${texts.code}, ${texts.lines(3)}, 75 B`)
  await press(texts.showCode)
  expect(page.querySelector('pre')!.textContent).toBe(CODE)
  await press(texts.editCode)
  await type(`${CODE}\n// mine`)
  drafts = device.reopen()
  await open()
  expect(page.querySelector('textarea')!.value).toBe(`${CODE}\n// mine`)
  expect(button(texts.add)).toBeUndefined()
})

it('turns nothing on with the second half of a double tap, neither on “Next” nor on what led here', async () => {
  const add = vi.spyOn(extensions.own, 'put')
  await openSent()
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button(texts.add))
  await press(texts.editCode)
  await press(texts.next)
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button(texts.add))
  expect(add).not.toHaveBeenCalled()
  await clock.pass(1)
  await clock.tap(button(texts.add))
  expect(add).toHaveBeenCalledOnce()
})

it('takes nothing for a press on the list with the second half of a double tap that turned one on', async () => {
  const off = vi.spyOn(extensions.own, 'turnOff')
  await openSent()
  await press(texts.add)
  await until(() => expect(button(texts.turnOff)).toBeDefined())
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button(texts.turnOff))
  expect(off).not.toHaveBeenCalled()
})

it('is for one conversation only once it’s chosen', async () => {
  await openSent()
  expect(choiceOf(texts.justMeEverywhere).checked).toBe(true)
  await choose(texts.justMeInOne)
  expect(button(texts.add).disabled, 'or it would count everywhere').toBe(true)
  await press(texts.chooseAChat)
  await press('Lunch')
  expect(page.textContent).toContain(texts.onlyIn('Lunch'))
  await press(texts.add)
  await until(() => expect(extensions.own.list()).toMatchObject([{name: 'Quiet', rooms: ['!a:x']}]))
})

it('counts everywhere again if that’s chosen after a conversation', async () => {
  await openSent()
  await choose(texts.justMeInOne)
  await press(texts.chooseAChat)
  await press('Lunch')
  await choose(texts.justMeEverywhere)
  await press(texts.add)
  await until(() => expect(extensions.own.list()).toMatchObject([{rooms: null}]))
})

it('goes straight into a conversation if it’s for everybody there, and is on for the person', async () => {
  await openSent()
  await choose(texts.everyoneInAChat)
  expect(button(texts.add)).toBeUndefined()
  expect(button(texts.share).disabled).toBe(true)
  await press(texts.chooseAChat)
  await press('Lunch')
  await until(() => expect(button(texts.share).disabled).toBe(false))
  expect(page.textContent).toContain(texts.chatGetsMessage)
  expect(page.textContent).toContain(texts.onThereRightAway)
  expect(page.textContent, 'also for them').toContain(texts.unknownWriter)
  expect(page.textContent).toContain(texts.dangerTrust)
  expect(put).not.toHaveBeenCalled()
  await press(texts.share)
  await until(() => expect(decodeURIComponent(location.hash)).toBe('#/room/!a:x/extensions'))
  expect(put.mock.calls).toEqual([['!a:x', {name: 'Quiet', source: CODE}, undefined, [], FOLLOWING]])
  expect(extensions.own.list(), 'only there').toEqual([])
  expect(extensions.state('!a:x', {id: 'new', eventId: '$new', addedBy: '@me:x'}).kind, 'nobody asks them again').not.toBe('new')
  await open()
  expect(page.textContent, 'it isn’t still waiting').toContain(texts.sharedWithEveryone('Lunch'))
  expect([...page.querySelectorAll('h3')].map(({textContent}) => textContent), 'one line').toEqual([`“Quiet”${texts.onWhere(texts.inChats('Lunch'))}`])
})

it('offers the conversation that the person came from first, and says if they may not change it', async () => {
  mayChange = false
  await openSent('!a:x')
  await choose(texts.everyoneInAChat)
  await until(() => expect(page.querySelector('[role=alert]')?.textContent).toBe(texts.mayNotChange('Lunch')))
  expect(button(texts.share).disabled).toBe(true)
  await choose(texts.justMeInOne)
  expect(page.querySelector('[role=alert]')).toBeNull()
  await press(texts.add)
  await until(() => expect(extensions.own.list()).toMatchObject([{rooms: ['!a:x']}]))
})

it('is an update if they have one with its name, and stays for whom that is', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// old`, rooms: ['!a:x']}))
  await openSent()
  expect(page.textContent).toContain(texts.askUpdate('Quiet'))
  expect(page.textContent).toContain(texts.fromSomeoneElse)
  expect(page.textContent, 'that’s no question here').not.toContain(texts.whoShouldHaveIt)
  await press(texts.update)
  await until(() => expect(extensions.own.list()).toMatchObject([{rooms: ['!a:x'], changes: 2}]))
  expect(await extensions.own.code(extensions.own.list()[0].hash)).toBe(CODE)
})

it('adds another one if its name is changed', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// old`, rooms: null}))
  await openSent()
  await press(texts.editCode)
  await type(CODE.replace('Quiet', 'Silent'))
  await press(texts.next)
  for (const words of [texts.replacesYours('Quiet'), texts.replacesThere]) expect(page.textContent).not.toContain(words)
  await press(texts.add)
  await until(() => expect(extensions.own.list().map(({name}) => name)).toEqual(['Quiet', 'Silent']))
})

it('says that an update is for all places, if they have it in more than one', async () => {
  await act(async () => extensions.turnOn('!a:x', THERE, `${CODE}\n// old`))
  await act(async () => extensions.own.put({name: 'quiet', source: `${CODE}\n// old`, rooms: null}))
  await openSent()
  await until(() => expect(page.textContent).toContain(texts.updatesYours))
})

it('names the one that it replaces if that has another name', async () => {
  await act(async () => extensions.own.put({name: 'Silent', source: CODE.replace('Quiet', 'Silent'), rooms: null}))
  await open()
  await press(texts.editCode)
  await type(CODE)
  await press(texts.next)
  expect(page.textContent).toContain(`${texts.replacesYours('Silent')} ${texts.onAllDevices}`)
})

it('has the way past the code only while that’s open, for the next code, too', async () => {
  await openSent()
  expect(button(texts.skipToEnd)).toBeUndefined()
  await press(texts.showCode)
  expect(button(texts.skipToEnd)).toBeDefined()
  await press(texts.editCode)
  await press(texts.next)
  expect(button(texts.skipToEnd)).toBeUndefined()
})

it('has the way past a long comparison, too, as long as that’s there', async () => {
  const changed = (lines: number) => `${CODE}\n${Array.from({length: 200}, (_, i) => `// ${i < lines ? 'another ' : ''}${i}\n`).join('')}`
  await extensions.own.put({name: 'Quiet', source: changed(0), rooms: null}, 'one')
  await open()
  await press(texts.editCode)
  await type(changed(5))
  await press(texts.next)
  expect([page.querySelector('.changes') === null, button(texts.skipToEnd)], 'a short one needs none').toEqual([false, undefined])
  await press(texts.back)
  await type(changed(100))
  await press(texts.next)
  expect(button(texts.skipToEnd)).toBeDefined()
})

it('leaves the focus on what comes next, for keys and screen readers', async () => {
  await openSent()
  const at = () => document.activeElement!.textContent
  expect(at()).toBe(texts.askAdd('Quiet'))
  await press(texts.editCode)
  expect(at()).toBe(texts.editCode)
  await press(texts.next)
  expect(at()).toBe(texts.askAdd('Quiet'))
  await press(texts.add)
  await until(() => expect(button(texts.turnOff)).toBeDefined())
  expect(document.activeElement!.closest('section')!.contains(button(texts.turnOff))).toBe(true)
  await press(texts.editCode)
  expect(at()).toBe(texts.editCode)
  await type(`${CODE}\n// better`)
  await press(texts.next)
  await press(texts.update)
  await until(() => expect(document.activeElement!.closest('section')?.contains(button(texts.turnOff))).toBe(true))
  await press(texts.editCode)
  await press(texts.cancel)
  expect(at()).toBe(texts.addAnExtension)
})

it.each([['the conversation it’s from', roomHref('!a:x'), 1], ['Settings', settingsHref, 0]])('leads back only to a conversation when the person doesn’t want it: from %s', async (_, before, times) => {
  const back = vi.spyOn(history, 'back').mockImplementation(() => {})
  await openSent()
  history.replaceState({before}, '')
  await press(texts.notNow)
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
  await press(texts.editCode)
  await type(EDITED)
  await press(texts.next)
  await press(texts.showCode)
  expect(page.querySelector('pre')!.textContent).toBe(EDITED)
}
it('turns on and offers what’s shown, also after somebody changed it', async () => {
  const add = vi.spyOn(extensions.own, 'put')
  await openSent('!a:x')
  await edit()
  await press(texts.add)
  expect(add.mock.calls[0][0]).toMatchObject({source: EDITED})
  await until(() => expect(button(texts.turnOff)).toBeDefined())
  await act(async () => extensions.own.remove(extensions.own.list()[0].id))
  await openSent('!a:x')
  await edit()
  await choose(texts.everyoneInAChat)
  await until(() => expect(button(texts.share).disabled).toBe(false))
  await press(texts.share)
  await until(() => expect(put.mock.calls).toEqual([['!a:x', {name: 'Quiet', source: EDITED}, undefined, [], FOLLOWING]]))
})

it('turns nothing on, and takes no other conversation, with the second half of a double tap in a list', async () => {
  const [add, move] = [vi.spyOn(extensions.own, 'put'), vi.spyOn(extensions.own, 'setRooms')]
  await openSent()
  await choose(texts.justMeInOne)
  await press(texts.chooseAChat)
  await press('Lunch')
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button(texts.add))
  expect(add).not.toHaveBeenCalled()
  await press(texts.add)
  await until(() => expect(button(texts.sendACopy)).toBeDefined()) // the page for adding has a “Change”, too
  await press(texts.change)
  await press(texts.justMeInOne)
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button('Lunch'))
  expect(move).not.toHaveBeenCalled()
  await press('Lunch')
  expect(move).toHaveBeenCalledOnce()
})

it('still knows after achat was closed that it’s for one conversation, though none was chosen', async () => {
  await openSent()
  await choose(texts.justMeInOne)
  drafts = device.reopen()
  await open()
  expect(choiceOf(texts.justMeInOne).checked).toBe(true)
  expect(button(texts.add).disabled).toBe(true)
})

it('lets nobody call off or change what’s being done, and forgets no other code that came meanwhile', async () => {
  let done = () => {}
  vi.spyOn(extensions.own, 'put').mockImplementation(() => new Promise<void>(resolve => { done = resolve }))
  await openSent()
  await press(texts.add)
  expect([button(texts.notNow).disabled, button(texts.editCode).disabled, choiceOf(texts.justMeInOne).closest('fieldset')!.disabled]).toEqual([true, true, true])
  drafts.save('extension', 'own', {source: EDITED, replacing: null, rooms: null})
  await act(async () => done())
  expect(drafts.saved('extension').get('own')).toMatchObject({source: EDITED})
})

it('shares one that’s there with a chat and leads there, unless the person went elsewhere meanwhile', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}))
  const move = async () => {
    await open()
    await press(texts.change)
    await press(texts.everyoneInAChat)
    await press('Lunch')
    const offer = () => [...page.querySelectorAll<HTMLButtonElement>('dialog button')].find(({textContent}) => textContent === texts.share)!
    await until(() => expect(offer().disabled).toBe(false))
    await press(texts.anotherChat)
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
    await clock.tap([...page.querySelectorAll<HTMLButtonElement>('.extension-places button')].find(({textContent}) => textContent === texts.editCode)!)
  }
  const isOther = () => until(() => expect(page.querySelector('textarea')?.value).toBe(other))
  await openSent()
  await editOther()
  await isOther()
  expect([asked(), button(texts.add)], 'what was sent is still in the message').toEqual([null, undefined])
  await type('let x')
  await type(other)
  await editOther()
  await until(() => expect(asked()).not.toBeNull())
  expect(await answer('Cancel')).toContain(texts.writtenIsLost('“Other”'))
  await press(texts.cancel)
  await openSent()
  await press(texts.editCode)
  await type(`${CODE}\n// mine`)
  await editOther()
  await until(() => expect(asked()).not.toBeNull())
  expect(await answer('Cancel')).toBe(`${texts.askOtherCode}\n${texts.changesAreLost('“Quiet”')}`)
  expect(page.querySelector('textarea')!.value).toBe(`${CODE}\n// mine`)
  await editOther()
  await until(() => expect(asked()).not.toBeNull())
  await answer(texts.startOver)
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
    await press(texts.editCode)
    await until(() => expect(page.querySelector('textarea')).not.toBeNull())
    await type(source)
    await press(texts.next)
    await until(() => expect(button(texts.update).disabled).toBe(false))
  }
  await change(`${CODE}\n// mine`)
  expect([page.textContent!.includes(`${texts.changedByYou}Ann`), page.textContent!.includes(texts.fromSomeoneElse), page.textContent!.includes(texts.updatingDropsChanges)]).toEqual([true, false, false])
  await press(texts.update)
  await until(() => expect(extensions.own.list()[0].from).toEqual({...from, isChanged: true}))
  await change('/** @name Quiet */\nsend(everything, everywhere, atOnce)')
  expect([page.querySelector('.to-read')!.textContent!.includes(texts.changedByYou), page.textContent!.includes(texts.looksDifferent)]).toEqual([false, true])
  await press(texts.update)
  await until(() => expect(extensions.own.list()[0].from).toBeNull())
})

describe('opening code from a message while other code waits', () => {
  const COLOURS = CODE.replace('Quiet', 'Colours')
  const openColours = (source = COLOURS) => fillIn(makeChat(), extensions.own.list(), {source, from: {...FROM, original: source}})
  const waits = () => (drafts.saved('extension').get('own') as {source: string}).source
  const change = async (source: string) => {
    await openSent()
    await press(texts.editCode)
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
    const {question} = await answering(texts.goOnWith('Quiet'), () => openColours())
    expect(question).toBe(`${texts.askOpenInstead('Colours', 'Quiet')}\n${texts.changesAreLost('“Quiet”')}`)
    expect([waits(), location.hash]).toEqual([mine, '#/screen/extensions'])
    location.hash = here
    await answering(texts.openOne('Colours'), () => openColours())
    expect([waits(), location.hash.startsWith('#/screen/extensions/')]).toEqual([COLOURS, true])
  })

  it('asks also if it’s as it came, but can’t be had from there any more', async () => {
    await fillIn(makeChat(), extensions.own.list(), {source: CODE, from: {...FROM, isOnlyHere: true}})
    location.hash = roomHref('!a:x')
    expect((await answering(texts.goOnWith('Quiet'), () => openColours())).question).toBe(`${texts.askOpenInstead('Colours', 'Quiet')}\n${texts.lostWithItsChat('“Quiet”')}`)
    expect(waits()).toBe(CODE)
  })

  it.each([
    ['the same name', `${CODE}\n// mine`, `${CODE}\n// newer`, texts.askOpenSameInstead('Quiet')],
    ['no name', 'let x', 'let y', texts.askOpenNamelessInstead],
  ])('can be told apart also with %s', async (_, mine, theirs, title) => {
    await change(mine)
    const {question} = await answering(texts.goOnWithYours, () => openColours(theirs))
    expect(question.split('\n')[0]).toBe(title)
    await answering(texts.openThisOne, () => openColours(theirs))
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
    expect((await answering('Cancel', () => openColours())).question).toBe(`${texts.askOpenInsteadOfUnread('Colours')}\n${texts.unreadIsLost}`)
    expect(location.hash).toBe(roomHref('!a:x'))
  })
})

it('moves only one that’s on', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}))
  await open()
  await press(texts.turnOff)
  await press(texts.change)
  expect(button(texts.everyoneInAChat).disabled).toBe(true)
  expect(button(texts.everyoneInAChat).textContent).toContain(texts.turnOnFirst)
})

it('goes back to the version before once, also with a double tap or a held key', async () => {
  await extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'one')
  await extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null}, 'one')
  await open()
  const back = vi.spyOn(extensions.own, 'goBack')
  await press(texts.goBackTo(texts.versionHadBefore))
  await until(() => expect(page.textContent).toContain(texts.youAreBackTo(texts.versionHadBefore)))
  expect(button(texts.goBackTo(texts.versionHadBefore))).toBeUndefined()
  expect(back).toHaveBeenCalledOnce()
  expect(await extensions.own.code(extensions.own.list()[0].hash)).toBe(CODE)
})

it('turns nothing on with the second half of a double tap on “Skip to the end”, which “Turn on” comes under', async () => {
  const add = vi.spyOn(extensions.own, 'put')
  await openSent()
  page.querySelector<HTMLElement>('.decision')!.scrollIntoView = () => {}
  await press(texts.showCode)
  await press(texts.skipToEnd)
  await clock.pass(HALF_TO_HALF_MS)
  await clock.tap(button(texts.add))
  expect(add).not.toHaveBeenCalled()
  await clock.pass(1)
  await clock.tap(button(texts.add))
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
    await press(texts.skipToEnd)
    expect([document.activeElement, decision.contains(button(texts.update))]).toEqual([decision, true])
    return decision.textContent
  }
  const unverified = await warningsFor({encrypted: true})
  expect(unverified).toContain(texts.notVerified('Ann'))
  expect(unverified).toContain(texts.fromSomeoneElse)
  expect(await warningsFor({encrypted: true, trustIssue: {text: 'Sent from an unknown device', level: 'warning'}})).toContain(`Sent from an unknown device. ${texts.maybeSomebodyElse}`)
  expect(await warningsFor({})).toContain(texts.unknownWriter)
})

it('doesn’t say that nobody notices one that answers by itself', async () => {
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}))
  const where = () => [...page.querySelectorAll('.where p')].map(({textContent}) => textContent)
  await open()
  expect(where()).toEqual([`${texts.everywhereForYou} ${texts.nobodyElseIsTold}`])
  vi.spyOn(extensions.own.answers, 'rooms').mockReturnValue(['!a:x'])
  await open()
  expect(where()).toEqual([texts.everywhereForYou])
  await press(texts.change)
  expect(page.querySelector('dialog')!.textContent).not.toContain(texts.nobodyElseIsTold)
})

const THERE = {id: 'there', eventId: '$there', addedBy: '@me:x'}
const placeIn = (name: string) => [...page.querySelectorAll('section section')].find(each => each.querySelector('h4')!.textContent === name)!.textContent
it('says whether what runs in a chat replies by itself there', async () => {
  await act(async () => extensions.turnOn('!a:x', THERE, CODE))
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'mine'))
  const answering = vi.spyOn(extensions.own.answers, 'rooms').mockImplementation(id => (id === '!a:x there' ? ['!a:x'] : []))
  const state = vi.spyOn(extensions.own.ofRooms, 'state').mockReturnValue({kind: 'own'})
  await open()
  expect(placeIn('Lunch'), 'that one waits').not.toContain(texts.repliesThere)
  answering.mockImplementation(id => (id === 'mine' ? ['!a:x'] : []))
  await open()
  expect(placeIn('Lunch')).toContain(texts.repliesThere)
  state.mockReturnValue({kind: 'stuck'})
  await open()
  expect(placeIn('Lunch')).not.toContain(texts.repliesThere)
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
    expect([page.querySelectorAll('.extension-line').length, line().textContent]).toEqual([1, `“QUIET”${texts.onAndShared(texts.inChats('Lunch'), 'Lunch')}`])
    await act(async () => extensions.own.setRooms('mine', null))
    expect(line().textContent).toBe(`“QUIET”${texts.onAndShared(texts.everywhere, 'Lunch')}`)
    await act(async () => extensions.own.turnOff('mine'))
    expect(line().textContent).toBe(`“QUIET”${texts.onWhere(texts.inChats('Lunch'))}`)
    await act(async () => extensions.turnOff('!a:x', THERE))
    await until(() => expect(line().textContent).toBe(`“QUIET”${texts.states.off}`))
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
    await press(texts.remove)
    expect(await answer(texts.remove)).toBe(`${texts.askRemove('QUIET')}\n${texts.removeMeansInChats}`)
    expect([extensions.own.list(), extensions.own.ofRooms.on()]).toEqual([[], []])
  })
  it('asks which version they want if there are two, and goes on with that one everywhere', async () => {
    await both()
    const all = [...extensions.own.whole()]
    vi.spyOn(extensions.own, 'versionsOf').mockImplementation(() => all)
    const agree = vi.spyOn(extensions.own, 'agree')
    await open()
    expect(page.textContent).toContain(texts.askWhichVersion(2))
    const inOne = [...page.querySelectorAll('.extension-places .where button')].map(({textContent}) => textContent)
    expect(inOne, 'that would choose one, too').toEqual([])
    await act(async () => extensions.own.turnOff('mine'))
    expect(button(texts.turnOn)).toBeUndefined()
    await press(texts.yourVersion)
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
    expect(page.textContent, 'the chat has theirs by now').not.toContain(texts.hasAnother('Lunch'))
    hash.mockResolvedValue('other')
    await open()
    await until(() => expect(page.textContent).toContain(`${texts.hasAnother('Lunch')} ${texts.yoursGoesOnThere} ${texts.seeWhatChanged}`))
    await act(async () => extensions.own.stop([extensions.own.keyOf('mine')]))
    expect(page.textContent).toContain(`${texts.hasAnother('Lunch')} ${texts.theOneYouHave(texts.states.stuck)} ${texts.seeWhatChanged}`)
  })
  it('tells two of their own apart that are for the same places, and only one is left once they’ve chosen', async () => {
    await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'one'))
    await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null}, 'two', undefined, 'one'))
    await open()
    expect([...page.querySelectorAll('.extension-places [role=group] button, h4')].map(({textContent}) => textContent)).toEqual([`${texts.yourVersionEverywhere} (1)`, `${texts.yourVersionEverywhere} (2)`, `${texts.everywhereInAchat} (1)`, `${texts.everywhereInAchat} (2)`])
    await press(`${texts.yourVersionEverywhere} (2)`)
    await until(() => expect(extensions.own.list().map(({id, rooms: its}) => [id, its])).toEqual([['two', null]]))
  })
  it('takes the second half of a double tap on “Turn off” for nothing, where the next chat’s comes under it', async () => {
    await act(async () => extensions.turnOn('!a:x', THERE, CODE))
    await act(async () => extensions.turnOn('!b:x', {...THERE, id: 'b'}, CODE))
    await open()
    await clock.pass(1000)
    await clock.tap(button(texts.turnOff))
    await clock.pass(HALF_TO_HALF_MS)
    await clock.tap(button(texts.turnOff))
    expect(extensions.own.ofRooms.on()).toHaveLength(1)
  })
  it('warns about somebody else’s with its name, and compares, also if they have it only from a chat', async () => {
    await act(async () => extensions.turnOn('!a:x', THERE, `${CODE}\n// before`, {from: {id: '@bob:x', name: 'Bob', isChanged: false, isSure: true}}))
    await openSent()
    await until(() => expect(page.querySelector('.decision')!.textContent).toContain(`${texts.fromSomeoneElse} ${texts.yoursIsFrom('Bob')} @bob:x`))
    await until(() => expect(page.textContent).toContain(texts.changedSince(texts.versionYouHave)))
  })
  it('isn’t updated by the same code where this device doesn’t have that yet', async () => {
    await both()
    vi.spyOn(extensions.own, 'hasCode').mockReturnValue(false)
    await openSent()
    for (let i = 0; i < 3; i++) {
      await hashOf(CODE) // as the page does
      await clock.pass(0)
    }
    expect(page.textContent).toContain(texts.youHaveIt.on)
    expect(page.textContent).not.toContain(texts.updatesYours)
    vi.spyOn(extensions.own, 'state').mockReturnValue({kind: 'new'})
    await openSent()
    expect(page.textContent, 'they’ve never looked at it here').toContain(texts.askUpdate('Quiet'))
  })
  it('gets one more chat, and leaves none', async () => {
    await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: ['!b:x']}, 'mine'))
    fillIn(makeChat(), extensions.own.list(), {source: CODE, from: FROM, here: '!a:x', onlyIn: '!a:x'})
    await open()
    await choose(texts.justMeInOne)
    await press(texts.add)
    await until(() => expect(extensions.own.list()[0].rooms).toEqual(['!b:x', '!a:x']))
  })
})

it('says before it’s added that they have one with this name on another device, which this one doesn’t follow yet', async () => {
  const items = [{id: 'elsewhere', carried: null, name: 'Quiet', from: null, hash: 'h', at: 'a', rooms: null, removed: false, changes: 1, offs: {}}]
  const asking = vi.spyOn(extensions.own, 'asking').mockReturnValue({id: 'list', revision: 1, items: [{...items[0], name: 'Other'}]})
  vi.spyOn(extensions.own, 'codeAsked').mockResolvedValue('elsewhere()')
  const warning = () => page.querySelector('.decision')!.textContent!.includes(`${texts.onAnotherDevice('Quiet')} ${texts.decideFirst}`)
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
  await press(`${texts.goBackTo(texts.versionHadBefore)} ${texts.ifOff}`)
  await until(() => expect(page.textContent).toContain(texts.youAreBackTo(texts.versionHadBefore)))
  expect(extensions.own.isOn(extensions.own.list()[0])).toBe(false)
})

it('says from which day the version before is', async () => {
  const sentOn = (day: number) => ({id: '@ann:x', name: 'Ann', isChanged: false, isSure: true, sentAt: Number(new Date(2020, 4, day))})
  await extensions.own.put({name: 'Quiet', source: CODE, rooms: null, from: sentOn(3)}, 'one')
  await extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null, from: sentOn(5)}, 'one')
  await open()
  const which = texts.versionFrom(formatDate(sentOn(3).sentAt, Date.now()))
  await press(texts.goBackTo(which))
  await until(() => expect(page.textContent).toContain(texts.youAreBackTo(which)))
})

it('says beside the way back that answering by itself has to be allowed again', async () => {
  await extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, 'one')
  await extensions.own.put({name: 'Quiet', source: `${CODE}\n// better`, rooms: null}, 'one')
  vi.spyOn(extensions.own.answers, 'rooms').mockReturnValue(['!a:x'])
  await open()
  expect(page.textContent).toContain(texts.allowRepliesAgainIfBack)
})

describe('long code that isn’t added yet', () => {
  const LONG = `${CODE}\n//${'x'.repeat(60_000)}`
  const settle = () => until(() => expect(page.textContent).not.toContain(texts.oneMoment))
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
    await press(texts.showCode)
    expect(page.querySelector('pre')!.textContent).toBe(LONG)
    expect(page.textContent).toContain(`${texts.sentBy}Ann@ann:x`)
    await press(texts.editCode)
    await type(`${LONG}\n// mine`)
    await clock.pass(10)
    await again()
    expect(page.querySelector('textarea')!.value).toBe(`${LONG}\n// mine`)
    await press(texts.cancel)
    await again()
    expect([page.querySelectorAll('textarea').length, device.isEmpty()]).toEqual([0, true])
  })

  it('says so if the device has no room for it', async () => {
    device.fill()
    await open()
    await press(texts.addAnExtension)
    await type(LONG)
    await until(() => expect(page.textContent).toContain(texts.notKept))
    await type(CODE)
    expect(page.textContent).not.toContain(texts.notKept)
  })

  it('says how many characters in it can’t be seen, and marks those once they come into sight', async () => {
    await open()
    await press(texts.addAnExtension)
    await type(`${CODE}\n${'x\u200b\n'.repeat(1001)}`)
    await press(texts.next)
    expect(page.textContent).toContain(texts.invisibleCharacters(1001))
    await press(texts.showCode)
    expect([page.querySelectorAll('mark').length, page.querySelector('pre')!.textContent.split('\u200b').length]).toEqual([0, 1002])
    await act(async () => watched.forEach(come => come()))
    expect(page.querySelectorAll('mark')).toHaveLength(1001)
  })
})

it('says so if the device doesn’t give what was written there, which comes back with another try, or goes if the person says so', async () => {
  const long = `${CODE}\n// ${'x'.repeat(60_000)}`
  await open()
  await press(texts.addAnExtension)
  await type(long)
  await until(() => expect(drafts.saved('extension').get('own')).toHaveProperty('long'))
  const again = async () => {
    drafts = device.reopen()
    vi.spyOn(drafts.files, 'all').mockRejectedValueOnce(new Error('The storage doesn’t answer.'))
    await open()
    await until(() => expect(page.textContent).toContain(texts.unfinished))
    expect(button(texts.addAnExtension), 'or that would take the place of it').toBeUndefined()
  }
  await again()
  await press(texts.tryAgain)
  await until(() => expect(page.querySelector('textarea')?.value).toBe(long))
  await again()
  await press(texts.deleteIt)
  await answer(texts.keepIt)
  expect(drafts.saved('extension').get('own')).toHaveProperty('long')
  await press(texts.deleteIt)
  await answer(texts.deleteForGood)
  expect([button(texts.addAnExtension) !== undefined, drafts.saved('extension').get('own')]).toEqual([true, undefined])
  await until(async () => expect(await drafts.files.all('extension-code')).toEqual([]))
})
