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
import {CodeId} from './ShowCodeId'
import {codeIdOf, shortOf} from './codeId'
import {extensionsFeature} from './index'
import {Versions} from './VersionList'
import * as texts from './texts'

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
let isSettled: boolean
let isEncrypted: boolean
let version: number
const listeners = new Set<() => void>()
const load = async (_: string, {eventId}: {eventId: string}) => {
  const message = messages[eventId]
  if (!message) throw new Error('achat can’t read its code.')
  const source = message.source!
  return {name: readClaims(source).name, hash: await hashOf(source), size: source.length, writtenBy: 'June', writer: {id: '@june:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null, isAsWritten: true, after: null, afterId: null, version: '', ...message} as ExtensionCode
}
const look = vi.fn(async (roomId: string, extension: RoomExtension) => {
  const {source, ...about} = await load(roomId, extension)
  return extension.eventId in files ? about : {...about, source}
})
/** What the server says that the chats have which aren't open. */
const ask = vi.fn(async () => [one('$1')])
const putBy = vi.fn(async ({eventId}: Pick<Message, 'eventId'>) => (eventId === '$other' ? null : 'seeds'))
const chat = standIn({
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  version: () => version, room: (id: string) => ({id, name: 'Garden club', encrypted: isEncrypted}),
  rooms: () => [{id: GARDEN, name: 'Garden club', invited: false}, {id: BALCONY, name: 'Balcony', invited: false}],
  drafts: createDevice().reopen(), identities: {of: () => null, look: async () => ({trust: 'none', unconfirmed: []})}, people: {inRoom: async () => []},
  ownExtensions: {list: () => undefined},
  roomExtensions: {
    list: (roomId: string) => (roomId === GARDEN ? list : []), mayChange: async () => false, forEveryone: async () => ({isOn: false, mayDecide: false}), ask, putBy, look,
    isSettled: () => isSettled, load: async (roomId: string, extension: RoomExtension, {most}: Fetching = {}) => {
      const size = files[extension.eventId]
      if (size !== undefined && most !== undefined && size > most) throw new Larger(size)
      if (size !== undefined) fetched.push(extension.eventId)
      return load(roomId, extension)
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
const days = () => [...page.querySelectorAll('.versions > li > .choices > b')].map(({textContent}) => textContent)
/** Shows or hides the one from then. */
const pressOne = async (day: string) => {
  const line = [...page.querySelectorAll('.versions > li > .choices')].find(each => each.querySelector('b')!.textContent === day)!
  await act(async () => line.querySelector('button')!.click())
  await settle()
}
/** The list, from the version in that message. */
const open = async (eventId: string) => {
  await act(async () => root.render(null))
  await draw(<Versions roomId={GARDEN} extension={one(eventId)} />)
  await press(texts.versions)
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
  ;[files, fetched, list, isSettled, isEncrypted] = [{}, [], [one('$3')], true, true]
  for (const each of [putBy, ask, look]) each.mockClear()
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
    expect(said()).toEqual(await Promise.all([3, 2, 1].map(async n => `${texts.sentBy} June @june:x. ${texts.codeId} ${shortOf(await codeIdOf(code(n)))}`)))
    expect(page.textContent).toContain(texts.isFirst)
    await press(texts.versions)
    expect(said()).toEqual([])
  })

  it('says of the chat’s own who put it there, and not of those before', async () => {
    for (const n of [2, 3]) messages[`$${n}`] = made(n, {addedBy: 'Robin'})
    await open('$3')
    expect(said().map(words => words.includes(texts.accordingToServer('Robin')))).toEqual([true, false, false])
  })

  it('shows ten, and more once somebody wants them', async () => {
    messages = Object.fromEntries(Array.from({length: 12}, (_, i) => [`$${i + 1}`, made(i + 1)]))
    await open('$12')
    expect([said().length, page.textContent!.includes(texts.isFirst)]).toEqual([10, false])
    await press(texts.showMore)
    expect([said().length, button(texts.showMore), page.textContent!.includes(texts.isFirst)]).toEqual([12, undefined, true])
  })

  it('knows that the tenth is the first without being asked', async () => {
    messages = Object.fromEntries(Array.from({length: 10}, (_, i) => [`$${i + 1}`, made(i + 1)]))
    await open('$10')
    expect([said().length, button(texts.showMore), page.textContent!.includes(texts.isFirst)]).toEqual([10, undefined, true])
  })

  it.each<[string, () => void, number]>([
    ['a message that has another version by now', () => { messages.$2 = made(2, {version: 'swapped'}) }, 1],
    ['one that names a version, but no message', () => { messages.$2 = made(2, {afterId: null}) }, 2],
    ['one that doesn’t say that it’s the first', () => { messages.$1 = made(1, {isFirst: undefined}) }, 3],
  ])('ends with what’s true at %s', async (_, given, shown) => {
    given()
    await open('$3')
    expect(said()).toHaveLength(shown)
    expect(page.textContent).toContain(texts.cannotFindBefore)
    expect(page.textContent).not.toContain(texts.isFirst)
    expect(button(texts.tryAgain)).toBeUndefined()
  })

  it('ends at one that can’t be read, and goes on from there once it can', async () => {
    delete messages.$2
    await open('$3')
    expect([said().length, page.textContent!.includes(texts.cannotFindBefore)]).toEqual([1, true])
    messages.$2 = made(2)
    await press(texts.tryAgain)
    expect([said().length, page.textContent!.includes(texts.isFirst)]).toEqual([3, true])
    delete messages.$3
    await open('$3')
    expect(page.textContent).toContain(texts.cannotReadNow)
  })

  it('doesn’t run away with a chain that goes in a circle', async () => {
    messages.$2 = made(2, {after: 'v3', afterId: '$3'})
    await open('$3')
    expect([said().length, button(texts.showMore) !== undefined]).toEqual([10, true])
  })

  it('says which one the person has, also as their own or off, and what they had before as far as it knows', async () => {
    const have = () => said().map(words => [`${texts.youHaveThisOne} ${texts.itIsOff}`, texts.youHaveThisOne, texts.youHadThisOne].find(each => words.includes(each)) ?? null)
    await turnOn(2)
    await turnOn(1, BALCONY) // which the page says beside the code
    await open('$3')
    expect(have()).toEqual([null, texts.youHaveThisOne, null])
    await act(async () => extensions.turnOff(GARDEN, one('$2')))
    await settle()
    expect(have()).toEqual([null, `${texts.youHaveThisOne} ${texts.itIsOff}`, null])
    await act(async () => extensions.own.put({name: 'Seeds', source: code(1), rooms: null}, 'mine'))
    await act(async () => extensions.own.put({name: 'Seeds', source: `${code(3)}\n// End\n`, rooms: null}, 'mine'))
    await settle()
    expect(have(), 'the last line is only from sending').toEqual([texts.youHaveThisOne, `${texts.youHaveThisOne} ${texts.itIsOff}`, texts.youHadThisOne])
  })

  it('doesn’t pass on that one is the first if they have or had one here that it doesn’t lead to', async () => {
    const end = () => page.querySelector('.versions ~ p')!.textContent
    const [first, other] = [texts.isFirst, texts.yoursIsNotInList]
    await turnOn(1)
    await open('$3')
    expect(end()).toBe(first)
    messages.$3 = made(3, {after: null, afterId: null, isFirst: true})
    await open('$3')
    expect(end()).toBe(other)
    await turnOn(3)
    await open('$3')
    expect(end()).toBe(first)
    const [now] = extensions.own.whole()
    const whole = vi.spyOn(extensions.own, 'whole').mockReturnValue([{...now, came: [{version: 'v2', eventId: '', nth: 1, told: true, hash: '', by: '', name: ''}]}])
    await open('$3')
    expect(end(), 'one came without asking').toBe(other)
    whole.mockRestore()
    vi.spyOn(extensions.own, 'previous').mockReturnValue({hash: await hashOf(code(1)), from: null, wasOff: false})
    await open('$3')
    expect(end(), 'they had one before').toBe(other)
  })

  it('knows one that was removed and added again by its name', async () => {
    messages.$3 = made(3, {after: null, afterId: null, isFirst: true})
    await act(async () => extensions.turnOn(GARDEN, {...one('$2'), id: 'before'}, code(2)))
    await open('$3')
    expect(page.textContent).toContain(texts.yoursIsNotInList)
    expect(page.textContent).not.toContain(texts.isFirst)
  })

  it('says on the line what’s in doubt about who sent it, and above it that the server could have made all of them', async () => {
    messages.$3 = made(3, {trustIssue: {text: 'This wasn’t encrypted', level: 'warning'}})
    messages.$2 = made(2, {writtenBy: '@june:x'})
    await open('$3')
    expect(said()[0]).toContain(`${texts.sentBy} June @june:x. This wasn’t encrypted. ${texts.codeId}`)
    expect(said()[1], 'somebody without a name').toContain(`${texts.sentBy} @june:x. ${texts.codeId}`)
    expect(page.textContent).not.toContain(texts.notEncryptedSoUnsureOfAll)
    ;[isEncrypted, version] = [false, 1]
    await open('$3')
    expect(page.querySelector('.choices + p')!.textContent).toBe(texts.notEncryptedSoUnsureOfAll)
  })

  it('takes a time that no calendar has for none', async () => {
    messages.$3 = made(3, {sentAt: 1e20})
    await open('$3')
    expect(days()).toEqual([texts.unknownDay, dayOf(2), dayOf(1)])
  })

  it('asks once for each message, also if the code is a file, and for no more once it’s closed', async () => {
    files = {$2: 300_000}
    await open('$3')
    expect(look.mock.calls.map(([, {eventId}]) => eventId)).toEqual(['$3', '$2', '$1'])
    look.mockClear()
    let answer = () => {}
    look.mockImplementationOnce(async (...asked) => {
      await new Promise<void>(resolve => { answer = resolve })
      return load(...asked)
    })
    await open('$3')
    await press(texts.versions)
    answer()
    await settle()
    expect(look).toHaveBeenCalledOnce()
  })

  it('says that they had one that came without asking', async () => {
    await turnOn(3)
    const [now] = extensions.own.whole()
    vi.spyOn(extensions.own, 'whole').mockReturnValue([{...now, came: [{version: 'v2', eventId: '', nth: 1, told: true, hash: '', by: '', name: ''}]}])
    await open('$3')
    expect(said().map(words => words.includes(texts.youHadThisOne))).toEqual([false, true, false])
  })
})

describe('one of them', () => {
  const figures = () => [...page.querySelectorAll('.version figcaption')].map(({textContent}) => textContent!)

  it('shows what its author says, what changed, and all of its code, folded, and nothing to turn it on', async () => {
    await open('$3')
    await pressOne(dayOf(2))
    const shown = page.querySelector('.version')!
    expect(shown.querySelector('.claim')!.textContent).toBe(`${texts.authorSays}Counts 2 seeds`)
    expect(figures()).toEqual([texts.authorSays, `${texts.changedSince(texts.versionBefore)} ${texts.addedAndRemoved(texts.lines(2), '2')}`, expect.stringContaining(`${texts.code}, ${texts.lines(3)}`)])
    expect([...shown.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual([texts.showCode, texts.showAll])
    await press(texts.showCode)
    expect(shown.querySelector('figure:not(.changes) pre')!.textContent).toBe(code(2))
  })

  it('says nothing of changes in the first one, and that there are none in the same code', async () => {
    messages.$2 = made(2, {source: `${code(1)}\n// End\n`})
    await open('$3')
    await pressOne(dayOf(1))
    expect(figures()).toEqual([texts.authorSays, expect.stringContaining(`${texts.code}, `)])
    for (const words of [texts.changedSince(texts.versionBefore), texts.sameCodeAsBefore, texts.cannotCompare, texts.notCompared]) expect(page.textContent).not.toContain(words)
    await pressOne(dayOf(1))
    await pressOne(dayOf(2))
    expect(page.textContent).toContain(texts.sameCodeAsBefore)
  })

  it('says so if it can’t be compared, or if somebody else could have written it', async () => {
    messages.$3 = made(3, {trustIssue: {text: 'This wasn’t encrypted', level: 'warning'}})
    delete messages.$2
    await open('$3')
    await pressOne(dayOf(3))
    expect(page.textContent).toContain(texts.cannotCompare)
    expect(page.querySelector('.version .error')!.textContent).toBe(`This wasn’t encrypted. ${texts.maybeSomebodyElse}`)
    expect(figures().at(-1)!.startsWith(texts.code)).toBe(true)
  })

  it('isn’t shown with other code than the one in the list', async () => {
    files = {$3: 300_000}
    await open('$3')
    messages.$3 = made(3, {version: 'swapped', source: code('bad')})
    await pressOne(dayOf(3))
    expect(page.textContent).toContain(texts.serverGivesOther)
    expect(page.querySelector('.version figure')).toBeNull()
  })

  it('fetches a file only once it’s opened, and a large one only if somebody wants that', async () => {
    files = {$2: 300_000, $3: LARGE + 1, $1: LARGE + 1}
    await open('$3')
    expect([said().length, fetched, page.textContent!.includes(texts.codeId)]).toEqual([3, [], false])
    await pressOne(dayOf(3))
    expect([fetched, page.textContent!.includes(`Its code is 5 MB. ${texts.download}`)]).toEqual([[], true])
    look.mockClear()
    await press(texts.download)
    expect([fetched, page.querySelector('.changes') !== null]).toEqual([['$3', '$2'], true])
    expect(look, 'the list has the one before').not.toHaveBeenCalled()
    await pressOne(dayOf(3))
    fetched = []
    await pressOne(dayOf(2))
    expect(fetched).toEqual(['$2'])
    expect(page.textContent).toContain(`${texts.notCompared} Its code is 5 MB. ${texts.download}`)
    await press(texts.download)
    expect([fetched, page.querySelector('.changes') !== null]).toEqual([['$2', '$1'], true])
  })

  it('needs no file for code that’s on this device', async () => {
    files = {$3: 300_000, $2: 300_000}
    await turnOn(3)
    await open('$3')
    expect(said().map(words => words.includes(texts.codeId))).toEqual([true, false, true])
    await pressOne(dayOf(3))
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
    expect([page.querySelector('code')!.textContent, button(texts.showAll)!.disabled], 'it takes its room already').toEqual(['…', true])
    counted()
    await settle()
    const id = await codeIdOf(code(1))
    expect(page.textContent).toBe(`${texts.codeId} ${shortOf(id)} ${texts.showAll}${texts.codeIdMeans}`)
    await press(texts.showAll)
    expect(page.querySelector('code')!.textContent!.replaceAll(' ', '')).toBe(id.toUpperCase())
    await press(texts.showLess)
    expect(page.querySelector('code')!.textContent).toBe(shortOf(id))
  })

  const shown = async (n: number) => {
    await draw(<CodeId source={code(n)} here={{roomId: GARDEN, extension: one('$3')}} />)
    return [...page.querySelectorAll('.code-id > p')].slice(2).map(({textContent}) => textContent)
  }
  it('says where else the same code is, once the server has said that this chat still has it, and if theirs here is other code', async () => {
    await turnOn(1, BALCONY)
    await turnOn(1, '!left:x') // a chat that they aren't in any more
    await turnOn(2)
    expect(await shown(1), 'nobody knows yet').toEqual([texts.notYourCode])
    onTestFinished(extensions.connect(chat))
    await settle()
    expect([await shown(1), await shown(2), await shown(3)]).toEqual([[texts.sameCodeAsIn('Balcony'), texts.notYourCode], [], [texts.notYourCode]])
  })

  it('doesn’t name a chat that has another version by now', async () => {
    ask.mockResolvedValueOnce([one('$9')])
    await turnOn(1, BALCONY)
    onTestFinished(extensions.connect(chat))
    expect([await shown(1), ask.mock.calls.length]).toEqual([[], 1])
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
  expect(page.textContent).toContain(`${texts.codeId} ${shortOf(await codeIdOf(code(3)))}`)
  await press(texts.versions)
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
    expect(await below('$1')).toBe(`${texts.chatUsesAnother}${texts.takeALook}`)
    expect(page.querySelector('a')!.getAttribute('href')).toBe(panelHref(GARDEN, 'extensions'))
    await turnOn(3)
    await settle()
    expect(page.textContent).toBe(`${texts.chatUsesAnother} ${texts.youHaveThatOne}${texts.open}`)
    await act(async () => extensions.turnOff(GARDEN, one('$3')))
    await settle()
    expect(page.textContent).toBe(`${texts.chatUsesAnother}${texts.open}`)
  })

  const tell = () => act(async () => {
    version++
    listeners.forEach(listener => listener())
  })
  it('says nothing until it’s settled what the chat has, and then leaves what it said while that’s in doubt again', async () => {
    ;[isSettled, list] = [false, [one('$2')]]
    expect(await below('$3')).toBe('')
    ;[isSettled, list] = [true, [one('$3')]]
    await tell()
    await settle()
    expect(page.textContent).not.toContain(texts.chatUsesAnother)
    expect(await below('$2')).toContain(texts.chatUsesAnother)
    ;[isSettled, list] = [false, []]
    await tell()
    await settle()
    expect(page.textContent).toContain(texts.chatUsesAnother)
    isSettled = true
    await tell()
    await settle()
    expect(page.textContent).toBe('')
  })

  it('asks which extension it’s about only if the chat has any, and another message', async () => {
    await below('$3')
    list = []
    await below('$1')
    expect(putBy).not.toHaveBeenCalled()
  })

  it('moves nothing during a tap', async () => {
    isSettled = false
    await below('$1')
    await act(async () => window.dispatchEvent(new Event('pointerdown')))
    isSettled = true
    await tell()
    await settle()
    expect(page.textContent).toBe('')
    await act(async () => window.dispatchEvent(new Event('pointercancel')))
    expect(page.textContent).toContain(texts.chatUsesAnother)
  })

  it('has the same card below the one that the chat has as any other message, and nothing below other messages, and once the chat has none', async () => {
    expect([await below('$3'), page.querySelector('a')!.getAttribute('href'), await below('$other')]).toEqual([`“Seeds”${texts.isInAChat('Garden club')}${texts.takeALook}`, panelHref(GARDEN, 'extensions'), ''])
    await act(async () => extensions.turnOn(GARDEN, one('$3'), code(3)))
    expect(await below('$3')).toBe(`“Seeds”${texts.youHaveIt.on}${texts.open}`)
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
    expect(page.textContent).toContain(texts.chatUsesAnother)
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    list = [...list] // so that it's drawn again
    await tell()
    expect(page.textContent, 'it doesn’t go and come back once the message is older').toContain(texts.chatUsesAnother)
  })
})
