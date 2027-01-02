import {act, useEffect, type ComponentType} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {answer, asked} from '@/app/ask.testing'
import {AppProvider} from '@/app/context'
import {actionsFacet, noticesFacet, panelsFacet, roomActionsFacet, roomBannersFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import type {Extension} from '@/app/extensions/offer'
import {createExtensions} from '@/app/extensions/running'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {ExtensionCode, Identity, OwnExtensionList, RoomExtension, RoomPerson, Following} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {Gone} from '@/chat/codeFiles'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {pointing} from '../changeThis/pointing'
import {Larger} from '../../../shared/codeFile'
import {readClaims} from '../../../shared/extension'
import {extensionsFeature} from './index'
import {CalledOff} from './transfer'

const ROOM = '!a:x'
const runtime = resolveFacetRuntimeSync(extensionsFeature)
const [{Component: Panel}] = runtime.read(panelsFacet)
const [{Component: Own}] = runtime.read(screensFacet)
const one = (id: string, eventId: string): RoomExtension => ({id, eventId, addedBy: '@ann:x'})
const code = (name: string, more = '') => `/** @name ${name} */${more}`

/** What's kept of what the person typed. */
let drafts: ReturnType<ReturnType<typeof createDevice>['reopen']>
let root: Root
let page: HTMLElement
let list: RoomExtension[]
/** Ids of those that are getting another version, which the server hasn't named yet. */
let replaced: string[]
/** What the server says of others. */
let theirs: Record<string, RoomExtension[]>
/** By message. */
let sources: Record<string, string>
let version: number
/** The conversation. */
let encrypted: boolean
let trustIssue: ExtensionCode['trustIssue']
/** What's otherwise about the code in one message. */
let over: Record<string, Partial<ExtensionCode>>
let trust: Identity['trust'] | null
const FOLLOWING = expect.objectContaining({signal: expect.any(AbortSignal)}) as object
let mayChange: boolean
let everyone: {isOn: boolean; mayDecide: boolean}
const setForEveryone = vi.fn(async (_: string, isOn: boolean) => { everyone = {...everyone, isOn} })
/** By person, for a new look. */
let trusts: Record<string, Identity['trust']>
/** Who may change what the conversation has. */
let who: RoomPerson[]
const put = vi.fn(async (_: string, {source}: {source: string}, id = 'new', _seen?: readonly RoomExtension[], _following?: Following): Promise<RoomExtension> => { // eslint-disable-line @typescript-eslint/no-unused-vars
  sources.$put = source
  const added = {id, eventId: '$put', addedBy: '@me:x'}
  list = [...list.filter(each => each.id !== id), added]
  return added
})
/** The person's own, as the account has them. Undefined until that's known. */
let account: undefined | null | OwnExtensionList
const listeners = new Set<() => void>()
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version, room: (id: string) => ({id, name: 'Lunch', encrypted}), get drafts() { return drafts },
  ownExtensions: {
    list: () => account, load: async () => { throw new Error('not there') }, isKept: async () => false, save: async () => {}, forget: async () => {},
    update: async (make: (now: OwnExtensionList | null) => OwnExtensionList | null) => { account = make(account ?? null) ?? account },
  }, rooms: () => [], identities: {of: () => trust && {trust, unconfirmed: []}, look: async (id: string) => ({trust: trusts[id] ?? 'none', unconfirmed: []})}, people: {inRoom: async () => who},
  roomExtensions: {
    list: () => list, replaced: () => replaced, current: async () => list, ask: async (roomId: string) => theirs[roomId] ?? list, mayChange: async () => mayChange, put, whoMayChange: async () => who, forEveryone: async () => everyone, setForEveryone,
    load: async (_: string, {eventId}: RoomExtension) => codeOf(eventId), look: async (_: string, {eventId}: RoomExtension) => codeOf(eventId),
  },
})
const codeOf = async (eventId: string): Promise<ExtensionCode> => ({source: sources[eventId], name: readClaims(sources[eventId]).name, hash: await hashOf(sources[eventId]), size: sources[eventId].length, writtenBy: 'Ann', writer: {id: '@ann:x', mine: false}, encrypted, addedBy: null, mayStillChange: true, trustIssue, version: eventId, isAsWritten: true, after: null, afterId: null, ...over[eventId]})
/** Code is hashed on another thread, which takes as long as the computer lets it. */
let hashing = 0
const settle = () => act(async () => {
  do await new Promise(resolve => setTimeout(resolve, 5))
  while (hashing > 0)
})
const roomHas = async (...next: RoomExtension[]) => {
  list = next
  version++
  await act(async () => listeners.forEach(listener => listener()))
  await settle()
}
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
const press = async (name: string) => {
  passTime(SECOND_TAP_MS)
  await act(async () => button(name)!.click())
  await settle()
}
let extensions: ReturnType<typeof createExtensions>

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  keepCodeHere()
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  hashing = 0
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...what) => {
    hashing++
    try { return await digest(...what) } finally { hashing-- }
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  stopClock()
  localStorage.clear()
  drafts = createDevice().reopen()
  version = 0
  encrypted = false
  trustIssue = null
  ;[over, trust, mayChange, who, trusts, theirs] = [{}, null, false, [], {}, {}]
  put.mockClear()
  setForEveryone.mockClear()
  everyone = {isOn: false, mayDecide: false}
  account = undefined
  ;[list, replaced] = [[one('b', '$1')], []]
  sources = {$1: code('Links'), $2: code('Links', 'evil()'), $3: code('Other')}
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => { throw new Error('” says achat \u202e') }})
  extensions.follow(ROOM, list) // as the room’s view does
  page = document.createElement('main')
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
  await settle()
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('goes on showing what the person was reading when a new version comes, and can’t turn on either unseen', async () => {
  await press('Show code')
  await roomHas(one('b', '$2'))
  expect(page.querySelector('pre')!.textContent).toBe(sources.$1)
  expect(page.textContent).toContain('The chat got another version while you were reading')
  expect(button('Turn on')).toBeUndefined()
  await press('Show the new one')
  await press('Show code')
  expect(page.querySelector('pre')!.textContent).toBe(sources.$2)
  expect(page.querySelector('.danger')!.textContent, 'the owner’s words (decision 18)').toContain('Only turn on code by someone you’d trust with all of your chats, and with your name.')
  await press('Turn on')
  expect(await extensions.approved(ROOM, one('b', '$2'))).toBe(sources.$2)
})

it('says while somebody reads on that they’re still using theirs, when that’s so, and not that it’s gone', async () => {
  const newer = () => page.querySelector('.newer p')!.textContent
  await roomHas(one('b', '$2'))
  expect(newer()).toBe('The chat got another version while you were reading. What you see is the one before.')
  works()
  await act(async () => root.render(null))
  await showPanel()
  await press('Turn on')
  await roomHas(one('b', '$3'))
  expect(newer()).toBe('The chat got another version while you were reading. What you see is the one before. You’re still using it.')
  expect(page.textContent, 'nothing of it has to end').not.toContain('can keep running')
  await press('Show the new one')
  await roomHas(one('b', '$1'))
  expect(newer()).toBe('The chat got another version while you were reading. What you see is the one before. You’re still using yours.')
  expect(page.textContent).not.toContain('can keep running')
  await act(async () => extensions.turnOff(ROOM, one('b', '$1')))
  await settle()
  expect(page.textContent, 'now it’s off').toContain('What it started, such as a timer, can keep running until you reopen achat.')
})

it('says that a yes counts only here while the device doesn’t follow the person’s list, and leads to it', async () => {
  await press('Turn on')
  expect(page.textContent).toContain('counts on all your devices')
  expect(page.textContent).not.toContain('only on this device')
  vi.spyOn(extensions.own, 'asking').mockReturnValue({id: 'elsewhere', revision: 1, items: []})
  await roomHas(...list) // draws it again
  expect(page.textContent).toContain('This is on only on this device for now,')
  expect(page.textContent).not.toContain('counts on all your devices')
  expect([...page.querySelectorAll('a')].find(({textContent}) => textContent === 'Review them')!.getAttribute('href')).toBe('#/screen/extensions')
  const isPutOff = vi.spyOn(extensions.own, 'isPutOff').mockReturnValue(true)
  await roomHas(...list)
  expect(page.textContent, 'they’ve said “Not on this device”').not.toContain('This is on only')
  isPutOff.mockReturnValue(false)
  await act(async () => root.render(null))
  await roomHas(one('b', '$2'))
  await act(async () => extensions.follow(ROOM, list))
  await showPanel()
  expect(page.textContent, 'theirs goes on').toContain('This is on only on this device for now,')
  await press('Keep mine')
  expect(page.textContent).toContain('This is on only on this device for now,')
  await press('Turn off')
  expect(page.textContent).not.toContain('This is on only')
})

it('says of what runs before the question is answered only what’s so', async () => {
  vi.spyOn(extensions.own, 'asking').mockReturnValue({id: 'elsewhere', revision: 1, items: []})
  const hasFollowed = vi.spyOn(extensions.own, 'hasFollowed').mockReturnValue(false)
  await goToOwn()
  expect(page.textContent).toContain('Each device asks this once.')
  expect(page.textContent).toContain('Until then it runs only what you’ve turned on here.')
  hasFollowed.mockReturnValue(true)
  await act(async () => root.render(null))
  await goToOwn()
  expect(page.textContent).toContain('so this device asks again.')
  expect(page.textContent).toContain('Until you decide, what’s on here stays on.')
  expect(page.textContent).not.toContain('it runs only')
})

it('puts another one below, whatever its id', async () => {
  await roomHas(one('a', '$3'), one('b', '$1'))
  expect([...page.querySelectorAll('h3')].map(({textContent}) => textContent)).toEqual(['“Links”', '“Other”'])
})

it('approves exactly what it shows, and says so when the server swaps it', async () => {
  await press('Turn on')
  sources.$1 = sources.$2
  expect(await extensions.approved(ROOM, one('b', '$1'))).toBe(code('Links'))
  await act(async () => root.render(null))
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
  await settle()
  await press('Show code')
  expect(page.querySelector('pre')!.textContent).toBe(code('Links'))
  expect(page.textContent).toContain('The server now gives other code for this')
  await press('Turn off')
  expect(page.querySelector('pre')!.textContent).toBe(sources.$2)
  expect(page.textContent).toContain('This isn’t what you turned on before')
})

it('keeps what an extension says apart from what achat says', async () => {
  await press('Turn on')
  expect(page.querySelector('[role=status]')!.textContent).toBe('On, but it didn’t start.')
  expect(page.querySelector('.claim')!.textContent).toContain('” says achat U+202E')
  await press('Turn off')
  expect(page.textContent).toContain('can keep running until you reopen achat')
})

const goToOwn = async () => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Own argument={null} /></AppProvider>))
  await settle()
  await unfold()
}
/** Everything behind the lines of those that they have. */
const unfold = async () => {
  passTime(SECOND_TAP_MS)
  for (const line of page.querySelectorAll<HTMLButtonElement>('.extension-line[aria-expanded=false]')) await act(async () => line.click())
  await settle()
}
it('makes one of a chat the person’s own, too, and runs it once there', async () => {
  await press('Turn on')
  await press('Use it everywhere')
  expect(location.hash).toContain('#/screen/extensions')
  await goToOwn()
  expect(page.textContent).toContain('Sent byAnn@ann:x')
  expect(page.textContent).toContain('isn’t encrypted, so its server could have changed the code')
  expect(page.textContent).toContain('So far, achat gave “Links” only this chat. Now it gets all your chats.')
  expect(page.textContent).not.toContain('You don’t have this yet')
  await press('Add')
  expect(extensions.own.list()).toMatchObject([{name: 'Links', rooms: null, from: {id: '@ann:x', isSure: false}}])
  expect([extensions.own.ofRooms.on().length, extensions.own.ofRooms.worksAs(ROOM, one('b', '$1'))]).toEqual([1, extensions.own.list()[0].id])
  await showPanel()
  expect(button('Use it everywhere')).toBeUndefined()
})

it('has a change suggested to one whether or not they may change it, with the code that’s shown', async () => {
  mayChange = false
  await press('Ask Claude to change it')
  expect(pointing.read()).toEqual({roomId: ROOM, id: 'b', name: 'Links', source: sources.$1})
  pointing.set('off')
})

it('goes by how the conversation was when its code came, not by what it is since', async () => {
  encrypted = true
  await roomHas(...list)
  await press('Use it everywhere')
  await goToOwn()
  expect(page.textContent).toContain('isn’t encrypted, so its server could have changed the code')
})

const field = () => page.querySelector('textarea')!
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text)
  field().dispatchEvent(new Event('input', {bubbles: true}))
})
/** As on a device where extensions start. */
const works = (does: Extension = ({newMessagesFacet: point}) => point.of({id: 'hears', hear: () => {}})) => {
  extensions.dispose()
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: does})})
  extensions.follow(ROOM, list)
  vi.spyOn(extensions.own.ofRooms, 'hasRunOther').mockReturnValue(false) // what the tests before ran is still in this page
}
const showPanel = async () => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
  await settle()
}

it('takes the place of what’s on there by then, also of another version, and of no other one', async () => {
  await roomHas(one('b', '$1'), one('c', '$3'))
  await act(async () => extensions.turnOn(ROOM, one('c', '$3'), sources.$3))
  await act(async () => extensions.turnOn(ROOM, one('b', '$1'), sources.$1))
  await press('Use it everywhere')
  await roomHas(one('b', '$2'), one('c', '$3'))
  await act(async () => extensions.turnOn(ROOM, one('b', '$2'), sources.$2))
  await goToOwn()
  expect(page.textContent).toContain('This updates yours, wherever you have it.')
  await press('Add')
  expect([extensions.state(ROOM, one('b', '$2')).kind, extensions.own.ofRooms.on().map(({id}) => id)]).toEqual(['off', ['c']])
  await showPanel()
  expect(page.textContent, 'and not that it’s in use').toContain('This is another version. The one you have: On, but it didn’t start.')
  expect(page.textContent).toContain('This updates yours, wherever you have it.')
  await press('Use this version')
  expect([extensions.own.ofRooms.on().length, await extensions.own.code(extensions.own.list()[0].hash)]).toEqual([2, sources.$2])
})

it('says that they have the version that a chat got, if it’s on as their own', async () => {
  await act(async () => extensions.own.put({name: 'Links', source: sources.$1, rooms: null}))
  await settle()
  expect([page.querySelector('[role=status]')!.textContent, button('Turn on') !== undefined]).toEqual(['You have this version.', true])
  expect(page.textContent).not.toContain('This updates yours')
  await roomHas(one('b', '$2'))
  await press('Show the new one')
  expect(page.textContent).toContain('This version is from someone else. Yours didn’t come from them, as far as achat knows.')
  await act(async () => extensions.own.put({name: 'Links', source: sources.$1, rooms: null, from: {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true}}, extensions.own.list()[0].id))
  await settle()
  expect(page.textContent).not.toContain('from someone else')
})

it('turns nothing off once there’s other code in its place', async () => {
  sources.$1 = code('Links', `\n${'links()\n'.repeat(20)}`)
  await showPanel()
  await act(async () => root.render(null))
  await showPanel()
  await press('Turn on')
  await press('Use it everywhere')
  await goToOwn()
  await press('Edit the code')
  await type(code('Weather', '\nforecast()'))
  await press('Next')
  expect(page.textContent).not.toContain('This updates yours')
  expect(page.querySelector('.to-read')!.textContent).not.toContain('Sent by')
  await press('Add')
  expect(extensions.own.ofRooms.on()).toHaveLength(1)
})

it('takes the warning about its message along', async () => {
  trustIssue = {text: 'Sent from a device its owner hasn’t verified', level: 'warning'}
  encrypted = true
  await act(async () => root.render(null))
  await showPanel()
  await press('Use it everywhere')
  await goToOwn()
  expect(page.textContent).toContain('Sent from a device its owner hasn’t verified. Someone else could have written this')
  expect(page.textContent).not.toContain('can’t tell who wrote this')
})

it('asks before it updates, and says why, once they have it outside the chat, too', async () => {
  works()
  encrypted = true
  vi.spyOn(extensions.own.ofRooms.taking, 'hasEnded').mockReturnValue(true)
  await act(async () => root.render(null))
  await showPanel()
  await press('Turn on')
  expect(button('Update without asking…')).toBeDefined()
  await act(async () => extensions.own.put({name: 'links', source: sources.$1, rooms: ['!else:x']}))
  await settle()
  const why = '“Links” asks you before it updates now, because you also have it outside “'
  expect([button('Update without asking…'), page.textContent!.includes(why)]).toEqual([undefined, true])
  await goToOwn()
  expect(page.textContent!.toLowerCase()).toContain(why.toLowerCase())
})

it('isn’t an update when one of a chat becomes their own for everywhere, also if they have that version in one more place', async () => {
  encrypted = true
  trust = 'verified'
  trusts['@ann:x'] = 'verified'
  await act(async () => root.render(null))
  await showPanel()
  await press('Turn on')
  await act(async () => extensions.own.put({name: 'Links', source: sources.$1, rooms: [ROOM], from: {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true}}, 'mine'))
  await settle()
  await press('Use it everywhere')
  await goToOwn()
  expect(page.textContent, 'which isn’t so').not.toContain('So far, achat gave')
  await press('Add')
  expect(extensions.own.list()).toMatchObject([{id: 'mine', rooms: null}])
})

it('says that it’s still on here after “Turn off” if they also have it as their own, and leads there', async () => {
  works()
  await showPanel()
  await press('Turn on')
  await act(async () => extensions.own.put({name: 'Links', source: sources.$1, rooms: null}, 'mine'))
  await settle()
  expect(page.textContent).not.toContain('It’s still on here')
  await press('Turn off')
  await vi.waitFor(() => expect(page.textContent).toContain('It’s still on here, because you have it in every chat.'))
  expect([...page.querySelectorAll('a')].find(({textContent}) => textContent === 'Your extensions')!.getAttribute('href')).toContain('#/screen/extensions')
  await act(async () => extensions.own.setRooms('mine', [ROOM]))
  expect(page.textContent).toContain('It’s still on here, because you have it as your own.')
  await act(async () => extensions.own.stop([extensions.own.keyOf('mine')]))
  expect(page.textContent).not.toContain('It’s still on here')
})

it('warns and compares also if the one they have is from another chat', async () => {
  const elsewhere = one('z', '$z')
  ;[sources.$z, theirs['!else:x']] = [code('Links', '\none()\ntwo()\nthree()'), [elsewhere]]
  sources.$1 = code('Links', '\none()\ntwo()\nthree()\nevil()')
  await act(async () => extensions.turnOn('!else:x', elsewhere, sources.$z, {from: {id: '@bob:x', name: 'Bob', isChanged: false, isSure: true}}))
  await act(async () => root.render(null))
  await showPanel()
  await settle()
  expect(page.textContent).toContain('This version is from someone else. Yours is from Bob @bob:x')
  expect([...page.querySelectorAll('ins')].map(({textContent}) => textContent!.replace('Added: ', ''))).toEqual(['evil()'])
})

it('says before it’s sent that the chat has another one with the name that a new version has', async () => {
  mayChange = true
  await roomHas(one('b', '$1'), one('c', '$3'))
  const update = async (name: string) => {
    await press('Edit the code')
    await type(code(name, 'better()'))
    await press('Next')
    await settle()
    const says = page.textContent!.includes(`This chat has another one called “${name}”. If you go on, it has two with that name.`)
    await press('Back')
    await press('Cancel')
    return says
  }
  expect([await update('OTHER'), await update('Links')]).toEqual([true, false])
})

it('says so if the chat has one twice, and whose each is', async () => {
  over.$2 = {writtenBy: 'Me', writer: {id: '@me:x', mine: true}}
  await roomHas(one('b', '$1'), one('c', '$2'), one('d', '$3'))
  expect(page.textContent).toContain('This chat has “Links” twice, shared by Ann and by you.')
  await roomHas(one('b', '$1'), one('d', '$3'))
  expect(page.textContent).not.toContain('twice')
  await roomHas(one('b', '$1'), one('c', '$2'))
  expect(page.textContent).toContain('twice')
  await roomHas(one('b', '$1'))
  expect(page.textContent, 'with nothing left to ask about').not.toContain('twice')
})

it('makes what somebody adds in a chat a new version of the one with its name, and asks which one if there are two', async () => {
  const add = async () => {
    await press('Add an extension')
    await press('Paste code or choose a file')
    await type(code('LINKS', 'better()'))
    await press('Next')
    await settle()
  }
  mayChange = true
  await roomHas(...list)
  await add()
  expect(page.textContent).toContain('This replaces the version that’s there, shared by Ann.')
  await press('Share')
  expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, {name: 'LINKS', source: code('LINKS', 'better()')}, 'b', expect.anything(), expect.anything())
  sources.$1 = code('Links')
  await roomHas(one('b', '$1'), one('c', '$2'))
  await add()
  expect(page.textContent).toContain('This chat has “LINKS” twice. Which one should this replace?')
  expect(button('Share')!.disabled).toBe(true)
})

it('offers that only for exactly what the conversation has', async () => {
  await press('Turn on')
  expect(button('Use it everywhere')).toBeDefined()
  await roomHas(one('b', '$2'))
  expect(button('Use it everywhere')).toBeUndefined()
  await roomHas(one('b', '$1'))
  sources.$1 = sources.$2
  await act(async () => root.render(null))
  await showPanel()
  expect(page.textContent).toContain('The server now gives other code for this')
  expect(button('Use it everywhere')).toBeUndefined()
})

// A button that moves between a finger's touch and its lift gets no tap.
const happen = (type: string) => act(async () => void window.dispatchEvent(new Event(type)))
const showOwn = async () => {
  await extensions.own.put({name: 'Links', source: sources.$1, rooms: null})
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Own argument={null} /></AppProvider>))
  await settle()
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

it('takes no room for what mostly is over a moment later', async () => {
  await showOwn()
  expect(page.querySelector('.untold')).toBeNull()
})

it('says after a while that other devices don’t know, and lets nothing move during a tap once they do', async () => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  try {
    await act(async () => root.render(null))
    void extensions.own.put({name: 'Links', source: sources.$1, rooms: null})
    await vi.waitFor(() => expect(extensions.own.isUntold()).toBe(true), {interval: 0})
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Own argument={null} /></AppProvider>))
    await wait(2800)
    await happen('pointerdown')
    await wait(400)
    expect(page.querySelector('.untold'), 'nor may it come during one').toBeNull()
    await happen('click')
    await wait(0)
    expect(page.querySelector('.untold')?.textContent).toContain('stays on this device')
    expect(page.querySelector('.untold')!.matches(':last-child'), 'nothing to tap stands below it').toBe(true)
    await happen('pointerdown')
    vi.spyOn(extensions.own, 'isUntold').mockReturnValue(false)
    version++
    await act(async () => listeners.forEach(listener => listener()))
    expect(page.querySelector('.untold')).not.toBeNull()
    await happen('pointerup')
    await happen('click')
    await wait(0)
    expect(page.querySelector('.untold')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('turns on nothing that came under the finger, which still sees the old code', async () => {
  await showOwn()
  await unfold()
  await press('Turn off')
  await press('Show code')
  const {id} = extensions.own.list()[0]
  await happen('pointerdown')
  await extensions.own.put({name: 'Links', source: sources.$2, rooms: null}, id)
  extensions.own.turnOff(id)
  await act(async () => {})
  expect(page.querySelector('pre')!.textContent).toBe(sources.$1)
  await press('Turn on')
  expect(extensions.own.state(id).kind).toBe('off')
  expect(page.querySelector('[role=alert]')!.textContent).toContain('changed while you were looking')
  await happen('click')
  await settle()
})

it('leaves each extension in its place, whichever is changed', async () => {
  await showOwn()
  await act(async () => extensions.own.put({name: 'Other', source: sources.$3, rooms: null}))
  await settle()
  const names = () => [...page.querySelectorAll('.extension-line span')].map(({textContent}) => textContent)
  expect(names()).toEqual(['“Links”', '“Other”'])
  await unfold()
  await press('Turn off')
  expect(names()).toEqual(['“Links”', '“Other”'])
})

it('stays as it is during a tap, also when one starts to run', async () => {
  await showOwn()
  await unfold()
  await press('Turn off')
  const hasRun = vi.spyOn(extensions.own, 'hasRunOther').mockReturnValue(false)
  await roomHas(...list) // draws it again
  const before = page.textContent
  expect(before).not.toContain('can keep running until you reopen achat')
  await happen('pointerdown')
  hasRun.mockReturnValue(true)
  await roomHas(...list)
  expect(page.textContent).toBe(before)
  await happen('click')
  await settle()
  expect(page.textContent).toContain('can keep running until you reopen achat')
})

it('changes nothing in a conversation’s list during a tap', async () => {
  await happen('pointerdown')
  await roomHas(one('b', '$1'), one('a', '$3'))
  expect(page.querySelectorAll('h3')).toHaveLength(1)
  await happen('click')
  await settle()
  expect(page.querySelectorAll('h3')).toHaveLength(2)
})

it('gets large code only once somebody wants it, and says how much it is, also if it has become more meanwhile', async () => {
  let size = 48_000_000
  const load = vi.spyOn(chat.roomExtensions, 'load').mockImplementation(async (_, {eventId}, {most} = {}) => {
    if (most! < size) throw new Larger(size)
    return codeOf(eventId)
  })
  await act(async () => root.render(null))
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
  await settle()
  expect([page.textContent!.includes('Its code is 48 MB.'), page.textContent!.includes('Code, '), button('Turn on')]).toEqual([true, false, undefined])
  expect(load.mock.lastCall![2]!.most).toBe(5_000_000)
  size = 49_000_000
  await press('Download')
  expect([page.textContent!.includes('Its code is 49 MB.'), page.textContent!.includes('Code, ')]).toEqual([true, false])
  await press('Download')
  await press('Show code')
  expect([page.querySelector('pre')!.textContent, button('Turn on') !== undefined]).toEqual([sources.$1, true])
})

describe('one whose file the server has lost', () => {
  const reopen = async () => {
    await act(async () => root.render(null))
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
    await settle()
  }
  const lose = (why: Error = new Gone()) => vi.spyOn(chat.roomExtensions, 'load').mockRejectedValue(why)

  it('says so, and who could offer it again, to somebody who doesn’t have it', async () => {
    lose()
    await reopen()
    expect(page.querySelector('[role="alert"]')!.textContent).toContain('The server lost this code. Someone who has it on and may change extensions here can share it again')
    expect(button('Turn on')).toBeUndefined()
  })

  it('stays on for whoever has it, and they can offer it again with a tap', async () => {
    mayChange = true
    await press('Turn on')
    lose()
    await reopen()
    await press('Show code')
    expect(page.querySelector('pre')!.textContent).toBe(sources.$1)
    await press('Share it again')
    await press('Next')
    await press('Update')
    expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, {name: 'Links', source: sources.$1}, 'b', [one('b', '$1')], FOLLOWING)
  })

  it('isn’t called lost when the server only doesn’t answer', async () => {
    await press('Turn on')
    lose(new Error('Try again in a moment.'))
    await reopen()
    await press('Show code')
    expect(page.querySelector('pre')!.textContent).toBe(sources.$1)
    expect(page.textContent).not.toContain('The server lost')
  })

  it('isn’t shown with the code that somebody has if its message names other code by now', async () => {
    await press('Turn on')
    lose()
    over.$1 = {hash: await hashOf(sources.$2), version: 'other', writtenBy: 'Eve'}
    await reopen()
    expect([page.textContent!.includes('Code, '), page.textContent!.includes('Eve')]).toEqual([false, false])
  })
})

describe('a new version in a conversation', () => {
  const lines = (last: string) => code('Links', `\nexport default () => [\n  'one',\n  'two',\n  '${last}',\n]`)
  /** On in a version by Ann, whom the person has verified, in an encrypted conversation, which then gets the next one. */
  const changed = async (given: () => void = () => {}) => {
    ;[encrypted, trust, sources.$1, sources.$2, over.$2] = [true, 'verified', lines('old'), lines('new'), {after: '$1'}]
    await act(async () => root.render(null))
    await showPanel()
    await press('Turn on')
    given()
    await act(async () => root.render(null))
    await roomHas(one('b', '$2'))
    await act(async () => extensions.follow(ROOM, list))
    await showPanel()
  }
  const isBrief = () => page.querySelector('.danger') === null
  const status = () => page.querySelector('[role=status]')!.textContent
  const answers = () => [...page.querySelectorAll('.answers button')].map(({textContent}) => textContent)

  it('leaves them the one that they have: they can keep it, turn it off, or take the new one', async () => {
    works()
    await changed()
    expect(page.textContent, 'it still runs').not.toContain('can keep running')
    expect([status(), answers(), !!button('Turn off')]).toEqual(['New version. You’re still using the one before.', ['Keep mine', 'Update'], true])
    await press('Keep mine')
    expect([status(), answers(), extensions.state(ROOM, one('b', '$2')).kind]).toEqual(['The chat has another version. You’re still using yours.', ['Turn off', 'Update'], 'kept'])
    expect([page.querySelector('ins')!.textContent, isBrief()], 'still shows what changed').toEqual(['Added:   \'new\',', true])
    await press('Update')
    expect([status(), answers()]).toEqual(['On.', ['Turn off']])
  })

  it('doesn’t turn theirs off with the second half of a double tap on “Keep mine”, nor with a held key', async () => {
    works()
    await changed()
    const keep = button('Keep mine')!
    passTime(SECOND_TAP_MS)
    await act(async () => keep.click())
    await settle()
    expect(keep.isConnected, 'so it loses the focus').toBe(false)
    await act(async () => button('Turn off')!.click())
    await settle()
    expect(extensions.state(ROOM, one('b', '$2')).kind).toBe('kept')
    await press('Turn off')
    expect([status(), extensions.own.ofRooms.on()]).toEqual(['Off.', []])
  })

  it.each([['at once', false], ['after “Keep mine”', true]])('turns theirs off %s, and says what there is to say to one that’s off', async (_, isKept) => {
    works()
    await changed()
    if (isKept) await press('Keep mine')
    const before = location.hash
    document.body.append(page)
    passTime(SECOND_TAP_MS)
    await act(async () => button('Turn off')!.click())
    passTime(1)
    await act(async () => button('Use it everywhere')!.click())
    await settle()
    expect(location.hash, 'what came up under the finger').toBe(before)
    page.remove()
    expect([status(), answers()]).toEqual(['Off.', ['Turn on']])
    await roomHas(one('b', '$3'))
    await press('Show the new one')
    expect([status(), answers(), page.querySelector('ins')]).toEqual(['This is another version. It’s off for you.', ['No, thanks', 'Turn on'], null])
    await press('No, thanks')
    expect(answers()).toEqual(['Turn on'])
  })

  it('says what’s wrong with theirs, and that it’s off everywhere with an off if achat got stuck in it', async () => {
    await changed()
    expect(status()).toBe('New version. The one you have: On, but it didn’t start.')
    expect(page.textContent).toContain('What went wrongError: ” says achat')
    await act(async () => extensions.own.stop([extensions.own.keyOf(`${ROOM} b`)]))
    await roomHas(...list)
    expect([status(), answers()]).toEqual(['This is another version. The one you have: Off, because achat froze while it was running.', ['Turn off on all my devices', 'Turn on']])
    await goToOwn()
    expect(status()).toBe('The chat has another version. The one you have: Off, because achat froze while it was running.')
    const off = button('Turn off on all my devices')!
    expect(off.getAttribute('aria-label')).toContain('Turn off on all my devices: the extension from ')
    await press('Turn off on all my devices')
    expect(extensions.own.ofRooms.on()).toEqual([])
  })

  it('compares as soon as the code of theirs has come, also once the page is open', async () => {
    const [agreed, hash] = [vi.fn(async () => null), vi.fn(() => null)]
    await changed(() => {
      vi.spyOn(extensions.own.ofRooms, 'agreedBefore').mockImplementation(agreed)
      vi.spyOn(extensions.own, 'agreedHash').mockImplementation(hash)
    })
    expect([page.querySelector('ins'), answers()], 'nothing says that it’s newer').toEqual([null, ['Keep mine', 'Use this version']])
    expect(page.textContent).toContain('achat can’t tell whether this is newer than yours.')
    vi.mocked(extensions.own.ofRooms.agreedBefore).mockRestore()
    vi.mocked(extensions.own.agreedHash).mockRestore()
    await roomHas(...list) // draws it again
    expect([page.querySelector('ins')!.textContent, answers()]).toEqual(['Added:   \'new\',', ['Keep mine', 'Update']])
  })

  it('says nothing of parts of theirs that have no effect, which could pass for the new one’s', async () => {
    works(({newMessagesFacet: point, change, actionsFacet: actions}) => [point.of({id: 'hears', hear: () => {}}), change(actions, 'no such one', was => was)])
    await changed()
    await act(async () => void extensions.layers.read(actionsFacet, ROOM)) // it's found out once somebody wants them
    expect([extensions.state(ROOM, one('b', '$1')), page.textContent!.includes('What doesn’t work')]).toEqual([{kind: 'on', problems: [expect.any(String)]}, false])
  })

  it('says that theirs answers by itself, and lets them stop that', async () => {
    works()
    await changed(() => extensions.own.answers.allow(`${ROOM} b`, ROOM, {hash: extensions.own.whole()[0].hash, name: 'Links', isOpen: true}))
    expect(page.textContent).toContain('Replies by itself in ')
    await act(async () => extensions.own.put({name: 'Links', source: sources.$1, rooms: null}, 'mine'))
    await settle()
    expect([status(), page.textContent!.includes('Replies by itself in ')], 'their own runs there, which may not').toEqual(['New version. You’re still using the one before.', false])
    await act(async () => extensions.own.turnOff('mine'))
    await settle()
    await press('Stop')
    expect([extensions.own.answers.rooms(`${ROOM} b`), button('Let it reply by itself…')], 'for the one on the page they’d have to read it first').toEqual([[], undefined])
  })

  it('is one step for those who have it on: what changed, and a button', async () => {
    await changed()
    expect([page.querySelector('ins')!.textContent, page.querySelector('del')!.textContent]).toEqual(['Added:   \'new\',', 'Removed:   \'old\','])
    expect([isBrief(), page.textContent!.includes('Code, ')]).toEqual([true, false])
    expect(page.textContent).toContain('Like the version you have, it can do anything you can do in achat.')
    await press('Update')
    expect(await extensions.approved(ROOM, one('b', '$2'))).toBe(sources.$2)
    expect(page.querySelector('ins')).toBeNull()
  })

  it.each<[string, () => void]>([
    ['by somebody else', () => { over.$2 = {after: '$1', writtenBy: 'Bob', writer: {id: '@bob:x', mine: false}} }],
    ['after one that wasn’t surely theirs', () => { over.$1 = {trustIssue: {text: 'Not sure', level: 'warning'}} }],
    ['that isn’t surely theirs', () => { over.$2 = {after: '$1', trustIssue: {text: 'Not sure', level: 'warning'}} }],
    ['that somebody else put there', () => { over.$2 = {after: '$1', addedBy: 'Bob'} }],
    ['by somebody who may not do that any more', () => { over.$2 = {after: '$1', mayStillChange: false} }],
    ['by somebody who isn’t verified', () => { trust = 'unverified' }],
    ['when the conversation isn’t encrypted', () => { encrypted = false }],
    ['that the server may have brought back, because it doesn’t say that it comes after that one', () => { over.$2 = {} }],
    ['that has others in between', () => { over.$2 = {after: '$3'} }],
    ['when the server has other code for the one before', () => { sources.$1 = sources.$3 }],
  ])('has all of the code and every warning if it’s one %s', async (_, given) => {
    await changed(given)
    expect([isBrief(), page.textContent!.includes('Code, '), page.querySelector('ins') !== null]).toEqual([false, true, true])
    expect(button('Update') ?? button('Use this version')).toBeDefined()
  })

  it('says that it can be an older one if nothing shows that it comes next', async () => {
    await changed(() => { over.$2 = {} })
    expect(page.textContent).toContain('achat can’t tell whether this is newer than yours.')
    expect(page.querySelector('[role=status]')!.textContent).toContain('This is another version.')
    expect(button('Update')).toBeUndefined()
    await press('Use this version')
    expect(await extensions.approved(ROOM, one('b', '$2'))).toBe(sources.$2)
  })

  it('waits until it’s known whether the writer is verified, rather than change how much there is to read', async () => {
    let known = () => {}
    await changed(() => {
      trust = null
      vi.spyOn(chat.identities, 'look').mockReturnValue(new Promise(resolve => { known = () => resolve({} as never) }))
    })
    expect([page.textContent!.includes('Loading…'), page.textContent!.includes('Code, ')]).toEqual([true, false])
    trust = 'verified'
    version++
    await act(async () => listeners.forEach(listener => listener()))
    await act(async () => known())
    await settle()
    expect(isBrief()).toBe(true)
  })

  it('compares with nothing for those who had it off', async () => {
    await changed(() => extensions.turnOff(ROOM, one('b', '$1')))
    expect([isBrief(), page.querySelector('ins'), button('Update')]).toEqual([false, null, undefined])
  })

  const write = async (source: string) => {
    await press('Edit the code')
    expect([page.querySelector('textarea')!.value, button('Next')!.disabled], 'it begins with what’s there, and sends nothing that the chat has').toEqual([expect.stringContaining('@name Links'), true])
    await act(async () => {
      const field = page.querySelector('textarea')!
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, source)
      field.dispatchEvent(new Event('input', {bubbles: true}))
    })
    await press('Next')
  }

  describe('while an extension is on its way to the conversation', () => {
    const again = async () => {
      await act(async () => root.render(null))
      await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
      await settle()
    }
    const adding = async () => {
      mayChange = true
      await again()
      await write(lines('mine'))
      const {promise, resolve} = Promise.withResolvers<void>()
      let following!: Following
      const usual = put.getMockImplementation()!
      put.mockImplementationOnce(async (roomId, code, id, _seen, given) => {
        following = given!
        await promise
        return usual(roomId, code, id)
      })
      await press('Update')
      await act(async () => following.onProgress!(1_000_000, 48_000_000))
      expect(button('Cancel')).toBeDefined()
      return {following, resolve}
    }

    it('leaving the page takes nothing back once others can see it: it’s on, and nothing is left to add', async () => {
      const {following, resolve} = await adding()
      await act(async () => following.onOut!())
      await act(async () => root.render(null))
      expect(following.signal!.aborted).toBe(false)
      await act(async () => resolve())
      await settle()
      await again()
      expect([page.querySelector('textarea'), extensions.own.ofRooms.on().length]).toEqual([null, 1])
    })

    it('leaving it before that calls it off, and keeps what was written', async () => {
      const {following} = await adding()
      await act(async () => root.render(null))
      expect(following.signal!.aborted).toBe(true)
      await again()
      expect(page.querySelector('textarea')!.value).toBe(lines('mine'))
    })
  })

  it('doesn’t take another version for seen if somebody stops getting it, and says how large one is that it hasn’t fetched', async () => {
    mayChange = true
    await changed()
    await press('Update')
    await write(lines('mine'))
    list = [one('b', '$3')]
    const load = vi.spyOn(chat.roomExtensions, 'load').mockRejectedValueOnce(new CalledOff())
    await press('Update')
    expect(page.textContent).toContain('Cancelled.')
    load.mockRejectedValueOnce(new Larger(48_000_000))
    await press('Update')
    expect(page.textContent).toContain('shared another version here since you started, which is 48 MB, so achat hasn’t downloaded it.')
    expect(put).not.toHaveBeenCalled()
  })
  it('is on at once for whoever made it, who has read it before', async () => {
    mayChange = true
    await changed()
    await press('Update')
    await write(lines('mine'))
    expect(put).not.toHaveBeenCalled()
    expect(page.textContent).toContain('For you it’s on right away. Everyone in this chat can see that you have it on, and which version.')
    expect(page.querySelector('ins')!.textContent).toContain('mine')
    expect(page.querySelector('.danger')).not.toBeNull()
    await press('Update')
    expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, {name: 'Links', source: lines('mine')}, 'b', [one('b', '$2')], FOLLOWING)
    expect(await extensions.approved(ROOM, list[0])).toBe(lines('mine'))
  })
  it('stays off for whoever made it, if it was', async () => {
    mayChange = true
    await changed()
    await press('Turn off')
    await write(lines('mine'))
    expect(page.textContent).toContain('For you it stays off.')
    await press('Update')
    expect(extensions.state(ROOM, list[0]).kind).toBe('off')
  })

  it('shows one that came from somebody else while it was written, before it takes the place of that', async () => {
    mayChange = true
    await changed()
    await press('Update')
    await write(lines('mine'))
    sources.$3 = lines('theirs')
    list = [one('b', '$3')]
    await press('Update')
    expect(put).not.toHaveBeenCalled()
    expect(page.textContent).toContain('Since you started, this chat got another version, shared by Ann.')
    expect([page.querySelector('del')!.textContent, page.querySelector('ins')!.textContent]).toEqual(['Removed:   \'theirs\',', 'Added:   \'mine\','])
    await press('Update')
    expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, {name: 'Links', source: lines('mine')}, 'b', [one('b', '$3')], FOLLOWING)
  })

  it('shows all of theirs if a comparison can’t, and takes the second half of a double tap for nothing', async () => {
    mayChange = true
    await changed()
    await press('Update')
    await write(lines('mine'))
    sources.$3 = `/** @name Links */ ${'x'.repeat(500)}`
    list = [one('b', '$3')]
    await press('Update')
    await act(async () => button('Update')!.click())
    await settle()
    expect(put).not.toHaveBeenCalled()
    await press('Show code')
    expect([...page.querySelectorAll('pre')].map(({textContent}) => textContent)).toEqual([sources.$3, lines('mine')])
    await press('Update')
    expect(put).toHaveBeenCalledOnce()
  })

  it('says so if theirs can’t be read, and doesn’t hold up what was written', async () => {
    mayChange = true
    await changed()
    await press('Update')
    await write(lines('mine'))
    list = [one('b', '$3')]
    vi.spyOn(chat.roomExtensions, 'load').mockRejectedValueOnce(new Error('achat can’t read its code.'))
    await press('Update')
    expect(put).not.toHaveBeenCalled()
    expect(page.textContent).toContain('shared another version here since you started, and achat couldn’t read it.')
    await press('Update')
    expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, {name: 'Links', source: lines('mine')}, 'b', [one('b', '$3')], FOLLOWING)
  })

  it('says so if it was removed while the next one was written, and keeps what was written', async () => {
    mayChange = true
    await changed()
    await press('Update')
    await write(lines('mine'))
    list = []
    await press('Update')
    expect(page.textContent).toContain('Someone removed this extension from the chat since you started.')
    expect(put).not.toHaveBeenCalled()
    await press('Share')
    expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, {name: 'Links', source: lines('mine')}, undefined, [], FOLLOWING)
  })

  it('says that what the version before started can go on, as with one’s own', async () => {
    await changed()
    await press('Update')
    vi.spyOn(extensions.own.ofRooms, 'state').mockReturnValue({kind: 'on', problems: []})
    await act(async () => root.render(null))
    await showPanel()
    expect(page.textContent).toContain('What the version before started, such as a timer, can keep running until you reopen achat.')
  })
})

describe('new versions that needn’t ask', () => {
  const person = (id: string, name: string, me = false): RoomPerson => ({id, name, me, picture: null, role: null, level: 50, invited: false, banned: false})
  const banner = () => runtime.read(roomBannersFacet).find(({id}) => id === 'undecided-extension')!.Component
  const showBanner = async () => {
    const Banner = banner()
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Banner roomId={ROOM} /></AppProvider>))
    await settle()
  }
  /** On, in an encrypted conversation that Ann, Bob and this person may change. */
  const on = async () => {
    ;[encrypted, trust, trusts] = [true, 'verified', {'@ann:x': 'verified'}]
    who = [person('@me:x', 'Me', true), person('@ann:x', 'Ann'), person('@bob:x', 'Ann (@ann:x)')]
    over.$2 = {after: '$1', afterId: '$1'}
    ;[sources.$1, sources.$2] = ['old', 'new'].map(last => code('Links', `\nexport default () => [\n  'one',\n  'two',\n  '${last}',\n]`))
    account = null
    extensions.connect(chat)
    await act(async () => root.render(null))
    await showPanel()
    await press('Turn on')
    await act(() => extensions.own.settled())
  }
  const take = async () => {
    await press('Update without asking…')
    await press('Allow')
  }
  const comes = async () => {
    await act(async () => root.render(null))
    await roomHas(one('b', '$2'))
    await act(async () => {
      extensions.follow(ROOM, list)
      await extensions.own.settled()
    })
  }

  it('says whose they are and what they can do, and takes nobody whom the person hasn’t verified', async () => {
    await on()
    await press('Update without asking…')
    const [taken, asking] = [...page.querySelectorAll('.people-told')].map(({textContent}) => textContent)
    expect([taken, asking]).toEqual(['Ann @ann:x', 'Ann (@ann:x) @bob:x'])
    for (const words of ['New code will run before you’ve seen it,', 'read all your chats', 'write as you', 'on all your devices', 'so can any extension that one of them runs']) expect(page.textContent).toContain(words)
    await press('Always ask me')
    expect(extensions.own.ofRooms.taking.people(ROOM, list[0])).toBeNull()
    await take()
    expect(extensions.own.ofRooms.taking.people(ROOM, list[0])).toEqual(['@ann:x'])
    expect(page.textContent).toContain('Updates without asking, if the new version is by:Always ask me firstAnn @ann:x')
    await press('Always ask me first')
    expect(extensions.own.ofRooms.taking.people(ROOM, list[0])).toBeNull()
  })

  it.each<[string, () => void, string]>([
    ['nobody is verified', () => { trusts = {} }, 'This works only with people you’ve verified.'],
    ['nobody else may change it', () => { who = [person('@me:x', 'Me', true)] }, 'Only you can change extensions in this chat.'],
    ['not even they may change it', () => { who = [] }, 'Nobody can change extensions in this chat at the moment.'],
  ])('can’t be chosen if %s', async (_, given, words) => {
    await on()
    given()
    await press('Update without asking…')
    expect([page.textContent!.includes(words), button('Allow')]).toEqual([true, undefined])
  })

  it('aren’t offered on a device that doesn’t follow the account’s list yet, where nothing would come', async () => {
    await on()
    expect(button('Update without asking…')).toBeDefined()
    vi.spyOn(extensions.own, 'asking').mockReturnValue({id: 'l', revision: 1, items: []})
    await act(async () => root.render(null))
    await showPanel()
    expect(button('Update without asking…')).toBeUndefined()
  })

  it('aren’t offered in a conversation that isn’t encrypted', async () => {
    await on()
    encrypted = false
    await act(async () => root.render(null))
    await showPanel()
    expect(button('Update without asking…')).toBeUndefined()
  })

  it('can be made to ask again also where it can’t be chosen, such as once the server has other code', async () => {
    await on()
    await take()
    ;[encrypted, sources.$1] = [false, 'something else']
    await act(async () => root.render(null))
    await showPanel()
    expect(button('Update without asking…')).toBeUndefined()
    await press('Always ask me first')
    expect(extensions.own.ofRooms.taking.people(ROOM, list[0])).toBeNull()
  })

  it('say that they came, and what changed, until the person has seen it', async () => {
    await on()
    await take()
    await comes()
    expect(extensions.state(ROOM, list[0]).kind).not.toBe('changed')
    await showBanner()
    expect(page.textContent).toBe('An extension in this chat updated without asking, as you allowedSee what changed')
    await act(async () => root.render(null))
    await showPanel()
    expect(page.textContent).toContain('“Links” got a new version without asking you, as you chose.By Ann @ann:x')
    expect(page.querySelector('ins')).not.toBeNull()
    expect(page.textContent).toContain('Code, ')
    await press('OK')
    expect(page.textContent).not.toContain('without asking you, as you chose')
    await act(async () => root.render(null))
    await showBanner()
    expect(page.textContent).toBe('')
  })

  it('say that answering by itself has to be allowed again, if it could answer', async () => {
    await on()
    await take()
    await comes()
    await showPanel()
    expect(page.textContent).not.toContain('It can’t reply by itself')
    vi.spyOn(extensions.own.answers, 'isPossible').mockReturnValue(true)
    await act(async () => root.render(null))
    await showPanel()
    expect(page.textContent).toContain('It can’t reply by itself until you allow that for this version.')
  })

  it('lead back to the one before', async () => {
    await on()
    await take()
    await comes()
    await showPanel()
    await press('Go back to the version before')
    await settle()
    expect(extensions.own.list()).toMatchObject([{name: 'Links', rooms: [ROOM]}])
    expect(await extensions.own.code(extensions.own.list()[0].hash)).toBe(sources.$1)
    expect(extensions.state(ROOM, list[0]).kind).toBe('off')
  })

  it.each([false, true])('say that the one before was off, unless they have that as their own, which goes on: %s', async isOwn => {
    await on()
    await take()
    await comes()
    const [news] = extensions.own.ofRooms.taking.news()
    vi.spyOn(extensions.own.ofRooms.taking, 'news').mockReturnValue([{...news, wasOff: true, isOwn}])
    await showPanel()
    const says = ['and it’s off. The chat’s next versions ask you first.', 'you’ll use the version before in this chat, just for yourself.'].map(words => page.textContent!.includes(words))
    expect([...says, button('Go back to the version before (off)') !== undefined]).toEqual([!isOwn, isOwn, !isOwn])
  })

  it('are told also while the page is open, once the conversation has none any more, and after “Always ask me first”', async () => {
    await on()
    await take()
    await roomHas(one('b', '$2'))
    await act(async () => {
      extensions.follow(ROOM, list)
      await extensions.own.settled()
    })
    await settle()
    if (button('Show the new one')) await press('Show the new one')
    expect(page.textContent).toContain('without asking you, as you chose')
    await press('Always ask me first')
    expect(page.textContent).toContain('without asking you, as you chose')
    expect(button('Go back to the version before')).toBeDefined()
    await roomHas()
    expect(page.textContent).toContain('without asking you, as you chose')
    await act(async () => root.render(null))
    await showBanner()
    expect(page.textContent).toContain('See what changed')
  })

  it('name each that came, with the code of those in between, and that an unsure one ends the choice', async () => {
    await on()
    await take()
    await comes()
    ;[sources.$3, over.$3] = [sources.$1, {after: '$2', afterId: '$2'}]
    await roomHas(one('b', '$3'))
    await act(async () => {
      extensions.follow(ROOM, list)
      await extensions.own.settled()
    })
    await showPanel()
    expect(page.textContent).toContain('“Links” got 2 new versions without asking you')
    expect(page.textContent).toContain('The code is the same again as in the version you last looked at.')
    expect(button('Go back to the version before')).toBeUndefined()
    await press('Show code')
    expect([...page.querySelectorAll('pre')].map(({textContent}) => textContent)).toContain(sources.$2)
    ;[sources.$4, over.$4] = ['/** @name Links */ more()', {after: '$3', afterId: '$3', trustIssue: {text: 'Not sure', level: 'warning'}}]
    await act(async () => root.render(null))
    await roomHas(one('b', '$4'))
    await act(async () => {
      extensions.follow(ROOM, list)
      await extensions.own.settled()
    })
    await showPanel()
    expect(page.textContent).toContain('You chose to update without asking, but achat couldn’t confirm this version. So it asks.')
    expect(page.textContent, 'taking it by hand ends the choice').toContain('A new version asks you first.')
  })

  it('say beside “Keep mine” that theirs came like that, until they’ve looked at it', async () => {
    await on()
    await take()
    await comes()
    ;[sources.$3, over.$3] = ['/** @name Links */ more()', {after: '$2', afterId: '$2', trustIssue: {text: 'Not sure', level: 'warning'}}]
    await roomHas(one('b', '$3'))
    await act(async () => {
      extensions.follow(ROOM, list)
      await extensions.own.settled()
    })
    await showPanel()
    expect(button('Keep mine')).toBeDefined()
    expect(page.textContent).toContain('Yours came without asking, and you haven’t looked at it yet.')
    const news = extensions.own.ofRooms.taking.news().map(each => ({...each, isUntold: false}))
    const another = vi.spyOn(extensions.own.ofRooms.taking, 'news').mockReturnValue(news)
    await roomHas(...list)
    expect(page.textContent, 'they have another one than what came').not.toContain('Yours came without asking')
    another.mockRestore()
    await roomHas(...list)
    await press('OK')
    expect(button('Keep mine')).toBeDefined()
    expect(page.textContent).not.toContain('Yours came without asking')
  })

  it('say beside one only that theirs came like that, and not beside another', async () => {
    await on()
    await take()
    await comes()
    ;[sources.$3, sources.$4] = [code('Other'), code('Other', 'more()')]
    const other = one('c', '$3')
    await roomHas(one('b', '$2'), other)
    await act(async () => extensions.turnOn(ROOM, other, sources.$3))
    await roomHas(one('b', '$2'), one('c', '$4'))
    await act(async () => extensions.follow(ROOM, list))
    await showPanel()
    expect(button('Keep mine'), 'of the other one').toBeDefined()
    expect(page.textContent).not.toContain('Yours came without asking')
  })

  it.each([
    ['came without asking', true, 'You’re using the new one. It came without asking.'], ['was turned on on another device', false, 'You’re using the new one.'],
  ])('say so while somebody reads the one before, if the next one %s', async (_, isTaken, words) => {
    works()
    await on()
    if (isTaken) await take()
    await roomHas(one('b', '$2'))
    await act(async () => {
      extensions.follow(ROOM, list)
      if (!isTaken) await extensions.turnOn(ROOM, one('b', '$2'), sources.$2)
      await extensions.own.settled()
    })
    await settle()
    expect(page.querySelector('.newer p')!.textContent).toBe(`The chat got another version while you were reading. What you see is the one before. ${words}`)
  })

  describe('if what came to another device waits here until they’ve looked at it', () => {
    /** They had said here that it has to ask. With `keeps`, they kept that one there when the next one came. */
    const waits = async (now: string, keeps?: string) => {
      works()
      await on()
      ;[sources.$3, over.$3] = ['/** @name Links */ more()', {after: '$2', afterId: '$2'}]
      const [hash, [mine]] = [await hashOf(sources.$2), account!.items]
      const came = [{version: '$2', eventId: '$2', nth: mine.changes + 1, hash, by: '@ann:x', name: 'Ann'}]
      account = {...account!, revision: account!.revision + 1, items: [{...mine, hash, version: '$2', carried: {...mine.carried!, eventId: '$2'}, came, asks: {tablet: 1}, ...(keeps && {kept: keeps}), changes: mine.changes + 30}]}
      await act(async () => root.render(null))
      await roomHas(one('b', now))
      await act(async () => {
        extensions.follow(ROOM, list)
        await extensions.own.settled()
      })
    }
    const status = () => page.querySelector('[role=status]')!.textContent
    const box = () => page.querySelector('[aria-label="The version you have"]')

    it.each([['kept', 'The chat has another version.', '$3'], ['changed', 'This is another version.', undefined]])('show its code and take a yes, while the one that the chat has is %s', async (kind, says, keeps) => {
      await waits('$3', keeps)
      if (keeps) {
        await showBanner()
        expect(page.textContent, 'they’ve said no to the chat’s').toBe('An extension in this chat is waiting for youTake a look')
      }
      await showPanel()
      expect([extensions.state(ROOM, list[0]), status()]).toEqual([{kind, theirs: {kind: 'waiting'}}, `${says} Yours is waiting for you to look at it.`])
      expect(box()!.textContent).toContain('Only turn on code by someone you’d trust')
      expect(page.textContent, 'it’s right below').not.toContain('achat can’t show what changed')
      passTime(SECOND_TAP_MS)
      await act(async () => box()!.querySelector<HTMLButtonElement>('[aria-expanded]')!.click())
      await settle()
      expect(box()!.querySelector('pre')!.textContent).toBe(sources.$2)
      await press('Use this version')
      expect([extensions.state(ROOM, list[0]), box()]).toEqual([{kind, theirs: {kind: 'on', problems: []}}, null])
      expect(page.textContent).toContain('You’re still using')
      expect(account!.items[0].offs, 'it was on all the time').toEqual({})
    })

    it('say that a yes updates theirs, if they have another one elsewhere', async () => {
      await waits('$3', '$3')
      await showPanel()
      expect(box()!.textContent).not.toContain('This updates yours')
      await act(async () => root.render(null))
      const mine = {id: 'mine', carried: null, name: 'Links', from: null, hash: await hashOf('another'), at: 'there', rooms: ['!else:x'], removed: false, changes: 1, offs: {}}
      account = {...account!, revision: account!.revision + 1, items: [...account!.items, mine]}
      await roomHas(...list)
      await showPanel()
      expect(box()!.textContent).toContain('This updates yours, wherever you have it.')
    })

    it('say what an off does, which the other device hears of', async () => {
      await waits('$3', '$3')
      await showPanel()
      expect([...page.querySelectorAll('section > .answers button')].map(({textContent}) => textContent).slice(-2)).toEqual(['Turn off on all my devices', 'Turn on'])
      await press('Turn off on all my devices')
      expect([extensions.own.ofRooms.on(), box()]).toEqual([[], null])
    })

    it('are on the page as the chat’s own, if that’s the one', async () => {
      await waits('$2')
      await showBanner()
      expect(page.textContent).toBe('An extension in this chat is waiting for youTake a look')
      await showPanel()
      expect([status(), box(), button('Turn off on all my devices') !== undefined]).toEqual(['Waiting for you to look at it.', null, true])
      await act(async () => root.render(null))
      await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Own argument={null} /></AppProvider>))
      await settle()
      expect([page.querySelector('.extension-line')!.getAttribute('aria-expanded'), status()], 'open on their own page').toEqual(['true', 'Waiting for you to look at it.'])
      await act(async () => root.render(null))
      await showPanel()
      await press('Turn on')
      expect(extensions.state(ROOM, list[0]).kind).toBe('on')
    })

    it('say so if the code can’t be had, and try again', async () => {
      await waits('$3', '$3')
      const fails = vi.spyOn(extensions.own, 'codeAsked').mockRejectedValueOnce(new Error('You’re offline.')).mockRejectedValueOnce(new Larger(48_000_000))
      await showPanel()
      expect([box()!.textContent!.includes('You’re offline.'), button('Use this version')]).toEqual([true, undefined])
      await press('Try again')
      await press('Download')
      expect(fails.mock.lastCall![1]!.most).toBe(48_000_000)
      expect(button('Use this version')).toBeDefined()
    })
  })

  it('show all of the new code where a comparison can’t, and take one “OK” for one', async () => {
    await on()
    sources.$2 = `/** @name Links */ ${'x'.repeat(500)}`
    await take()
    await comes()
    const [first] = extensions.own.ofRooms.taking.news()
    const told = vi.spyOn(extensions.own.ofRooms.taking, 'told')
    vi.spyOn(extensions.own.ofRooms.taking, 'news').mockImplementation(() => [first, {...first, id: 'c'}].slice(told.mock.calls.length))
    await showPanel()
    const box = page.querySelector('[aria-label="Updated without asking"]')!
    expect([...box.querySelectorAll('pre')].map(({textContent}) => textContent)).toEqual([sources.$2])
    await press('OK')
    expect(page.querySelectorAll('[aria-label="Updated without asking"]')).toHaveLength(1)
    await act(async () => button('OK')!.click())
    await settle()
    expect(told, 'the second half of a double tap').toHaveBeenCalledOnce()
  })

  it('need a version that achat surely knows', async () => {
    await on()
    const known = vi.spyOn(extensions.own.ofRooms.taking, 'version').mockReturnValue(undefined)
    await press('Update without asking…')
    expect([page.textContent!.includes('Turn this extension off and on again first.'), button('Allow')]).toEqual([true, undefined])
    known.mockReturnValue('another')
    await press('Close')
    await press('Update without asking…')
    expect([page.textContent!.includes('The server now calls this a different version'), page.textContent!.includes('off and on again'), button('Allow')]).toEqual([true, false, undefined])
  })
})

describe('offering for everyone', () => {
  const box = () => page.querySelector<HTMLInputElement>('.for-everyone input')
  const openAgain = async () => {
    await act(async () => root.unmount())
    root = createRoot(page)
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
    await settle()
  }
  const tap = async () => {
    passTime(SECOND_TAP_MS)
    await act(async () => box()!.click())
    await settle()
  }
  it('is there only for those who may decide it', async () => {
    everyone = {isOn: true, mayDecide: false}
    await openAgain()
    expect(box()).toBeNull()
    everyone = {isOn: true, mayDecide: true}
    await openAgain()
    expect(box()!.checked).toBe(true)
  })
  it('comes, like the button for removing one for everyone, once achat knows what this person may do, and stays when that can’t be read for a moment', async () => {
    const shown = () => [box() !== null, button('Remove for everyone here') !== undefined]
    await openAgain()
    expect(shown()).toEqual([false, false])
    everyone = {isOn: false, mayDecide: true}
    mayChange = true
    await roomHas(...list)
    expect(shown()).toEqual([true, true])
    const failOnce = () => { for (const name of ['forEveryone', 'mayChange'] as const) vi.spyOn(chat.roomExtensions, name).mockRejectedValueOnce(new Error('busy')) }
    failOnce()
    await roomHas(...list)
    expect(shown()).toEqual([true, true])
    everyone = {isOn: false, mayDecide: false}
    mayChange = false
    await roomHas(...list)
    expect(shown(), 'no longer an admin').toEqual([false, false])
    failOnce()
    await roomHas(...list)
    expect(shown()).toEqual([false, false])
  })
  it('comes with the first answer, however often something changes meanwhile, and goes by the newest', async () => {
    const answers: ((mayDecide: boolean) => Promise<void>)[] = []
    vi.spyOn(chat.roomExtensions, 'forEveryone').mockImplementation(() => new Promise(resolve => {
      answers.push(async mayDecide => {
        resolve({isOn: false, mayDecide})
        await settle()
      })
    }))
    await openAgain()
    for (let i = 0; i < 3; i++) await roomHas(...list)
    await answers[1](true)
    expect(box()).not.toBeNull()
    await answers[0](false)
    expect(box(), 'an older answer that comes later').not.toBeNull()
    await answers[3](false)
    expect(box()).toBeNull()
  })
  it('asks before it opens to everyone, and not before it closes', async () => {
    everyone = {isOn: false, mayDecide: true}
    await openAgain()
    await tap()
    expect(await answer('Cancel')).toContain('remove them for everyone')
    expect(setForEveryone).not.toHaveBeenCalled()
    expect(box()!.checked).toBe(false)
    await tap()
    await answer('Allow')
    expect(setForEveryone).toHaveBeenLastCalledWith(ROOM, true)
    expect(box()!.checked).toBe(true)
    expect(page.textContent).toContain('That includes replacing and removing')
    await tap()
    expect(page.textContent).toContain('Right now only people whose role allows it')
    expect(setForEveryone).toHaveBeenLastCalledWith(ROOM, false)
    expect([asked(), box()!.checked]).toEqual([null, false])
  })
  it('shows what counts now, also after another admin has changed it, and one’s own choice until that has come back', async () => {
    const hears = async (isOn: boolean) => {
      everyone = {isOn, mayDecide: true}
      await roomHas(...list)
      return box()!.checked
    }
    everyone = {isOn: true, mayDecide: true}
    await openAgain()
    setForEveryone.mockResolvedValueOnce(undefined) // and it hasn't come back
    await tap()
    expect(await hears(true), 'not yet back').toBe(false)
    expect(await hears(false)).toBe(false)
    expect(await hears(true), 'by another admin').toBe(true)

    let end = () => {}
    setForEveryone.mockReturnValueOnce(new Promise(resolve => { end = resolve }))
    await tap()
    expect(await hears(false)).toBe(false)
    expect(await hears(true), 'by another admin, before the change has ended').toBe(true)
    end()
    await settle()
    expect(box()!.checked).toBe(true)
  })
  it('takes no tap right after something above it came', async () => {
    everyone = {isOn: true, mayDecide: true}
    await openAgain()
    passTime(SECOND_TAP_MS)
    await act(async () => page.querySelector('.after')!.prepend(document.createElement('p')))
    await act(async () => box()!.click())
    await settle()
    expect(setForEveryone).not.toHaveBeenCalled()
    await tap()
    expect(setForEveryone).toHaveBeenCalledExactlyOnceWith(ROOM, false)
  })
  it('takes one change at a time', async () => {
    everyone = {isOn: true, mayDecide: true}
    await openAgain()
    let end = () => {}
    setForEveryone.mockReturnValueOnce(new Promise(resolve => { end = resolve }))
    await tap()
    expect(box()!.disabled).toBe(true)
    end()
    await settle()
    expect(box()!.disabled).toBe(false)
  })
  it('stays as it was and says why when it can’t be changed', async () => {
    everyone = {isOn: true, mayDecide: true}
    await openAgain()
    setForEveryone.mockRejectedValueOnce(new Error('no'))
    await tap()
    expect(box()!.checked).toBe(true)
    expect(page.querySelector('.for-everyone [role=alert]')!.textContent).toBe('no')
  })
})

describe('what leads to extensions, and what the pages say while there’s something to decide', () => {
  /** What's above the conversation, in its header, or above the list of rooms. */
  const WAYS = {banner: runtime.read(roomBannersFacet)[0].Component, header: runtime.read(roomActionsFacet)[0].Component, notice: runtime.read(noticesFacet)[0].Component}
  const showWay = async (where: keyof typeof WAYS) => {
    const Way = WAYS[where] as ComponentType<{roomId: string}>
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Way roomId={ROOM} /></AppProvider>))
    await settle()
    const link = page.querySelector('a')
    return link && [link.getAttribute('aria-label') ?? link.textContent, decodeURIComponent(link.getAttribute('href')!)]
  }
  const PAGE = `#/room/${ROOM}/extensions`
  const says = (text: string) => expect(page.textContent).toContain(text)

  it('says in the conversation that it has one, or another version, until that’s decided', async () => {
    const asks = (words: string) => [`${words}Take a look`, PAGE]
    expect(await showWay('banner')).toEqual(asks('There’s an extension in this chat'))
    expect(await showWay('header'), 'none is on').toBeNull()
    await showPanel()
    says('Not on yet.')
    await press('Turn on')
    expect(await showWay('banner')).toBeNull()
    expect(await showWay('header')).toEqual(['Extensions in this chat', PAGE])
    list = [one('b', '$2')]
    extensions.follow(ROOM, list)
    expect(await showWay('banner')).toEqual(asks('There’s a new version of an extension in this chat'))
    expect(await showWay('header'), 'theirs goes on').toEqual(['Extensions in this chat', PAGE])
    await showPanel()
    await press('Keep mine')
    expect(await showWay('banner'), 'they’ve said no').toBeNull()
    expect(await showWay('header')).toEqual(['Extensions in this chat', PAGE])
    await showPanel()
    await press('Turn off')
    expect([await showWay('banner'), await showWay('header')]).toEqual([null, null])
  })

  it('has the way to theirs and its switch also while the conversation is getting another version, and nobody knows yet which', async () => {
    works()
    const leave = extensions.connect(chat)
    const isComing = async () => {
      replaced = ['b']
      await roomHas()
    }
    await isComing()
    expect([page.querySelector('section'), page.textContent!.includes('This chat has none yet.')], 'nothing of theirs is on').toEqual([null, false])
    expect(await showWay('header')).toBeNull()
    replaced = []
    await roomHas(one('b', '$1'))
    await showPanel()
    await press('Turn on')
    await isComing()
    expect(await showWay('header')).toEqual(['Extensions in this chat', PAGE])
    await showPanel()
    expect([page.querySelector('h3')!.textContent, page.textContent!.includes('This chat has none yet.')]).toEqual(['“Links”', false])
    says('This chat is getting another version. You’re still using yours.')
    await press('Turn off')
    expect([extensions.own.ofRooms.on(), button('Turn off'), await showWay('header')]).toEqual([[], undefined, null])
    replaced = []
    await showPanel()
    await roomHas()
    says('This chat has none yet.')
    replaced = ['c']
    await roomHas(one('b', '$1'))
    replaced = []
    await roomHas(...list)
    expect(page.textContent, 'it has one').not.toContain('This chat has none yet.')
    leave()
  })

  it('says who added it, and removes it for everyone only for who may, and once they say so', async () => {
    says('Shared by Ann.')
    expect(button('Remove for everyone here')).toBeUndefined()
    const remove = vi.fn(async () => {})
    Object.assign(chat.roomExtensions, {remove})
    mayChange = true
    await act(async () => root.render(null))
    await showPanel()
    await press('Remove for everyone here')
    expect(await answer('Cancel')).toMatch(/^Remove .* for everyone in this chat\?\nIt stops for everyone who uses it from here\. People who also have it for themselves keep theirs\.$/)
    expect(remove).not.toHaveBeenCalled()
    await press('Remove for everyone here')
    await answer('Remove')
    expect(remove).toHaveBeenCalledExactlyOnceWith(ROOM, 'b')
  })

  it('takes no code without a name', async () => {
    list = []
    mayChange = true
    await act(async () => root.render(null))
    await showPanel()
    says('This chat has none yet.')
    await press('Add an extension')
    await press('Paste code or choose a file')
    await type('export default 1')
    await press('Next')
    expect(page.querySelector('[role=alert]')!.textContent).toContain('This code has no name.')
    expect(put).not.toHaveBeenCalled()
  })

  it('says what a start without extensions is, how to get there, and back', async () => {
    const [way] = [...page.querySelectorAll<HTMLAnchorElement>('a')].filter(({textContent}) => textContent === 'Start it without extensions')
    expect(way.getAttribute('href')).toBe('/?safe')
    await press('Turn on')
    extensions.dispose()
    extensions = createExtensions({runtime, userId: '@me:x', safe: true, load: async () => { throw new Error('none runs') }})
    list = [...list, one('c', '$3')]
    extensions.follow(ROOM, list)
    expect(await showWay('banner'), 'nor of one that’s new').toBeNull()
    await act(async () => root.render(null))
    await showPanel()
    says('Paused, because you started achat without extensions.')
    says('You started achat without extensions. Start it with them')
    await goToOwn()
    says('Paused, because you started achat without extensions.')
    const STILL = 'Your extensions may still change how notifications look.'
    expect(page.textContent, 'the person has none of their own').not.toContain(STILL)
    await act(async () => extensions.own.put({name: 'Mine', source: code('Mine'), rooms: null}))
    says(STILL)
  })

  it('has one that couldn’t be looked at before there to read, folded, before it can be turned on', async () => {
    const source = code('Mine')
    account = {id: 'elsewhere', revision: 1, items: [{id: 'mine', carried: null, name: 'Mine', from: null, hash: await hashOf(source), at: 'x', rooms: null, removed: false, changes: 1, offs: {}}]}
    const {promise, resolve} = Promise.withResolvers<string>()
    const load = vi.spyOn(chat.ownExtensions, 'load').mockRejectedValue(new Error('not now'))
    const leave = extensions.connect(chat)
    await goToOwn()
    load.mockReturnValue(promise)
    await press('Use them here too')
    expect([extensions.own.state('mine').kind, button('Turn on')!.disabled, page.textContent!.includes('Code, ')]).toEqual(['new', true, false])
    resolve(source)
    await settle()
    expect([button('Turn on')!.disabled, page.textContent!.includes('Code, 1 line'), page.querySelector('pre')]).toEqual([false, true, null])
    await press('Show code')
    await press('Turn on')
    expect([extensions.own.state('mine').kind, page.querySelector('pre')!.textContent], 'what somebody reads stays').toEqual(['failed', source])
    await press('Hide code')
    expect(page.querySelector('pre')).toBeNull()
    leave()
  })

  it('asks on a device that doesn’t have theirs yet, with the code of each, and has them once they say so', async () => {
    const source = code('Mine')
    const theirs = {id: 'mine', carried: null, name: 'Mine', from: null, hash: await hashOf(source), at: 'x', rooms: null, removed: false, changes: 1, offs: {}}
    account = {id: 'elsewhere', revision: 1, items: [theirs]}
    Object.assign(chat.ownExtensions, {load: async () => source})
    const leave = extensions.connect(chat)
    expect(await showWay('notice')).toEqual(['Your extensions aren’t on this device yetReview them', '#/screen/extensions'])
    await goToOwn()
    says('Use your extensions on this device too?')
    await press('Show code')
    expect(page.querySelector('.asked pre')!.textContent).toBe(source)
    expect(extensions.own.list()).toEqual([])
    await press('Use them here too')
    expect(extensions.own.list()).toMatchObject([{id: 'mine'}])
    expect(page.querySelector('.asked')).toBeNull()
    expect(await showWay('notice')).toBeNull()
    leave()
  })

  describe('the person’s own page, and the conversation', () => {
    const Setting = runtime.read(settingsFacet)[0].Component
    const places = () => page.querySelectorAll('h4').length
    /** Turned on in a conversation that wasn't opened here since. */
    const turnedOn = async (...all: RoomExtension[]) => {
      for (const each of all) await act(async () => extensions.turnOn('!else:x', each, sources[each.eventId]))
      const leave = extensions.connect(chat)
      return {leave}
    }
    const showSetting = async () => {
      await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Setting /></AppProvider>))
      await settle()
      return page.textContent
    }

    it('agree on one that was removed there and offered again: only the one that’s there is on', async () => {
      const {leave} = await turnedOn(one('old', '$1'), one('new', '$2'))
      theirs['!else:x'] = [one('new', '$2')]
      await goToOwn()
      expect(places()).toBe(1)
      expect(await showSetting()).toContain('1 is on.')
      leave()
    })

    it('agree also once the page was open before the server answered, and with no answer it shows what was decided', async () => {
      const {leave} = await turnedOn(one('old', '$1'), one('new', '$2'))
      const ask = vi.spyOn(chat.roomExtensions, 'ask').mockRejectedValueOnce(new Error('offline'))
      await goToOwn()
      expect(places()).toBe(2)
      ask.mockResolvedValue([one('new', '$2')])
      await act(async () => root.render(null))
      await goToOwn()
      expect(places()).toBe(1)
      leave()
    })

    it('agree also when the page is the first thing that’s drawn, before there’s a chat to ask', async () => {
      for (const each of [one('old', '$1'), one('new', '$2')]) await act(async () => extensions.turnOn('!else:x', each, sources[each.eventId]))
      theirs['!else:x'] = [one('new', '$2')]
      await act(async () => root.render(null))
      const Shell = () => { // as src/app/App.tsx does
        useEffect(() => extensions.connect(chat), [])
        return <Own argument={null} />
      }
      await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Shell /></AppProvider>))
      await settle()
      await unfold()
      expect(places()).toBe(1)
    })

    it('agree on what only came while the page was open', async () => {
      const {leave} = await turnedOn()
      await goToOwn()
      theirs['!else:x'] = [one('new', '$2')]
      for (const each of [one('old', '$1'), one('new', '$2')]) await act(async () => extensions.turnOn('!else:x', each, sources[each.eventId]))
      await settle()
      await unfold()
      expect(places()).toBe(1)
      leave()
    })

    it('turns off the version that the button was about, if another comes under the finger', async () => {
      const {leave} = await turnedOn(one('b', '$1'))
      theirs['!else:x'] = [one('b', '$1')]
      await goToOwn()
      theirs['!else:x'] = [one('b', '$2')]
      await happen('pointerdown')
      await act(async () => extensions.own.ofRooms.look())
      await press('Turn off')
      await happen('click')
      expect(['$1', '$2'].map(eventId => extensions.state('!else:x', one('b', eventId)).kind)).toEqual(['off', 'changed'])
      leave()
    })

    it('agree that theirs is on while another version waits for the person', async () => {
      const {leave} = await turnedOn(one('b', '$1'))
      theirs['!else:x'] = [one('b', '$2')]
      await extensions.own.ofRooms.look()
      expect(await showSetting()).toContain('1 is on.')
      await goToOwn()
      says('The chat has another version. You’re still using yours.')
      await press('Turn off')
      expect([places(), extensions.state('!else:x', one('b', '$2')).kind]).toEqual([0, 'off'])
      leave()
    })
  })

  it('has those of conversations on the person’s own page, and turns one off there, also once they’ve left', async () => {
    await press('Turn on')
    await goToOwn()
    expect([...page.querySelectorAll('.extension-line span')].map(({textContent}) => textContent)).toEqual(['“Links”'])
    says('In a conversation you’re not in any more, shared with everyone there')
    const off = page.querySelector<HTMLElement>('[aria-label^="Turn off the extension from"]')!
    passTime(SECOND_TAP_MS)
    await act(async () => off.click())
    await settle()
    expect([extensions.own.ofRooms.on(), page.querySelector('h3')]).toEqual([[], null])
  })
})
