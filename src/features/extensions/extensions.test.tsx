import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {panelsFacet, screensFacet} from '@/app/extensionPoints'
import {createExtensions} from '@/app/extensions/running'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {ExtensionCode, RoomExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {extensionsFeature} from './index'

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
/** By message. */
let sources: Record<string, string>
let version: number
/** The conversation. */
let encrypted: boolean
let trustIssue: ExtensionCode['trustIssue']
/** The person's own, as the account has them. Undefined until that's known. */
let account: undefined | null
const listeners = new Set<() => void>()
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version, room: (id: string) => ({id, name: 'Lunch', encrypted}), get drafts() { return drafts },
  ownExtensions: {list: () => account}, rooms: () => [], identities: {of: () => null, look: async () => ({})},
  roomExtensions: {
    list: () => list, mayChange: async () => false,
    load: async (_: string, {eventId}: RoomExtension): Promise<ExtensionCode> => ({source: sources[eventId], writtenBy: 'Ann', writer: {id: '@ann:x', mine: false}, encrypted, addedBy: null, mayStillChange: true, trustIssue}),
  },
})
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
  const kept = new Map<string, string>()
  vi.stubGlobal('caches', {open: async () => ({
    put: async (key: string, value: Response) => void kept.set(key, await value.text()),
    match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined), delete: async (key: string) => kept.delete(key),
  })})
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
  account = undefined
  list = [one('b', '$1')]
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
  await roomHas(one('b', '$2'))
  expect(page.querySelector('pre')!.textContent).toBe(sources.$1)
  expect(page.textContent).toContain('This changed while you were looking')
  expect(button('Turn on')).toBeUndefined()
  await press('Show the new version')
  expect(page.querySelector('pre')!.textContent).toBe(sources.$2)
  expect(page.querySelector('.danger')!.textContent, 'the owner’s words (decision 18)').toContain('Only turn on code by someone you’d trust with all of your chats, and with your name.')
  await press('Turn on')
  expect(await extensions.approved(ROOM, one('b', '$2'))).toBe(sources.$2)
})

it('says that a yes counts only here while the device doesn’t follow the person’s list, and leads to it', async () => {
  await press('Turn on')
  expect(page.textContent).toContain('counts on all of your devices')
  expect(page.textContent).not.toContain('counts only on this device')
  vi.spyOn(extensions.own, 'asking').mockReturnValue({id: 'elsewhere', revision: 1, items: []})
  await roomHas(...list) // draws it again
  expect(page.textContent).toContain('Your yes counts only on this device for now.')
  expect(page.textContent).not.toContain('counts on all of your devices')
  expect([...page.querySelectorAll('a')].find(({textContent}) => textContent === 'Look at your extensions')!.getAttribute('href')).toBe('#/screen/extensions')
  await press('Turn off')
  expect(page.textContent).not.toContain('Your yes counts only')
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
  expect(page.querySelector('pre')!.textContent).toBe(code('Links'))
  expect(page.textContent).toContain('The server has other code for this by now')
  await press('Turn off')
  expect(page.querySelector('pre')!.textContent).toBe(sources.$2)
  expect(page.textContent).toContain('This isn’t the code that you turned on before')
})

it('keeps what an extension says apart from what achat says', async () => {
  await press('Turn on')
  expect(page.querySelector('[role=status]')!.textContent).toBe('On, but it couldn’t be started.')
  expect(page.querySelector('.claim')!.textContent).toContain('” says achat U+202E')
  await press('Turn off')
  expect(page.textContent).toContain('can go on until achat is opened again')
})

const goToOwn = async () => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Own argument={null} /></AppProvider>))
  await settle()
}
it('makes one of a conversation the person’s own, and turns that one off for them', async () => {
  await press('Turn on')
  await press('Make it yours')
  expect(location.hash).toContain('#/screen/extensions')
  await goToOwn()
  expect(page.textContent).toContain('From a message ofAnn@ann:x')
  expect(page.textContent).toContain('isn’t encrypted, so its server could have changed the code')
  expect(page.textContent).toContain('is turned off for you then')
  await press('Turn on')
  expect(extensions.own.list()).toMatchObject([{name: 'Links', rooms: null, from: {id: '@ann:x', isSure: false}}])
  expect(extensions.state(ROOM, one('b', '$1')).kind).toBe('off')
})

it('goes by how the conversation was when its code came, not by what it is since', async () => {
  encrypted = true
  await roomHas(...list)
  await press('Make it yours')
  await goToOwn()
  expect(page.textContent).toContain('isn’t encrypted, so its server could have changed the code')
})

const field = () => page.querySelector('textarea')!
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text)
  field().dispatchEvent(new Event('input', {bubbles: true}))
})
const showPanel = async () => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
  await settle()
}

it('turns off what’s on there by then, also a newer version, and no other one', async () => {
  await roomHas(one('b', '$1'), one('c', '$3'))
  await act(async () => extensions.turnOn('!else:x', one('b', '$1'), sources.$1))
  await act(async () => extensions.turnOn(ROOM, one('c', '$3'), sources.$3))
  await act(async () => extensions.turnOn(ROOM, one('b', '$1'), sources.$1))
  await press('Make it yours')
  await act(async () => extensions.turnOn(ROOM, one('b', '$2'), sources.$2))
  await goToOwn()
  expect(page.textContent).toContain('is turned off for you then')
  await press('Turn on')
  expect([extensions.state(ROOM, one('b', '$2')).kind, extensions.own.ofRooms.on().map(({roomId, id}) => [roomId, id])]).toEqual(['off', [['!else:x', 'b'], [ROOM, 'c']]])
})

it('turns off what another device turned on there while one’s own was being saved', async () => {
  await press('Turn on')
  await press('Make it yours')
  await goToOwn()
  const put = extensions.own.put
  vi.spyOn(extensions.own, 'put').mockImplementationOnce(async (...given) => {
    await put(...given)
    await extensions.turnOn(ROOM, one('b', '$2'), sources.$2)
  })
  await press('Turn on')
  expect([extensions.own.ofRooms.on(), extensions.state(ROOM, one('b', '$2')).kind]).toEqual([[], 'off'])
})

it('turns nothing off once there’s other code in its place', async () => {
  sources.$1 = code('Links', `\n${'links()\n'.repeat(20)}`)
  await showPanel()
  await act(async () => root.render(null))
  await showPanel()
  await press('Turn on')
  await press('Make it yours')
  await goToOwn()
  await press('Change the code')
  await type(code('Weather', '\nforecast()'))
  await press('Next')
  expect(page.textContent).not.toContain('is turned off for you then')
  expect(page.textContent).not.toContain('a message of')
  await press('Turn on')
  expect(extensions.own.ofRooms.on()).toHaveLength(1)
})

it('takes the warning about its message along', async () => {
  trustIssue = {text: 'Sent from a device its owner hasn’t verified', level: 'warning'}
  encrypted = true
  await act(async () => root.render(null))
  await showPanel()
  await press('Make it yours')
  await goToOwn()
  expect(page.textContent).toContain('Sent from a device its owner hasn’t verified. Someone else could have made this')
  expect(page.textContent).not.toContain('can’t tell who wrote this')
})

it('leaves the conversation’s one on if one’s own isn’t for there, and says nothing of one that’s off', async () => {
  await press('Make it yours')
  await goToOwn()
  expect(page.textContent).not.toContain('is turned off for you then')
  await press('Turn on')
  expect(extensions.state(ROOM, one('b', '$1')).kind, 'they never said no to it').toBe('new')
  await act(async () => extensions.turnOn(ROOM, one('b', '$1'), sources.$1))
  await act(async () => extensions.own.setRooms(extensions.own.list()[0].id, ['!else:x']))
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><Panel roomId={ROOM} argument={null} onClose={() => {}} /></AppProvider>))
  await settle()
  await press('Make it yours')
  await goToOwn()
  expect(page.textContent).not.toContain('is turned off for you then')
  await press('Turn on')
  expect(extensions.own.ofRooms.on()).toHaveLength(1)
  await act(async () => extensions.own.setRooms(extensions.own.list()[0].id, ['!else:x', ROOM]))
  await act(async () => root.render(null))
  await showPanel()
  await press('Make it yours')
  await goToOwn()
  expect(page.textContent, 'it counts there by now').toContain('is turned off for you then')
})

it('offers that only for exactly what the conversation has', async () => {
  await press('Turn on')
  expect(button('Make it yours')).toBeDefined()
  await roomHas(one('b', '$2'))
  expect(button('Make it yours')).toBeUndefined()
  await roomHas(one('b', '$1'))
  sources.$1 = sources.$2
  await act(async () => root.render(null))
  await showPanel()
  expect(page.textContent).toContain('The server has other code for this by now')
  expect(button('Make it yours')).toBeUndefined()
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
    expect(page.querySelector('.untold')?.textContent).toContain('counts only on this device for now')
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
  await press('Turn off')
  await press('Show its code')
  const {id} = extensions.own.list()[0]
  await happen('pointerdown')
  await extensions.own.put({name: 'Links', source: sources.$2, rooms: null}, id)
  extensions.own.turnOff(id)
  await act(async () => {})
  expect(page.querySelector('pre')!.textContent).toBe(sources.$1)
  await press('Turn on')
  expect(extensions.own.state(id).kind).toBe('off')
  expect(page.querySelector('[role=alert]')!.textContent).toContain('changed meanwhile')
  await happen('click')
  await settle()
})

it('leaves each extension in its place, whichever is changed', async () => {
  await showOwn()
  await act(async () => extensions.own.put({name: 'Other', source: sources.$3, rooms: null}))
  await settle()
  const names = () => [...page.querySelectorAll('h3')].map(({textContent}) => textContent)
  expect(names()).toEqual(['“Links”', '“Other”'])
  await press('Turn off')
  expect(names()).toEqual(['“Links”', '“Other”'])
})

it('stays as it is during a tap, also when one starts to run', async () => {
  await showOwn()
  await press('Turn off')
  const hasRun = vi.spyOn(extensions.own, 'hasRun').mockReturnValue(false)
  await roomHas(...list) // draws it again
  const before = page.textContent
  expect(before).not.toContain('can go on until achat is opened again')
  await happen('pointerdown')
  hasRun.mockReturnValue(true)
  await roomHas(...list)
  expect(page.textContent).toBe(before)
  await happen('click')
  await settle()
  expect(page.textContent).toContain('can go on until achat is opened again')
})

it('changes nothing in a conversation’s list during a tap', async () => {
  await happen('pointerdown')
  await roomHas(one('b', '$1'), one('a', '$3'))
  expect(page.querySelectorAll('h3')).toHaveLength(1)
  await happen('click')
  await settle()
  expect(page.querySelectorAll('h3')).toHaveLength(2)
})
