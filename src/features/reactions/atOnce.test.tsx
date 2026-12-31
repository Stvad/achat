import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {actionsFacet, messageExtrasFacet, settingsFacet, type MessageAction} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {reactionsFeature} from '.'
import {defaultReaction, forgetDefaultReaction, saveDefaultReaction} from './defaultReaction'
import {saveSkinTone} from './skinTone'

vi.mock('./EmojiPicker', () => ({default: ({onPick}: {onPick: (emoji: string) => void}) => <button onClick={() => onPick('👍')}>thumbs up</button>}))

const toggle = vi.fn<(message: Message, key: string) => Promise<void>>(async () => {})
const canReact = vi.fn(() => true)
const chat = standIn({reactions: {toggle, canReact, recent: () => null, frequent: async () => []}})
const runtime = resolveFacetRuntimeSync(reactionsFeature)
const action = runtime.read(actionsFacet).find(({id}) => id === 'default-reaction') as MessageAction
const Popped = runtime.read(messageExtrasFacet).find(({id}) => id === 'popped-reaction')!.Component
const Setting = runtime.read(settingsFacet)[0]!.Component
const message = (...mine: string[]) => ({id: '1', roomId: '!r', reactions: mine.map(key => ({key, count: 1, mine: true, by: ['@me']}))} as unknown as Message)
const react = (to: Message) => act(async () => { await (action.run as unknown as (at: object) => Promise<void>)({message: to, chat}) })
const sent = () => toggle.mock.calls.map(([, key]) => key)

let page: HTMLElement
let root: Root
const show = (what: typeof Popped | typeof Setting) => {
  const Component = what as typeof Popped
  return act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component message={message()} /></AppProvider>))
}
const popped = () => page.querySelector('.popped')
const end = () => act(async () => void popped()?.firstChild!.dispatchEvent(new Event('animationend', {bubbles: true})))
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  toggle.mockClear()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await end()
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

it('is a heart until somebody chooses, and shows for a moment over its message', async () => {
  await show(Popped)
  await react({...message(), id: 'another'})
  expect(popped()).toBeNull()
  await react(message())
  expect(sent()).toEqual(['❤️', '❤️'])
  expect(popped()!.textContent).toBe('❤️')
  await end()
  expect(popped()).toBeNull()
})

it('takes back the same emoji as it was sent, and leaves others', async () => {
  await show(Popped)
  await react(message('😂', '\u2764')) // the heart as some other apps send it
  expect(sent()).toEqual(['\u2764'])
  expect(popped()).toBeNull()
})

it('goes by the skin tone', async () => {
  saveDefaultReaction('👍')
  saveSkinTone(3)
  await react(message())
  await react(message('👍'))
  expect(sent()).toEqual(['👍🏽', '👍'])
})

it('shows nothing that wasn’t sent, and says why', async () => {
  await show(Popped)
  toggle.mockRejectedValueOnce(new Error('This chat is closed.'))
  await expect(react(message())).rejects.toThrow('This chat is closed.')
  expect(popped()).toBeNull()
})

it('applies only where one can react, and while it’s on', () => {
  const applies = () => action.applies!({message: message(), chat})
  expect(applies()).toBe(true)
  canReact.mockReturnValueOnce(false)
  expect(applies()).toBe(false)
  saveDefaultReaction(null)
  expect(applies()).toBe(false)
})

it('is kept until somebody signs out, and a heart if what was kept is no emoji', async () => {
  saveDefaultReaction(null)
  expect(defaultReaction()).toBeNull()
  await forgetDefaultReaction()
  expect(defaultReaction()).toBe('❤️')
  localStorage.setItem('achat.default-reaction', 'thanks')
  expect(defaultReaction()).toBe('❤️')
})

it('is chosen and turned off in Settings, which says if that can’t be kept', async () => {
  await show(Setting)
  const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
  expect(page.textContent).toContain('react with ❤️')
  await press('Change')
  await vi.waitFor(() => expect(page.textContent).toContain('thumbs up'))
  await press('thumbs up')
  expect(defaultReaction()).toBe('👍')
  expect(page.textContent).toContain('react with 👍')
  await press('Turn off')
  expect(defaultReaction()).toBeNull()
  expect(page.textContent).toContain('does nothing')
  vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => { throw new Error('full') }})
  await press('Choose an emoji')
  await press('thumbs up')
  expect(page.querySelector('[role=alert]')!.textContent).toContain('couldn’t be saved')
})
