import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {SECOND_TAP_MS} from '@/app/settled'
import {startTapping} from '@/app/settled.testing'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Attach} from './Attach'
import {readPhotoSize} from './photoSetting'
import {PhotoSetting} from './PhotoSize'
import {smaller} from './smaller/smaller'
import {stagingOf} from './staging'

const MB = 1_000_000
let page: HTMLElement
let root: Root
let hand: ReturnType<typeof startTapping>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  hand = startTapping()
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

const file = (name: string, size: number, type = 'image/jpeg') => Object.defineProperty(new File(['x'], name, {type}), 'size', {value: size})
const open = async (...files: File[]) => {
  const chat = standIn({
    roomSettings: {mentionsEveryone: () => false}, people: {inRoom: async () => []},
    attachments: {
      limit: async () => null, refusal: async () => null, location: {look: async () => 'none' as const, isKept: async () => false},
      smallerPhotos: async ({name, size}) => (name === 'drawing.png' ? null : {high: file(name, size / 4), small: file(name, size / 10)}),
    },
  })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Attach roomId="!r" /></AppProvider>))
  await act(async () => void stagingOf(chat).add('!r', files))
  return stagingOf(chat)
}
const tap = async (what: Element) => {
  await hand.pass(SECOND_TAP_MS)
  await hand.tap(what)
}
const lines = () => [...page.querySelectorAll<HTMLElement>('.size-choice')]
const choices = () => [...page.querySelectorAll('dialog dialog button')]

it('says what all photos together come to in each size, and changes that for all of them', async () => {
  const staging = await open(file('one.jpg', 4 * MB), file('two.jpg', 6 * MB), file('drawing.png', 9 * MB, 'image/png'))
  expect(lines().map(line => [line.textContent, line.getAttribute('aria-label')])).toEqual([['High quality, 2.5 MB ▾', 'Size of the photos: High quality, 2.5 MB']])
  await tap(lines()[0])
  expect(choices().map(choice => [choice.textContent, choice.getAttribute('aria-pressed')])).toEqual([['High quality, 2.5 MB', 'true'], ['Smaller, 1.0 MB', 'false'], ['Original, 10.0 MB', 'false']])
  await tap(choices()[1])
  expect([lines()[0].textContent, staging.of('!r').photoSize]).toEqual(['Smaller, 1.0 MB ▾', 'small'])
  expect(readPhotoSize(), 'only for these').toBe('high')
})

it('has nothing to choose where nothing would change', async () => {
  await open(file('drawing.png', 9 * MB, 'image/png'))
  expect(lines()).toEqual([])
})

it('gives no size for what becomes a JPEG in any case', async () => {
  await open(file('IMG_1.HEIC', 2 * MB, 'image/heic'))
  await tap(lines()[0])
  expect(choices().at(-1)!.textContent).toBe('Original')
})

it('says which line is for what if there’s a video too', async () => {
  vi.spyOn(smaller, 'takes').mockImplementation(({type}) => type.startsWith('video/'))
  vi.spyOn(smaller, 'look').mockImplementation(async ({size}) => ({width: 1920, height: 1080, picturesPerSecond: 30, seconds: 20, size, soundBitsPerSecond: 0, saysPlace: false}))
  vi.spyOn(smaller, 'make').mockImplementation(async ({name}) => file(name, 5 * MB, 'video/mp4'))
  await open(file('one.jpg', 4 * MB), file('walk.mov', 40 * MB, 'video/quicktime'))
  expect(lines().map(({textContent}) => textContent)).toEqual(['Photos: High quality, 1.0 MB ▾', 'Videos: 720p, 5.0 MB ▾'])
})

it('keeps what somebody chose in Settings, on this device', async () => {
  await act(async () => root.render(<PhotoSetting />))
  const [high, small] = page.querySelectorAll('input')
  expect(high.checked).toBe(true)
  await act(async () => small.click())
  expect([small.checked, readPhotoSize(), page.querySelector('.error')]).toEqual([true, 'small', null])
  vi.stubGlobal('localStorage', {setItem: () => { throw new Error('full') }})
  await act(async () => page.querySelectorAll('input')[2].click())
  expect(page.querySelector('.error')!.textContent).toBe('That couldn’t be saved on this device.')
})
