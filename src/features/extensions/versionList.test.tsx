import {act, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {formatDate, formatTime} from '@/app/dates'
import {messageExtrasFacet, panelsFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {panelHref} from '@/app/route'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {ExtensionCode, Fetching, Message, RoomExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {LARGE, Larger} from '../../../shared/codeFile'
import {readClaims} from '../../../shared/extension'
import {codeIdOf, shortOf} from './codeId'
import {extensionsFeature} from './index'
import {CodeId, Versions} from './VersionList'

const [GARDEN, BALCONY] = ['!garden:x', '!balcony:x']
const runtime = resolveFacetRuntimeSync(extensionsFeature)
const InMessage = runtime.read(messageExtrasFacet).find(({id}) => id === 'extension-in-message')!.Component
const [{Component: Panel}] = runtime.read(panelsFacet)
const one = (eventId: string): RoomExtension => ({id: 'seeds', eventId, addedBy: '@june:x'})
const code = (n: number | string) => `/** @name Seeds\n * @description Counts ${n} seeds */\ncount(${n})`
/** Its `n`th version, one day after the other. */
const made = (n: number, over: Partial<ExtensionCode> = {}): Partial<ExtensionCode> => ({
  source: code(n), version: `v${n}`, after: n > 1 ? `v${n - 1}` : null, afterId: n > 1 ? `$${n - 1}` : null, sentAt: Number(new Date(2026, 10, n, 14, 5)), ...(n === 1 && {isFirst: true}), ...over,
})
const dayOf = (n: number) => `${formatDate(made(n).sentAt!, Date.now())}, ${formatTime(made(n).sentAt!)}`

let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
let messages: Record<string, Partial<ExtensionCode>>
/** The messages whose code is a file, and how large it says that is. */
let files: Record<string, number>
/** What was fetched as a file. */
let fetched: string[]
let list: RoomExtension[]
let version: number
const listeners = new Set<() => void>()
const look = async (_: string, {eventId}: {eventId: string}) => {
  const message = messages[eventId]
  if (!message) throw new Error('achat can’t read its code.')
  const source = message.source!
  return {name: readClaims(source).name, hash: await hashOf(source), size: source.length, writtenBy: 'June', writer: {id: '@june:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null, isAsWritten: true, after: null, afterId: null, version: '', ...message} as ExtensionCode
}
const putBy = vi.fn(async ({eventId}: Pick<Message, 'eventId'>) => (eventId === '$other' ? null : 'seeds'))
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version, room: (id: string) => ({id, name: 'Garden club', encrypted: true}),
  rooms: () => [{id: GARDEN, name: 'Garden club', invited: false}, {id: BALCONY, name: 'Balcony', invited: false}],
  drafts: createDevice().reopen(), identities: {of: () => null, look: async () => ({trust: 'none', unconfirmed: []})}, people: {inRoom: async () => []},
  ownExtensions: {list: () => undefined},
  roomExtensions: {
    list: (roomId: string) => (roomId === GARDEN ? list : []), mayChange: async () => false, forEveryone: async () => ({isOn: false, mayDecide: false}), ask: async () => [one('$1')], putBy, look,
    load: async (roomId: string, extension: RoomExtension, {most}: Fetching = {}) => {
      const size = files[extension.eventId]
      if (size !== undefined && most !== undefined && size > most) throw new Larger(size)
      if (size !== undefined) fetched.push(extension.eventId)
      return look(roomId, extension)
    },
  },
})
/** Code is hashed on another thread, which takes as long as the computer lets it. What a test before this one left there doesn't count. */
let hashing: Set<object>
const settle = () => act(async () => {
  for (let quiet = 0; quiet < 10; quiet = hashing.size ? 0 : quiet + 1) await new Promise(resolve => setTimeout(resolve))
})
const draw = async (what: ReactNode) => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}>{what}</AppProvider>))
  await settle()
}
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
const press = async (name: string) => {
  passTime(SECOND_TAP_MS)
  await act(async () => button(name)!.click())
  await settle()
}
const said = () => [...page.querySelectorAll('.versions > li > p')].map(({textContent}) => textContent!)
const days = () => [...page.querySelectorAll('.versions > li > .choices')].map(({textContent}) => textContent)
/** The list, from the version in that message. */
const open = async (eventId: string) => {
  await act(async () => root.render(null))
  await draw(<Versions roomId={GARDEN} extension={one(eventId)} />)
  await press('Versions')
}
const turnOn = (n: number, roomId = GARDEN) => act(async () => extensions.turnOn(roomId, one(`$${n}`), code(n), {version: `v${n}`, isNext: true}))

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  keepCodeHere()
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  const mine = hashing = new Set()
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...what) => {
    const one = {}
    mine.add(one)
    try { return await digest(...what) } finally { mine.delete(one) }
  })
  stopClock()
  localStorage.clear()
  version = 0
  messages = Object.fromEntries([1, 2, 3].map(n => [`$${n}`, made(n)]))
  ;[files, fetched, list] = [{}, [], [one('$3')]]
  putBy.mockClear()
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})})
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  page.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the list of versions', () => {
  it('goes back to the first, with who sent each and its code ID', async () => {
    await open('$3')
    expect(days()).toEqual([3, 2, 1].map(dayOf))
    expect(said()).toEqual(await Promise.all([3, 2, 1].map(async n => `Sent by June @june:x. Code ID ${shortOf(await codeIdOf(code(n)))}`)))
    expect(page.textContent).toContain('That’s the first one.')
    await press('Versions')
    expect(said()).toEqual([])
  })

  it('says of the chat’s own who put it there, and not of those before', async () => {
    for (const n of [2, 3]) messages[`$${n}`] = made(n, {addedBy: 'Robin'})
    await open('$3')
    expect(said().map(words => words.includes('According to the server, Robin shared it here.'))).toEqual([true, false, false])
  })

  it('shows ten, and more once somebody wants them', async () => {
    messages = Object.fromEntries(Array.from({length: 12}, (_, i) => [`$${i + 1}`, made(i + 1)]))
    await open('$12')
    expect([said().length, page.textContent!.includes('the first one')]).toEqual([10, false])
    await press('Show more')
    expect([said().length, button('Show more'), page.textContent!.includes('That’s the first one.')]).toEqual([12, undefined, true])
  })

  it('knows that the tenth is the first without being asked', async () => {
    messages = Object.fromEntries(Array.from({length: 10}, (_, i) => [`$${i + 1}`, made(i + 1)]))
    await open('$10')
    expect([said().length, button('Show more'), page.textContent!.includes('That’s the first one.')]).toEqual([10, undefined, true])
  })

  it.each<[string, () => void, number]>([
    ['a message that has another version by now', () => { messages.$2 = made(2, {version: 'swapped'}) }, 1],
    ['one that names a version, but no message', () => { messages.$2 = made(2, {afterId: null}) }, 2],
    ['one that doesn’t say that it’s the first', () => { messages.$1 = made(1, {isFirst: undefined}) }, 3],
  ])('ends with what’s true at %s', async (_, given, shown) => {
    given()
    await open('$3')
    expect(said()).toHaveLength(shown)
    expect(page.textContent).toContain('achat can’t find the ones before.')
    expect(page.textContent).not.toContain('That’s the first one.')
    expect(button('Try again')).toBeUndefined()
  })

  it('ends at one that can’t be read, and goes on from there once it can', async () => {
    delete messages.$2
    await open('$3')
    expect([said().length, page.textContent!.includes('achat can’t find the ones before.')]).toEqual([1, true])
    messages.$2 = made(2)
    await press('Try again')
    expect([said().length, page.textContent!.includes('That’s the first one.')]).toEqual([3, true])
    delete messages.$3
    await open('$3')
    expect(page.textContent).toContain('achat can’t read the version that this chat has.')
  })

  it('doesn’t run away with a chain that goes in a circle', async () => {
    messages.$2 = made(2, {after: 'v3', afterId: '$3'})
    await open('$3')
    expect([said().length, button('Show more') !== undefined]).toEqual([10, true])
  })

  it('says which one the person has, also as their own or off, and what they had before as far as it knows', async () => {
    const have = () => said().map(words => /You .*one\b[^.]*\.(?: It’s off\.)?/.exec(words)?.[0] ?? null)
    await turnOn(2)
    await turnOn(1, BALCONY) // which the page says beside the code
    await open('$3')
    expect(have()).toEqual([null, 'You have this one.', null])
    await act(async () => extensions.turnOff(GARDEN, one('$2')))
    await settle()
    expect(have()).toEqual([null, 'You have this one. It’s off.', null])
    await act(async () => extensions.own.put({name: 'Seeds', source: code(1), rooms: null}, 'mine'))
    await act(async () => extensions.own.put({name: 'Seeds', source: `${code(3)}\n// End\n`, rooms: null}, 'mine'))
    await settle()
    expect(have(), 'the last line is only from sending').toEqual(['You have this one.', 'You have this one. It’s off.', 'You had this one before.'])
  })

  it('says that they had one that came without asking', async () => {
    await turnOn(3)
    const [now] = extensions.own.whole()
    vi.spyOn(extensions.own, 'whole').mockReturnValue([{...now, came: [{version: 'v2', eventId: '', nth: 1, told: true, hash: '', by: '', name: ''}]}])
    await open('$3')
    expect(said().map(words => words.includes('You had this one before.'))).toEqual([false, true, false])
  })
})

describe('one of them', () => {
  const figures = () => [...page.querySelectorAll('.version figcaption')].map(({textContent}) => textContent!)

  it('shows what its author says, what changed, and all of its code, folded, and nothing to turn it on', async () => {
    await open('$3')
    await press(dayOf(2))
    const shown = page.querySelector('.version')!
    expect(shown.querySelector('.claim')!.textContent).toBe('What the author saysCounts 2 seeds')
    expect(figures()).toEqual(['What the author says', 'What changed since the version before: 2 lines added, 2 removed', expect.stringMatching(/^Code, 3 lines/)])
    expect([...shown.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['Show code', 'Show all'])
    await press('Show code')
    expect(shown.querySelector('figure:not(.changes) pre')!.textContent).toBe(code(2))
  })

  it('says nothing of changes in the first one, and that there are none in the same code', async () => {
    messages.$2 = made(2, {source: `${code(1)}\n// End\n`})
    await open('$3')
    await press(dayOf(1))
    expect(figures()).toEqual(['What the author says', expect.stringMatching(/^Code/)])
    expect(page.textContent).not.toContain('the version before')
    await press(dayOf(1))
    await press(dayOf(2))
    expect(page.textContent).toContain('It has the same code as the version before.')
  })

  it('says so if it can’t be compared, or if somebody else could have written it', async () => {
    messages.$3 = made(3, {trustIssue: {text: 'This wasn’t encrypted', level: 'warning'}})
    delete messages.$2
    await open('$3')
    await press(dayOf(3))
    expect(page.textContent).toContain('achat can’t show what changed, because it can’t read the version before.')
    expect(page.querySelector('.version .error')!.textContent).toBe('This wasn’t encrypted. Someone else could have written this, including the code.')
    expect(figures().at(-1)).toMatch(/^Code/)
  })

  it('isn’t shown with other code than the one in the list', async () => {
    await open('$3')
    messages.$3 = made(3, {version: 'swapped', source: code('bad')})
    await press(dayOf(3))
    expect(page.textContent).toContain('The server now gives other code for this.')
    expect(page.querySelector('.version figure')).toBeNull()
  })

  it('fetches a file only once it’s opened, and a large one only if somebody wants that', async () => {
    files = {$2: 300_000, $3: LARGE + 1, $1: LARGE + 1}
    await open('$3')
    expect([said().length, fetched, page.textContent!.includes('Code ID')]).toEqual([3, [], false])
    await press(dayOf(3))
    expect([fetched, page.textContent!.includes('Its code is 5 MB. Download')]).toEqual([[], true])
    await press('Download')
    expect([fetched, figures().some(words => words.startsWith('What changed'))]).toEqual([['$3', '$2'], true])
    await press(dayOf(3))
    fetched = []
    await press(dayOf(2))
    expect(fetched).toEqual(['$2'])
    expect(page.textContent).toContain('achat hasn’t compared it with the version before. Its code is 5 MB. Download')
    await press('Download')
    expect([fetched, figures().some(words => words.startsWith('What changed'))]).toEqual([['$2', '$1'], true])
  })

  it('needs no file for code that’s on this device', async () => {
    files = {$3: 300_000, $2: 300_000}
    await turnOn(3)
    await open('$3')
    expect(said().map(words => words.includes('Code ID'))).toEqual([true, false, true])
    await press(dayOf(3))
    expect(fetched).toEqual(['$2'])
  })
})

describe('the code ID', () => {
  it('is shown by its beginning, all of it with one press, and never says that the same one means the same code', async () => {
    let counted = () => {}
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    vi.mocked(crypto.subtle.digest).mockImplementationOnce(async (...what) => {
      await new Promise<void>(resolve => { counted = resolve })
      return digest(...what)
    })
    await draw(<CodeId source={code(1)} />)
    expect([page.querySelector('code')!.textContent, button('Show all')!.disabled], 'it takes its room already').toEqual(['…', true])
    counted()
    await settle()
    const id = await codeIdOf(code(1))
    expect(page.textContent).toBe(`Code ID ${shortOf(id)} Show allIf somebody else’s is different, their code is different.`)
    await press('Show all')
    expect(page.querySelector('code')!.textContent!.replaceAll(' ', '')).toBe(id.toUpperCase())
    await press('Show less')
    expect(page.querySelector('code')!.textContent).toBe(shortOf(id))
  })

  it('says where else the same code is, as long as that chat still has it, and if theirs here is other code', async () => {
    await turnOn(1, BALCONY)
    await turnOn(2)
    const here = {roomId: GARDEN, extension: one('$3')}
    const shown = async (n: number) => {
      await draw(<CodeId source={code(n)} here={here} />)
      return [...page.querySelectorAll('.code-id > p')].slice(2).map(({textContent}) => textContent)
    }
    expect([await shown(1), await shown(2), await shown(3)]).toEqual([['The same code as in Balcony.', 'Different code from yours.'], [], ['Different code from yours.']])
    const now = vi.spyOn(extensions.own.ofRooms, 'now').mockImplementation(({id}) => ({id, eventId: '$9', addedBy: ''}))
    expect(await shown(1)).toEqual(['Different code from yours.'])
    now.mockRestore()
    await turnOn(1, '!left:x')
    expect(await shown(1), 'a chat that they aren’t in any more').toEqual(['The same code as in Balcony.', 'Different code from yours.'])
  })

  it('doesn’t say where the person’s own code is, which their page has just said', async () => {
    await turnOn(1, BALCONY)
    await draw(<CodeId source={code(1)} />)
    expect([...page.querySelectorAll('.code-id > p')]).toHaveLength(2)
  })

  it('reads the person’s own code only once for that, which can be long', async () => {
    await act(async () => extensions.own.put({name: 'Seeds', source: code('once'), rooms: null}))
    await act(async () => extensions.turnOn(BALCONY, one('$1'), code('once')))
    const read = vi.spyOn(extensions.own, 'code')
    for (const n of [1, 2]) await draw(<CodeId key={n} source={code(n)} />)
    expect(read).toHaveBeenCalledOnce()
  })
})

it('is on the page of the chat: the code’s ID, and the versions behind a button', async () => {
  extensions.follow(GARDEN, list)
  await draw(<Panel roomId={GARDEN} argument={null} onClose={() => {}} />)
  expect(page.textContent).toContain(`Code ID ${shortOf(await codeIdOf(code(3)))}`)
  await press('Versions')
  expect(said()).toHaveLength(3)
})

describe('below the message of a version', () => {
  const below = async (eventId: string, over: Partial<Message> = {}) => {
    await act(async () => root.render(null))
    await draw(<InMessage message={{id: '1', kind: 'm.notice', roomId: GARDEN, eventId, body: 'Shared', sentAt: 1, ...over} as Message} />)
    return page.textContent
  }

  it('says that the chat has another one now, and leads there', async () => {
    extensions.follow(GARDEN, list)
    expect(await below('$1')).toBe('This chat has another version now.Take a look')
    expect(page.querySelector('a')!.getAttribute('href')).toBe(panelHref(GARDEN, 'extensions'))
    await turnOn(3)
    await settle()
    expect(page.textContent).toBe('This chat has another version now. You have that one.Open')
    await act(async () => extensions.turnOff(GARDEN, one('$3')))
    await settle()
    expect(page.textContent).toBe('This chat has another version now.Open')
  })

  it('has the same card below the one that the chat has as any other message, and nothing below other messages, and once the chat has none', async () => {
    expect([await below('$3'), page.querySelector('a')!.getAttribute('href'), await below('$other')]).toEqual(['“Seeds”It’s in Garden club, but not on for you.Take a look', panelHref(GARDEN, 'extensions'), ''])
    await act(async () => extensions.turnOn(GARDEN, one('$3'), code(3)))
    expect(await below('$3')).toBe('“Seeds”You have this version.Open')
    putBy.mockClear()
    expect([await below('$1', {kind: 'm.text'}), putBy.mock.calls]).toEqual(['', []])
    list = []
    expect(await below('$1')).toBe('')
  })

  it('waits with one that has just been sent, because the chat hears only after it that it’s the newest', async () => {
    expect(await below('$4', {sentAt: Date.now()})).toBe('')
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    await act(async () => root.render(null))
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><InMessage message={{id: '1', kind: 'm.notice', roomId: GARDEN, eventId: '$4', body: 'Shared', sentAt: Date.now()} as Message} /></AppProvider>))
    await act(() => vi.advanceTimersByTimeAsync(4000))
    expect(page.textContent).toBe('')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(page.textContent).toContain('This chat has another version now.')
  })
})
