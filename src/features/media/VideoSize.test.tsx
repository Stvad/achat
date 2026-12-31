import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {SECOND_TAP_MS} from '@/app/settled'
import {startTapping} from '@/app/settled.testing'
import type {OutgoingAttachment} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Attach} from './Attach'
import {readVideoSize} from './smaller/setting'
import {Stuck} from './smaller/safari'
import {smaller} from './smaller/smaller'
import {stagingOf} from './staging'
import {Behind, VideoSetting} from './VideoSize'

const MB = 1_000_000
let page: HTMLElement
let root: Root
let seconds = 20
let isKept: () => Promise<boolean>
let send: (roomId: string, attachment: OutgoingAttachment) => Promise<void>
let hand: ReturnType<typeof startTapping>
const tap = async (what: Element) => {
  await hand.pass(SECOND_TAP_MS)
  await hand.tap(what)
}
let make: {resolve: (file: File) => void; reject: (error: Error) => void}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  seconds = 20
  hand = startTapping()
  isKept = async () => false
  send = () => new Promise(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(smaller, 'takes').mockReturnValue(true)
  vi.spyOn(smaller, 'look').mockImplementation(async ({size}) => ({width: 1920, height: 1080, picturesPerSecond: 30, seconds, size, soundBitsPerSecond: 0, saysPlace: false}))
  vi.spyOn(smaller, 'make').mockImplementation((_file, _plan, _source, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('stopped')))
    make = {resolve, reject}
  }))
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const open = async (size: number) => {
  const chat = standIn({
    roomSettings: {mentionsEveryone: () => false}, people: {inRoom: async () => []},
    attachments: {limit: async () => 100 * MB, refusal: async file => (file.size > 100 * MB ? `${file.name} is too large.` : null), location: {look: async () => 'none' as const, isKept: () => isKept()}, send: (...sent) => send(...sent)},
  })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Attach roomId="!r" /><Behind roomId="!r" /></AppProvider>))
  await act(async () => void stagingOf(chat).add('!r', [Object.defineProperty(new File(['x'], 'walk.mov'), 'size', {value: size})]))
  return stagingOf(chat)
}
const dialog = () => page.querySelector('dialog')!
const line = () => dialog().querySelector<HTMLElement>('.size-choice')
/** Opens the list, and closes it. */
const sizes = async () => {
  await tap(line()!)
  const found = [...sheet()!.querySelectorAll('button')].map(button => [button.textContent, button.getAttribute('aria-pressed') === 'true', button.disabled])
  await act(async () => sheet()!.close())
  return found
}
const sheet = () => page.querySelector<HTMLDialogElement>('dialog dialog')
const press = (name: string) => tap([...page.querySelectorAll('button')].find(button => [button.textContent, button.getAttribute('aria-label')].includes(name))!)
const paragraphs = () => [...dialog().querySelectorAll('p')].map(({textContent}) => textContent)

it('shows what each size comes to, and how far it is', async () => {
  await open(40 * MB)
  expect(await sizes()).toEqual([['720p, about 6.3 MB', true, false], ['1080p, about 12.5 MB', false, false], ['Original, 40.0 MB', false, false]])
  expect(dialog().querySelector('progress')!.value).toBe(0)
  await act(async () => make.resolve(Object.defineProperty(new File(['x'], 'walk.mp4'), 'size', {value: 5 * MB})))
  expect((await sizes())[0][0]).toBe('720p, 5.0 MB')
  expect(line()!.textContent).toBe('720p, 5.0 MB ▾')
  expect(dialog().querySelector('progress')).toBeNull()
})

it('leaving the list of sizes leaves only that', async () => {
  const staging = await open(40 * MB)
  await tap(line()!)
  await act(async () => void sheet()!.dispatchEvent(new Event('cancel', {cancelable: true})))
  expect(staging.of('!r').items).toHaveLength(1)
  await act(async () => sheet()!.close())
  expect([dialog().open, sheet(), staging.of('!r').items.length]).toEqual([true, null, 1])
  await act(async () => void dialog().dispatchEvent(new Event('cancel', {cancelable: true})))
  expect(staging.of('!r').items).toEqual([])
})

it('offers no sizes where none would change much', async () => {
  await open(7 * MB)
  expect(line()).toBeNull()
})

it('offers a smaller one for what’s too large as it is', async () => {
  const staging = await open(200 * MB)
  expect((await sizes())[2]).toEqual(['Original, too large', false, true])
  await act(async () => staging.setSize('!r', 'original'))
  expect(paragraphs()).toEqual(['walk.mov is too large.', 'Choose 720p or 1080p, and achat makes it small enough.'])
  await tap(line()!)
  await hand.pass(SECOND_TAP_MS)
  await tap(sheet()!.querySelector('button')!)
  expect(sheet()).toBeNull()
  expect(paragraphs().join()).not.toContain('is too large.')
  await act(async () => make.reject(new Error('Decoder failure')))
  expect(paragraphs()).toEqual(['walk.mov is too large.', '“walk.mov” couldn’t be made smaller on this device.'])
})

it('says what helps where Safari is stuck', async () => {
  vi.mocked(smaller.look).mockRejectedValue(new Stuck())
  const staging = await open(200 * MB)
  const helps = 'Safari can’t make videos smaller any more until you close Safari completely and open it again.'
  expect(paragraphs()).toEqual(['walk.mov is too large.', helps])
  await act(async () => staging.clear('!r'))
  await act(async () => void staging.add('!r', [new File(['x'], 'walk.mov')]))
  expect(paragraphs()).toEqual([`${helps} Or send it as it is.`])
})

it('says so when one is too long for any size', async () => {
  seconds = 3 * 3600
  await open(4000 * MB)
  expect(paragraphs()).toEqual(['walk.mov is too large.', '“walk.mov” is too long to be made small enough.'])
})

it('goes out of the way after Send, and going back from it again does the same, instead of throwing it away', async () => {
  const staging = await open(40 * MB)
  await press('Send')
  expect(dialog().open).toBe(false)
  expect(page.querySelector('.behind p')!.textContent).toBe('Making “walk.mov” smaller, then achat sends it. Keep achat open.')
  await press('Show')
  expect(dialog().open).toBe(true)
  await act(async () => void dialog().dispatchEvent(new Event('cancel', {cancelable: true})))
  expect([dialog().open, staging.of('!r').items.length]).toEqual([false, 1])
  await press('Show')
  await press('Cancel')
  expect([dialog().open, staging.of('!r').items.length, page.querySelector('.behind')]).toEqual([false, 0, null])
})

it('drops the second half of a double tap on Send, which would hit the text box, but nothing after a send without a video', async () => {
  const staging = await open(40 * MB)
  const under = page.appendChild(document.createElement('button'))
  const tapped = vi.fn()
  under.onclick = tapped
  const sendButton = () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Send')!
  await hand.pass(SECOND_TAP_MS)
  await hand.tap(sendButton())
  await hand.tap(under, hand.now() + 100)
  expect(tapped).not.toHaveBeenCalled()
  await hand.tap(under, hand.now() + SECOND_TAP_MS)
  expect(tapped).toHaveBeenCalledTimes(1)
  await act(async () => staging.bringBack('!r'))
  await act(async () => staging.clear('!r'))
  await hand.pass(10 * SECOND_TAP_MS)
  vi.mocked(smaller.takes).mockReturnValue(false)
  send = async () => {}
  await act(async () => void staging.add('!r', [new File(['x'], 'a.txt')]))
  await hand.pass(SECOND_TAP_MS)
  await hand.tap(sendButton())
  await vi.waitFor(() => expect(dialog().open).toBe(false))
  await hand.tap(under, hand.now() + 100)
  expect(tapped).toHaveBeenCalledTimes(2)
})

it('goes out of the way again also when it’s only being looked through', async () => {
  let answer = () => {}
  isKept = async () => true
  const staging = await open(40 * MB)
  isKept = () => new Promise(resolve => { answer = () => resolve(true) })
  await press('Send')
  await act(async () => make.resolve(new File(['x'], 'walk.mp4')))
  await press('Show')
  await act(async () => void dialog().dispatchEvent(new Event('cancel', {cancelable: true})))
  expect([dialog().open, staging.of('!r').items.length]).toEqual([false, 1])
  await act(async () => answer())
  expect(staging.of('!r').checking).toBe(false)
})

it('sends a video as the box about places said when Send was pressed, however long it takes to make it smaller', async () => {
  vi.mocked(smaller.look).mockImplementation(async ({size}) => ({width: 1920, height: 1080, picturesPerSecond: 30, seconds, size, soundBitsPerSecond: 0, saysPlace: true}))
  const sent = vi.fn<typeof send>(async () => {})
  send = sent
  await open(40 * MB)
  expect(dialog().querySelector<HTMLInputElement>('.staged-option input')!.checked).toBe(false)
  await press('Send')
  isKept = async () => true
  await act(async () => make.resolve(new File(['x'], 'walk.mp4')))
  await vi.waitFor(() => expect(sent).toHaveBeenCalledWith('!r', expect.objectContaining({withoutPlace: true})))
})

it('names only what goes out, and then what was added since', async () => {
  const staging = await open(40 * MB)
  await press('Send')
  vi.mocked(smaller.takes).mockReturnValue(false)
  await act(async () => void staging.add('!r', [new File(['x'], 'later.txt')]))
  expect(dialog().open).toBe(true)
  await act(async () => void dialog().dispatchEvent(new Event('cancel', {cancelable: true})))
  const words = () => page.querySelector('.behind p')!.textContent
  expect(words()).toBe('Making “walk.mov” smaller, then achat sends it. Keep achat open.')
  send = async () => {}
  await act(async () => make.resolve(new File(['x'], 'walk.mp4')))
  await vi.waitFor(() => expect(words()).toBe('“later.txt” wasn’t sent yet.'))
})

it('shows what’s added meanwhile by itself, says what it waits for, and Cancel takes out only that', async () => {
  const staging = await open(40 * MB)
  const names = () => staging.of('!r').items.map(({file}) => file.name)
  await press('Send')
  vi.mocked(smaller.takes).mockReturnValue(false)
  const add = () => act(async () => void staging.add('!r', [new File(['x'], 'later.txt')]))
  await add()
  expect([...dialog().querySelectorAll('.staged-remove')].map(button => button.getAttribute('aria-label'))).toEqual(['Remove later.txt'])
  expect(paragraphs()).toEqual(['You can send this once “walk.mov” is on the way.'])
  await press('Cancel')
  expect([dialog().open, names()]).toEqual([false, ['walk.mov']])
  expect(page.querySelector('.behind p')!.textContent).toContain('Making “walk.mov” smaller')
  await add()
  await press('Remove later.txt')
  expect([dialog().open, names()]).toEqual([false, ['walk.mov']])
  await add()
  send = async () => {}
  await act(async () => make.resolve(new File(['x'], 'walk.mp4')))
  await vi.waitFor(() => expect(paragraphs()).toEqual([]))
  expect([dialog().open, names()]).toEqual([true, ['later.txt']])
  await press('Send')
  expect(names()).toEqual([])
})

it('shows the size of the original where a smaller one isn’t worth it', async () => {
  await open(40 * MB)
  await act(async () => make.resolve(Object.defineProperty(new File(['x'], 'walk.mp4'), 'size', {value: 39 * MB})))
  expect((await sizes())[0][0]).toBe('720p, 40.0 MB')
})

it('says above the text box that it wasn’t sent', async () => {
  await open(200 * MB)
  await press('Send')
  await act(async () => make.reject(new Error('Decoder failure')))
  expect(page.querySelector('.behind')!.textContent).toBe('“walk.mov” wasn’t sent.Show')
  await press('Show')
  expect(paragraphs()).toContain('Nothing was sent. First take out walk.mov.')
})

it('the setting is remembered, or says that it couldn’t be', async () => {
  await act(async () => root.render(<VideoSetting />))
  const [, second, third] = page.querySelectorAll('input')
  await tap(second)
  expect(readVideoSize()).toBe('1080')
  expect(page.querySelector('[role=alert]')).toBeNull()
  vi.stubGlobal('localStorage', {setItem: () => { throw new Error('full') }})
  await tap(third)
  expect(page.querySelector('[role=alert]')!.textContent).toContain('couldn’t be saved')
})
