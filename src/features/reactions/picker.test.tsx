import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'

const chat = standIn({reactions: {recent: () => null, frequent: async () => [], canReact: () => true}})
const message = {roomId: '!r', reactions: []} as unknown as Message
const loaded = vi.fn()

let place = 0
/** Somewhere else each time, or achat takes it for the second half of a double tap. */
const click = (target: Element | null, {clientX = place += 100, timeStamp = performance.now()} = {}) => {
  const event = new MouseEvent('click', {bubbles: true, clientX})
  Object.defineProperty(event, 'timeStamp', {value: timeStamp})
  target!.dispatchEvent(event)
}

/** With fresh modules, because what was loaded once stays. */
const open = async () => {
  const [{AppProvider}, points, {resolveFacetRuntimeSync}, {reactionsFeature}] =
    await Promise.all([import('@/app/context'), import('@/app/extensionPoints'), import('@/facets/facet.js'), import('.')])
  return {AppProvider, ...points, runtime: resolveFacetRuntimeSync(reactionsFeature)}
}
const openMenu = async () => {
  const {AppProvider, messageMenuTopFacet, runtime} = await open()
  const [{Component}] = runtime.read(messageMenuTopFacet)
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component message={message} close={() => {}} /></AppProvider>))
  return {page, root, plus: () => page.querySelector('[aria-label="More emoji"]')}
}
const askForMore = async () => {
  const {page, root, plus} = await openMenu()
  await act(async () => click(plus()))
  expect(plus()).toBeNull()
  await vi.waitFor(async () => {
    await act(async () => {})
    expect(page.textContent).not.toContain('Loading')
  })
  const text = page.textContent
  await act(async () => root.unmount())
  return text
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.resetModules()
  loaded.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.doUnmock('./EmojiPicker')
})

it('says so when the list of emoji is gone from the server, because a newer version is there', async () => {
  vi.doMock('./EmojiPicker', () => { throw new Error('Failed to fetch dynamically imported module') })
  expect(await askForMore()).toContain('couldn’t be loaded')
})

it('gets the list when a menu opens, before anyone asks for more', async () => {
  vi.doMock('./EmojiPicker', () => {
    loaded()
    return {default: () => null}
  })
  const {root} = await openMenu()
  await vi.waitFor(() => expect(loaded).toHaveBeenCalled())
  await act(async () => root.unmount())
})

it('shows the list at once when it’s there, and doesn’t send what the second half of a double tap hits', async () => {
  const picked = vi.fn()
  vi.doMock('./EmojiPicker', () => ({default: () => <button className="new" onClick={picked}>🎉</button>}))
  await askForMore()
  const {page, root, plus} = await openMenu()
  const at = {clientX: -500, timeStamp: performance.now()}
  act(() => click(plus(), at)) // not awaited, so this is what's drawn first
  expect(page.textContent).toBe('🎉')
  const tap = (clientX: number) => act(() => click(page.querySelector('.new'), {clientX, timeStamp: at.timeStamp + 100}))
  tap(at.clientX + 1)
  expect(picked).not.toHaveBeenCalled()
  tap(at.clientX + 200) // farther off, it's meant
  expect(picked).toHaveBeenCalledOnce()
  await act(async () => root.unmount())
})

it('gets the list soon after the start, before anyone asks for it', async () => {
  vi.doMock('./EmojiPicker', () => {
    loaded()
    return {default: () => null}
  })
  const {backgroundFacet, runtime} = await open()
  vi.useFakeTimers()
  const endings = runtime.read(backgroundFacet).map(({start}) => start(chat, {read: facet => runtime.read(facet), subscribe: () => () => {}, broughtBy: () => [], waiting: () => []}))
  await vi.advanceTimersByTimeAsync(10_000)
  vi.useRealTimers()
  await vi.waitFor(() => expect(loaded).toHaveBeenCalled())
  endings.forEach(end => end())
})

it('Enter takes the first that was found, in the chosen skin tone', async () => {
  const [{default: EmojiPicker}, {saveSkinTone, withTone}] = await Promise.all([import('./EmojiPicker'), import('./skinTone')])
  saveSkinTone(3)
  const onPick = vi.fn()
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<EmojiPicker byKeyboard frequent={async () => []} onPick={onPick} />))
  const search = page.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'waving hand')
    search.dispatchEvent(new Event('input', {bubbles: true}))
  })
  await act(async () => void search.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
  expect(onPick.mock.calls).toEqual([[withTone('👋', 3)]])
  expect(withTone('👋', 3)).not.toBe('👋')
  await act(async () => root.unmount())
  localStorage.clear()
})

it('goes on with the keyboard from the skin tone that was chosen', async () => {
  const {default: EmojiPicker} = await import('./EmojiPicker')
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<EmojiPicker byKeyboard frequent={async () => []} onPick={() => {}} />))
  await act(async () => page.querySelector<HTMLElement>('button[aria-label^="Skin tone"]')!.click())
  await act(async () => page.querySelector<HTMLElement>('[aria-label="Medium"]')!.click())
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Skin tone: Medium')
  await act(async () => root.unmount())
  page.remove()
  localStorage.clear()
})
