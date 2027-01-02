import {act, useEffect} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider, useSheets} from '@/app/context'
import {messageExtrasFacet, panelsFacet, screensFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {ExtensionAbout, ExtensionPicture, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {pictureOf} from '@/chat/extensionPictures.testing'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {readClaims} from '../../../shared/extension'
import {extensionsFeature} from './index'
import {findPictures} from './usePictures'

const runtime = resolveFacetRuntimeSync(extensionsFeature)
const InMessage = runtime.read(messageExtrasFacet).find(({id}) => id === 'extension-in-message')!.Component
const Page = runtime.read(screensFacet)[0].Component
const Panel = runtime.read(panelsFacet)[0].Component
const CODE = '/** @name Quiet */\nexport default () => []\n// End\n'
const NEWER = CODE.replace('[]', '[0]')
const ROOM = '!g:x'

let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
/** Those of the message on the screen, and what the server has lost. */
let inMessage: readonly ExtensionPicture[]
let lost: readonly string[]
/** What's near the screen. */
let isNear: boolean
/** Messages of the conversation with its versions, by their ids. */
let versions: Record<string, Partial<ExtensionAbout> & {source: string}>
let seeds: ExtensionPicture
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)))
const until = (isSo: () => void) => vi.waitFor(async () => {
  await settle()
  isSo()
})
const button = (name: string) => [...page.querySelectorAll('button')].find(one => (one.getAttribute('aria-label') ?? one.textContent) === name)!
const press = async (name: string) => {
  passTime(SECOND_TAP_MS)
  await until(() => expect(button(name)?.disabled, name).toBe(false))
  await act(async () => button(name).click())
  await settle()
}
const room = {id: ROOM, name: 'Garden club', encrypted: true, invited: false, lastActivity: 1, unread: 0, preview: '', picture: null}
const put = vi.fn(async (..._: unknown[]) => ({id: 'x', eventId: '$new', addedBy: '@me:x', version: 'new'})) // eslint-disable-line @typescript-eslint/no-unused-vars
const sendText = vi.fn(async (..._: unknown[]) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const send = vi.fn(async (..._: unknown[]) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const load = vi.fn(async ({hash}: ExtensionPicture) => {
  if (lost.includes(hash)) throw new Error('The server doesn’t have it')
  return new Blob(['x'], {type: 'image/png'})
})
const codeOf = async (eventId: string) => {
  const {source, ...about} = versions[eventId]
  return {source, name: readClaims(source).name, hash: await hashOf(source), size: 9, writtenBy: 'Ann', writer: {id: '@ann:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null, version: eventId, after: null, afterId: null, isAsWritten: true, ...about}
}
const chat = standIn({
  rooms: () => [room], room: () => room, sendText, ownExtensions: {list: () => null}, people: {inRoom: async () => []},
  identities: {of: () => ({trust: 'verified', unconfirmed: []}), look: async () => ({trust: 'verified', unconfirmed: []})},
  roomExtensions: {list: () => LIST, current: async () => [], mayChange: async () => true, forEveryone: async () => ({isOn: false, mayDecide: false}), put, load: (_, {eventId}) => codeOf(eventId), look: (_, {eventId}) => codeOf(eventId)},
  extensionPictures: {in: async () => inMessage, load, send, copy: async (pictures, roomId, {onLeftOut} = {}) => pictures.flatMap(picture => (lost.includes(picture.hash) ? (onLeftOut?.('lost'), []) : [{...picture, url: `mxc://copy/${roomId.slice(1, 2)}`, file: undefined}]))},
})
const LIST = [{id: 'x', eventId: '$3', addedBy: '@ann:x'}]
/** What's said beside everything else. */
let said: string | undefined
const Said = () => {
  const sheets = useSheets()
  useEffect(() => sheets.subscribe(() => { said = sheets.missed()?.words }), [sheets])
  return null
}
const draw = async (what: React.ReactNode) => {
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}>{what}<Said /></AppProvider>))
  await settle()
}
const message = (code = CODE, over: Partial<Message> = {}) => ({id: code, eventId: `$${code}`, roomId: ROOM, kind: 'm.text', senderId: '@claude:x', senderName: 'Claude', mine: false, trustIssue: null, sentAt: 1, edited: false, body: `\`\`\`\n${code}\`\`\``, ...over}) as Message
const shown = () => [...page.querySelectorAll<HTMLElement>('.extension-pictures')]
const drawn = () => [...page.querySelectorAll('.extension-pictures img')].map(img => img.getAttribute('alt'))
const addFrom = async (code: string, label: string) => {
  await draw(<InMessage message={message(code)} />)
  await press(label)
  await draw(<Page argument={null} />)
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  keepCodeHere()
  stopClock()
  localStorage.clear()
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  ;[isNear, said] = [true, undefined]
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private readonly tell: (seen: {isIntersecting: boolean}[]) => void) {}
    observe() { this.tell([{isIntersecting: isNear}]) }
    disconnect() {}
  })
  seeds = await pictureOf(new Uint8Array([1]), undefined, {caption: 'Seeds in a row'})
  ;[inMessage, lost, versions] = [[seeds, await pictureOf(new Uint8Array([2]))], [], {}]
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})})
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  page.remove()
  location.hash = ''
  history.replaceState({}, '')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('pictures from the author', () => {
  it('are on the message’s card, on the page for adding it, and with the one that somebody has then', async () => {
    await draw(<InMessage message={message()} />)
    expect([shown()[0].dataset.small, drawn()]).toEqual(['true', ['Seeds in a row', 'Picture 2 of 2 from the author']])
    await addFrom(CODE, 'Look at this extension')
    expect(shown()).toHaveLength(1)
    expect(shown()[0].textContent).toBe('Pictures from the authorSeeds in a row')
    await press('Turn on')
    await until(() => expect(page.textContent).toContain('Turn off'))
    expect(await extensions.own.pictures(extensions.own.list()[0])).toEqual(inMessage)
    expect(drawn()).toEqual(['Seeds in a row', 'Picture 2 of 2 from the author'])
  })

  it('stay with a version that has none, which says so before and after it’s added', async () => {
    await addFrom(CODE, 'Look at this extension')
    await press('Turn on')
    inMessage = []
    await addFrom(NEWER, 'Update “Quiet”')
    await until(() => expect(shown()[0]?.textContent).toBe('Pictures from the author From an earlier versionSeeds in a row'))
    await press('Update')
    await until(() => expect(page.textContent).toContain('Turn off'))
    expect(shown()[0].textContent).toContain('From an earlier version')
  })

  it('aren’t those of the one before if this one is from somebody else', async () => {
    await addFrom(CODE, 'Look at this extension')
    await press('Turn on')
    inMessage = []
    await draw(<InMessage message={message(NEWER, {senderId: '@eve:x', senderName: 'Eve'})} />)
    await press('Look at this extension')
    await draw(<Page argument={null} />)
    await until(() => expect(page.textContent).toContain('This replaces the version you have'))
    expect(page.querySelector('.to-read .extension-pictures')).toBeNull()
  })

  it('are of an earlier version once somebody has changed the code themselves', async () => {
    await addFrom(CODE, 'Look at this extension')
    await press('Edit the code')
    await act(async () => {
      const field = page.querySelector('textarea')!
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, CODE.replace('[]', '[1]'))
      field.dispatchEvent(new Event('input', {bubbles: true}))
    })
    await press('Next')
    expect(shown()[0].textContent).toContain('From an earlier version')
    await press('Turn on')
    await until(() => expect(extensions.own.list()).toHaveLength(1))
    expect((await extensions.own.pictures(extensions.own.list()[0])).map(({isEarlier}) => isEarlier)).toEqual([true, true])
  })

  it('open large with a tap, and one that’s lost says so in its place, without keeping anything else away', async () => {
    lost = [inMessage[1].hash]
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    await addFrom(CODE, 'Look at this extension')
    await until(() => expect(shown()[0].textContent).toContain('This picture couldn’t be loaded.'))
    expect([drawn(), button('Turn on').disabled]).toEqual([['Seeds in a row'], false])
    await press('Seeds in a row')
    expect(page.querySelector('dialog img')!.getAttribute('src')).toBe('blob:x')
  })

  it('aren’t asked for or fetched before they’re near the screen', async () => {
    const asked = vi.spyOn(chat.extensionPictures, 'in')
    isNear = false
    await draw(<InMessage message={message()} />)
    expect(asked).not.toHaveBeenCalled()
    await press('Look at this extension') // that asks
    await draw(<Page argument={null} />)
    expect(shown()).toHaveLength(1)
    expect(load).not.toHaveBeenCalled()
  })

  it('don’t take anybody back who has gone elsewhere while they were asked for', async () => {
    let answer = (_: readonly ExtensionPicture[]) => {} // eslint-disable-line @typescript-eslint/no-unused-vars
    vi.spyOn(chat.extensionPictures, 'in').mockReturnValue(new Promise(resolve => { answer = resolve }))
    await draw(<InMessage message={message()} />)
    passTime(SECOND_TAP_MS)
    await act(async () => button('Look at this extension').click())
    location.hash = '#/elsewhere'
    await act(async () => answer(inMessage))
    await settle()
    expect(location.hash).toBe('#/elsewhere')
  })

  it('are nobody’s loss if the server doesn’t say which there are', async () => {
    vi.spyOn(chat.extensionPictures, 'in').mockRejectedValue(new Error('offline'))
    await addFrom(CODE, 'Look at this extension')
    expect([shown(), button('Turn on').disabled]).toEqual([[], false])
  })
})

describe('pictures of a conversation’s extension', () => {
  const look = (eventId: string) => codeOf(eventId)

  it('are on its page, from the version before if this one has none', async () => {
    versions = {$3: {source: CODE, after: '$2', afterId: '$2'}, $2: {source: NEWER, pictures: [seeds]}}
    await draw(<Panel roomId={ROOM} argument={null} onClose={() => {}} />)
    await until(() => expect(shown()[0]?.textContent).toBe('Pictures from the author From an earlier versionSeeds in a row'))
    versions.$3 = {source: CODE, pictures: [seeds], version: 'another'}
    await draw(null)
    await draw(<Panel roomId={ROOM} argument={null} onClose={() => {}} />)
    await until(() => expect(shown()[0]?.textContent).toBe('Pictures from the authorSeeds in a row'))
  })

  it('are with the person’s own, too, once they’ve turned it on there', async () => {
    await addFrom(CODE, 'Look at this extension')
    await press('Turn on')
    const shared = await pictureOf(new Uint8Array([3]), undefined, {caption: 'Leaves'})
    versions = {$3: {source: NEWER, pictures: [shared]}}
    await draw(<Panel roomId={ROOM} argument={null} onClose={() => {}} />)
    await until(() => expect(drawn()).toEqual(['Leaves']))
    await press('Use this version')
    await until(() => expect(page.textContent).toContain('Turn off'))
    expect(await extensions.own.pictures(extensions.own.list()[0])).toEqual([shared])
  })

  it('go along when somebody wants it everywhere, but not with code that the server has changed since', async () => {
    versions = {$3: {source: CODE, pictures: [seeds]}}
    await draw(<Panel roomId={ROOM} argument={null} onClose={() => {}} />)
    await until(() => expect(drawn()).toEqual(['Seeds in a row']))
    await press('Turn on')
    await press('Use it everywhere')
    await draw(<Page argument={null} />)
    await until(() => expect(drawn()).toEqual(['Seeds in a row']))
    versions = {$3: {source: NEWER, pictures: [seeds], version: 'another'}}
    await draw(null)
    await draw(<Panel roomId={ROOM} argument={null} onClose={() => {}} />)
    await until(() => expect(page.textContent).toContain('The server now gives other code'))
    expect(shown()).toEqual([])
  })

  it('come only from versions by the same person that the later ones name, and from a few at most', async () => {
    const chain = (n: number, last: object) => Object.fromEntries(Array.from({length: n + 1}, (_, i) => [`$${i}`, {source: CODE, ...(i < n ? {after: `$${i + 1}`, afterId: `$${i + 1}`} : last)}]))
    versions = chain(3, {pictures: [seeds]})
    expect(await findPictures(look, await look('$0'))).toEqual([{...seeds, isEarlier: true}])
    versions = chain(4, {pictures: [seeds]})
    expect(await findPictures(look, await look('$0'))).toEqual([])
    versions = {$0: {source: CODE, after: 'the real one', afterId: '$1'}, $1: {source: CODE, pictures: [seeds]}}
    expect(await findPictures(look, await look('$0'))).toEqual([])
    const by = (id: string, mine = false) => ({$0: {source: CODE, after: '$1', afterId: '$1', writer: {id, mine}}, $1: {source: CODE, pictures: [seeds]}})
    versions = by('@eve:x')
    expect(await findPictures(look, await look('$0'))).toEqual([])
    versions = by('@me:x', true)
    expect(await findPictures(look, await look('$0')), 'but with one’s own').toHaveLength(1)
  })
})

/** In “Your extensions”, each is one line until it's pressed. */
const unfold = async () => {
  await until(() => expect(page.querySelector('.extension-line')).toBeTruthy())
  passTime(SECOND_TAP_MS)
  for (const line of page.querySelectorAll<HTMLButtonElement>('.extension-line[aria-expanded=false]')) await act(async () => line.click())
  await settle()
}

describe('sharing', () => {
  const turnOn = async () => {
    await addFrom(CODE, 'Look at this extension')
    await press('Turn on')
    await unfold()
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
  }
  const pickRoom = () => act(async () => [...page.querySelectorAll('dialog button')].find(({textContent}) => textContent!.includes('Garden club'))!.dispatchEvent(new MouseEvent('click', {bubbles: true})))
  const begin = async (way: string) => {
    await press(way)
    passTime(SECOND_TAP_MS)
    await pickRoom()
    await settle()
  }
  const tick = async (input: HTMLInputElement) => {
    passTime(SECOND_TAP_MS)
    await act(async () => input.click())
    await settle()
  }
  const box = () => page.querySelector<HTMLInputElement>('.send-pictures input')!

  it('a copy sends the pictures again for that conversation, without those that are lost', async () => {
    await turnOn()
    lost = [inMessage[1].hash]
    await begin('Send a copy')
    expect(box().checked).toBe(true)
    await press('Send')
    expect(send.mock.calls).toEqual([[ROOM, expect.stringContaining(CODE), [{...seeds, url: 'mxc://copy/g'}], expect.anything()]])
    expect(said).toBe('Sent without one of its pictures: achat couldn’t get or upload it.')
    expect(sendText).not.toHaveBeenCalled()
  })

  it('a copy is an ordinary text if they stay here, or none of them can be had', async () => {
    await turnOn()
    await begin('Send a copy')
    await tick(box())
    await press('Send')
    lost = inMessage.map(({hash}) => hash)
    await draw(null)
    await draw(<Page argument={null} />)
    await unfold()
    await begin('Send a copy')
    await press('Send')
    expect([sendText.mock.calls.length, send.mock.calls.length]).toEqual([2, 0])
  })

  it('one’s own with a chat shows them before anything is sent', async () => {
    await turnOn()
    await press('Change')
    passTime(SECOND_TAP_MS)
    await act(async () => [...page.querySelectorAll<HTMLElement>('dialog button')].find(({textContent}) => textContent?.startsWith('Everyone in a chat'))!.click())
    passTime(SECOND_TAP_MS)
    await pickRoom()
    await until(() => expect([...page.querySelectorAll('dialog .extension-pictures img')].map(img => img.getAttribute('alt'))).toEqual(['Seeds in a row', 'Picture 2 of 2 from the author']))
  })

  it.each([[true, [{url: 'mxc://copy/g'}, {url: 'mxc://copy/g'}]], [false, undefined]])('with a conversation takes them along only if that’s ticked: %s', async (isTicked, pictures) => {
    await addFrom(CODE, 'Look at this extension')
    await tick([...page.querySelectorAll('label')].find(({textContent}) => textContent?.startsWith('Everyone in a chat'))!.querySelector('input')!)
    await until(() => expect(box()).toBeTruthy())
    if (!isTicked) await tick(box())
    await press('Share')
    await until(() => expect(extensions.own.whole()).toHaveLength(1))
    expect(await extensions.own.pictures({hash: extensions.own.whole()[0].hash, at: ''}), 'theirs are the ones they saw, either way').toEqual(inMessage)
    const [[, code]] = put.mock.calls as unknown as [[string, {pictures?: unknown}]]
    if (pictures) expect(code.pictures).toMatchObject(pictures)
    else expect(code).not.toHaveProperty('pictures')
  })
})
