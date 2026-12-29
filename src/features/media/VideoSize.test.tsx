import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Attach} from './Attach'
import {readVideoSize} from './smaller/setting'
import {smaller} from './smaller/smaller'
import {stagingOf} from './staging'
import {Behind, VideoSetting} from './VideoSize'

const MB = 1_000_000
let page: HTMLElement
let root: Root
let seconds = 20
let make: {resolve: (file: File) => void; reject: (error: Error) => void}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  seconds = 20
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const open = async (size: number) => {
  const chat = standIn({
    roomSettings: {mentionsEveryone: () => false}, people: {inRoom: async () => []},
    attachments: {limit: async () => 100 * MB, refusal: async file => (file.size > 100 * MB ? `${file.name} is too large.` : null), location: {look: async () => 'none' as const, isKept: async () => false}, send: () => new Promise<void>(() => {})},
  })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Attach roomId="!r" /><Behind roomId="!r" /></AppProvider>))
  await act(async () => void stagingOf(chat).add('!r', [Object.defineProperty(new File(['x'], 'walk.mov'), 'size', {value: size})]))
  return stagingOf(chat)
}
const dialog = () => page.querySelector('dialog')!
const sizes = () => [...dialog().querySelectorAll('.video-sizes label')].map(label => [label.textContent, label.querySelector('input')!.checked, label.querySelector('input')!.disabled])
const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
const paragraphs = () => [...dialog().querySelectorAll('p')].map(({textContent}) => textContent)

it('shows what each size comes to, and how far it is', async () => {
  await open(40 * MB)
  expect(sizes()).toEqual([['1080pabout 12.5 MB', true, false], ['720pabout 6.3 MB', false, false], ['Original40.0 MB', false, false]])
  expect(dialog().querySelector('progress')!.value).toBe(0)
  await act(async () => make.resolve(Object.defineProperty(new File(['x'], 'walk.mp4'), 'size', {value: 11 * MB})))
  expect(sizes()[0][0]).toBe('1080p11.0 MB')
  expect(dialog().querySelector('progress')).toBeNull()
})

it('offers no sizes where none would change much', async () => {
  await open(5 * MB)
  expect(sizes()).toEqual([])
})

it('offers a smaller one for what’s too large as it is', async () => {
  const staging = await open(200 * MB)
  expect(sizes()[2]).toEqual(['Originaltoo large', false, true])
  await act(async () => staging.setSize('!r', 'original'))
  expect(paragraphs()).toEqual(['walk.mov is too large.', 'Choose 1080p or 720p, and achat makes it small enough.'])
  await act(async () => dialog().querySelector<HTMLInputElement>('.video-sizes input')!.click())
  expect(paragraphs().join()).not.toContain('is too large.')
  await act(async () => make.reject(new Error('Decoder failure')))
  expect(paragraphs()).toEqual(['walk.mov is too large.', '“walk.mov” couldn’t be made smaller on this device.'])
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
  await act(async () => second.click())
  expect(readVideoSize()).toBe('720')
  expect(page.querySelector('[role=alert]')).toBeNull()
  vi.stubGlobal('localStorage', {setItem: () => { throw new Error('full') }})
  await act(async () => third.click())
  expect(page.querySelector('[role=alert]')!.textContent).toContain('couldn’t be saved')
})
