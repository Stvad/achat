import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {isSomebodyThere, THERE_MS} from '@/app/attendance'
import {AppProvider} from '@/app/context'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {mediaFeature} from '.'
import {actionsFacet} from '@/app/extensionPoints'
import {HALF_TO_HALF_MS, passTime, stopClock} from '@/app/settled.testing'
import {Picture, Video} from './Picture'

const file = (id: string, kind: string, spoiler: string | null) => ({
  id, eventId: `$${id}`, transactionId: null, roomId: '!r:x', kind, body: 'they-marry.jpg', caption: null, status: 'sent', content: {source: 'x'},
  attachment: {filename: 'they-marry.jpg', width: 300, height: 200, blurhash: null, durationMs: null, spoiler},
}) as unknown as Message
/** What would play a voice message meanwhile. */
const player = vi.hoisted(() => ({pause: vi.fn()}))
vi.mock('../voice/usePlayer', () => ({usePlayer: () => player}))
let page: HTMLElement
let root: Root
const preview = vi.fn(async () => new Blob(['x']))
const media = vi.fn(() => new Promise<Blob>(() => {}))
const chat = standIn({messages: () => [], attachments: {preview, blur: () => null}, media})
const show = (message: Message) => act(async () => root.render(
  <AppProvider chat={chat} runtime={resolveFacetRuntimeSync(mediaFeature)}>{message.kind === 'm.video' ? <Video message={message} /> : <Picture message={message} />}</AppProvider>,
))
const button = () => page.querySelector('button')!
/** Each at another point than the one before, or it could be the second half of a double tap. */
let x = 0
const tapAt = (clientX: number) => act(async () => void button().dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, clientX})))
const tap = () => tapAt(x += 100)
const goTo = (hash: string) => act(async () => {
  location.hash = hash
  dispatchEvent(new HashChangeEvent('hashchange'))
})
beforeEach(async () => {
  stopClock()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private report: (entries: {isIntersecting: boolean}[]) => void) {}
    observe() { this.report([{isIntersecting: true}]) }
    disconnect() {}
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await goTo('#/room/!r%3Ax')
})
afterEach(async () => {
  await act(async () => root.unmount())
  await goTo('#/')
  page.remove()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('says of a video that was tapped that it’s loading, and whether it’s still on its way', async () => {
  await show(file('1', 'm.video', null))
  expect([page.querySelector('.video-play') !== null, page.querySelector('[role=status]')]).toEqual([true, null])
  await tap()
  expect([page.querySelector('.video-play'), page.querySelector('[role=status]')?.textContent]).toEqual([null, 'Loading…'])
  const [, onNotYet] = media.mock.calls[0] as unknown as [Message, () => void]
  await act(async () => onNotYet())
  expect(page.querySelector('[role=status]')?.textContent).toBe('Still on its wayIt opens by itself once it’s here')
  await show(file('1', 'm.video', 'the end of the film')) // an edit hides it
  await tap()
  await tap()
  expect(page.querySelector('[role=status]')?.textContent, 'nobody has asked again yet').toBe('Loading…')
})

it('counts whoever watches a video as being there, until it’s paused, over or gone', async () => {
  media.mockResolvedValueOnce(new Blob(['x']))
  await show(file('1', 'm.video', null))
  await tap()
  player.pause.mockClear()
  const says = (what: string) => act(async () => void page.querySelector('video')!.dispatchEvent(new Event(what)))
  const now = vi.spyOn(Date, 'now')
  const isThereLater = () => {
    now.mockReturnValue(Date.now() + THERE_MS)
    return isSomebodyThere()
  }
  await says('play')
  expect(player.pause, 'a voice message isn’t heard over it').toHaveBeenCalledOnce()
  expect(isThereLater()).toBe(true)
  await says('pause') // also what browsers say at the end
  expect(isThereLater()).toBe(false)
  await says('play')
  expect(isThereLater()).toBe(true)
  await show(file('1', 'm.video', 'the end of the film')) // an edit hides it
  expect(isThereLater()).toBe(false)
})

it('neither shows, loads nor names a photo that its sender hid, until someone taps it', async () => {
  await show(file('1', 'm.image', 'the end of the film'))
  expect(page.textContent).toContain('the end of the film')
  expect(button().getAttribute('aria-label')).toBe('Show the hidden photo: the end of the film')
  expect(page.innerHTML).not.toContain('they-marry')
  expect(preview).not.toHaveBeenCalled()
  const before = button()
  await tap()
  expect(page.querySelector('img')).not.toBeNull()
  expect(page.textContent).not.toContain('the end of the film')
  expect(button(), 'keeps the keyboard’s place').toBe(before)
  expect(location.hash, 'the first tap only shows it').toBe('#/room/!r%3Ax')
  passTime(HALF_TO_HALF_MS)
  await tapAt(x)
  expect(location.hash, 'nor does the second half of a double tap open it').toBe('#/room/!r%3Ax')
  await tap()
  expect(location.hash).toContain('/photo/')
})

it('covers one that was hidden without a reason, and none that wasn’t', async () => {
  await show(file('2', 'm.image', ''))
  expect(button().getAttribute('aria-label')).toBe('Show the hidden photo')
  expect(preview).not.toHaveBeenCalled()
  await show(file('3', 'm.image', null))
  expect(preview).toHaveBeenCalledOnce()
  expect(button().getAttribute('aria-label')).toBe('Open they-marry.jpg')
})

it('shows a hidden video at the first tap, and plays it at the next', async () => {
  await show(file('4', 'm.video', ''))
  expect(button().getAttribute('aria-label')).toBe('Show the hidden video')
  expect(page.querySelector('.video-play')).toBeNull()
  await tap()
  expect(media).not.toHaveBeenCalled()
  expect(preview).toHaveBeenCalledOnce()
  await tap()
  expect(media).toHaveBeenCalledOnce()
})

it('covers a video that plays when an edit hides it, and doesn’t go on by itself', async () => {
  media.mockResolvedValue(new Blob(['x']))
  await show(file('10', 'm.video', null))
  await tap()
  expect(page.querySelector('video')).not.toBeNull()
  await show(file('10', 'm.video', 'the end'))
  expect(page.querySelector('video')).toBeNull()
  expect(button().getAttribute('aria-label')).toBe('Show the hidden video: the end')
  await tap()
  expect(page.querySelector('video')).toBeNull()
  await tap()
  expect(page.querySelector('video')).not.toBeNull()
})

it('shows a picture of your own while it’s still being sent', async () => {
  await show({...file('14', 'm.image', null), mine: true, eventId: null, transactionId: 'txn', status: 'sending'} as Message)
  expect(preview).toHaveBeenCalledOnce()
  expect(page.querySelector('img')).not.toBeNull()
})

it('goes on playing a video of your own that you uncovered while it was on its way', async () => {
  media.mockResolvedValue(new Blob(['x']))
  const mine = {...file('11', 'm.video', ''), transactionId: 'txn'}
  await show({...mine, eventId: null, status: 'sending'})
  await tap()
  await tap()
  const playing = page.querySelector('video')
  expect(playing).not.toBeNull()
  await show(mine)
  expect(page.querySelector('video')).toBe(playing)
})

it('doesn’t name one that couldn’t be shown before an edit hid it', async () => {
  media.mockResolvedValue(new Blob(['x']))
  const chosen = {'m.video': 'video', 'm.image': 'img'}
  for (const [i, kind] of (['m.video', 'm.image'] as const).entries()) {
    await show(file(`${12 + i}`, kind, null))
    if (kind === 'm.video') await tap()
    await act(async () => void page.querySelector(chosen[kind])!.dispatchEvent(new Event('error', {bubbles: true})))
    expect(page.textContent).toContain('can’t be')
    await show(file(`${12 + i}`, kind, ''))
    expect(page.innerHTML).not.toContain('they-marry')
    expect(page.textContent).toContain('Hidden')
  }
})

it('goes on showing it beside the chat, and covers it again once they leave the chat', async () => {
  const hidden = file('5', 'm.image', '')
  await show(hidden)
  await tap()
  await goTo('#/room/!r%3Ax/photo/%245')
  expect(page.querySelector('img')).not.toBeNull()
  await goTo('#/room/!another%3Ax')
  expect(page.querySelector('img')).toBeNull()
  await goTo('#/room/!r%3Ax')
  expect(page.querySelector('img')).toBeNull()
})

it('leaves those that were shown before as they are', async () => {
  const [first, second] = [file('8', 'm.image', ''), file('9', 'm.image', '')]
  await show(first)
  await tap()
  await show(second)
  await tap()
  await show(first)
  expect(page.querySelector('img')).not.toBeNull()
})

it('can be done without the tap, such as by a shortcut', async () => {
  const uncovering = resolveFacetRuntimeSync(mediaFeature).read(actionsFacet).find(({id}) => id === 'uncover')!
  const at = (message: Message) => ({message, chat}) as never
  const hidden = file('6', 'm.image', '')
  await show(hidden)
  expect(uncovering.applies!(at(hidden))).toBe(true)
  expect(uncovering.applies!(at(file('7', 'm.image', null)))).toBe(false)
  await act(async () => void uncovering.run(at(hidden)))
  expect(page.querySelector('img')).not.toBeNull()
  expect(uncovering.applies!(at(hidden))).toBe(false)
})
