import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {actionsFacet, messageExtrasFacet, settingsFacet, type MessageAction} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {reactionsFeature} from '.'
import {defaultReaction, forgetDefaultReaction, saveDefaultReaction} from './defaultReaction'
import {saveSkinTone} from './skinTone'

vi.mock('./EmojiPicker', () => ({default: ({onPick, byKeyboard}: {onPick: (emoji: string) => void; byKeyboard?: boolean}) => <><input type="search" autoFocus={byKeyboard} /><button onClick={() => onPick('👍')}>thumbs up</button></>}))

const toggle = vi.fn<(message: Message, key: string) => Promise<void>>(async () => {})
const canReact = vi.fn(() => true)
const isMine = vi.fn((message: Message, key: string) => message.reactions.some(each => each.key === key && each.mine))
const chat = standIn({reactions: {toggle, isMine, canReact, recent: () => null, frequent: async () => []}})
const runtime = resolveFacetRuntimeSync(reactionsFeature)
const action = runtime.read(actionsFacet).find(({id}) => id === 'default-reaction') as MessageAction
const Popped = runtime.read(messageExtrasFacet).find(({id}) => id === 'popped-reaction')!.Component
const Setting = runtime.read(settingsFacet)[0]!.Component
const message = (...mine: string[]) => ({id: '1', eventId: '$1', roomId: '!r', reactions: mine.map(key => ({key, count: 1, mine: true, by: ['@me']}))} as unknown as Message)
const react = (to: Message) => act(async () => { await (action.run as unknown as (at: object) => Promise<void>)({message: to, chat}) })
const sent = () => toggle.mock.calls.map(([, key]) => key)

let page: HTMLElement
let root: Root
const show = (what: typeof Popped | typeof Setting) => {
  const Component = what as typeof Popped
  return act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component message={message()} /></AppProvider>))
}
const popped = () => page.querySelector('.popped')
const end = () => act(async () => vi.runAllTimers())
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('navigator', Object.create(navigator, {maxTouchPoints: {value: 5}}))
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  stopClock()
  vi.spyOn(console, 'warn').mockReturnValue()
  localStorage.clear()
  toggle.mockClear()
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await end()
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('is a heart until somebody chooses, and shows for a moment over its message', async () => {
  await show(Popped)
  await react({...message(), eventId: '$another'}) // with the same id, as another conversation can have it
  expect(popped()).toBeNull()
  await react(message())
  expect(sent()).toEqual(['❤️', '❤️'])
  expect(popped()!.textContent).toBe('❤️')
  await act(async () => vi.advanceTimersByTime(700))
  const before = popped()
  await react(message()) // the list hasn't heard of the first one yet
  expect(popped(), 'and begins anew').not.toBe(before)
  await act(async () => vi.advanceTimersByTime(700))
  expect(popped()).not.toBeNull()
  await end()
  expect(popped()).toBeNull()
})

it('takes back the same emoji as it was sent, and leaves others', async () => {
  await show(Popped)
  await react(message('😂', '\u2764')) // the heart as some other apps send it
  expect(sent()).toEqual(['\u2764'])
  expect(popped()).toBeNull()
})

it('shows nothing when it takes back one that the message hasn’t heard of yet', async () => {
  await show(Popped)
  await react(message())
  isMine.mockReturnValueOnce(true)
  await react(message())
  expect(popped()).toBeNull()
})

it('goes by the skin tone', async () => {
  saveDefaultReaction('👍')
  saveSkinTone(3)
  await react(message())
  await react(message('👍'))
  expect(sent()).toEqual(['👍🏽', '👍'])
})

it('shows nothing that wasn’t sent, and says so in plain words', async () => {
  await show(Popped)
  const fail = () => toggle.mockRejectedValueOnce(new Error('messages.react: [403 / M_FORBIDDEN]'))
  fail()
  await expect(react(message())).rejects.toThrow('Your ❤️ wasn’t sent.')
  expect(popped()).toBeNull()
  fail()
  await expect(react(message('❤️'))).rejects.toThrow('Your ❤️ wasn’t taken back.')
})

it('says nothing of a failure when it’s on its way all the same', async () => {
  await show(Popped)
  toggle.mockRejectedValueOnce(new Error('offline'))
  isMine.mockReturnValueOnce(false).mockReturnValueOnce(true)
  await react(message())
  expect(popped()).not.toBeNull()
})

it('applies only where one can react, and while it’s on', () => {
  const applies = () => action.applies!({message: message(), chat})
  expect(applies()).toBe(true)
  canReact.mockReturnValueOnce(false)
  expect(applies()).toBe(false)
  saveDefaultReaction(null)
  expect(applies()).toBe(false)
})

it('sends nothing while it’s off, even if an extension says that it applies', async () => {
  saveDefaultReaction(null)
  await react(message())
  expect(sent()).toEqual([])
})

it('is kept until somebody signs out, and a heart if what was kept is no emoji', async () => {
  saveDefaultReaction(null)
  expect(defaultReaction()).toBeNull()
  await forgetDefaultReaction()
  expect(defaultReaction()).toBe('❤️')
  localStorage.setItem('achat.default-reaction', 'thanks')
  expect(defaultReaction()).toBe('❤️')
})

const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
const click = (name: string) => act(async () => button(name)!.click())
/** So long after what came before that it isn't the second half of a double tap. */
const press = (name: string) => {
  passTime(SECOND_TAP_MS)
  return click(name)
}
it('is chosen and turned off in Settings', async () => {
  await show(Setting)
  expect(page.textContent).toContain('react with ❤️')
  await press('Change')
  await vi.waitFor(() => expect(page.textContent).toContain('thumbs up'))
  expect(document.activeElement, 'a phone would show its keyboard over the emoji').not.toBe(page.querySelector('input'))
  await press('thumbs up')
  expect(defaultReaction()).toBe('👍')
  expect(page.textContent).toContain('react with 👍')
  expect(page.querySelector('dialog')?.open).toBeFalsy()
  await press('Turn off')
  expect(defaultReaction()).toBeNull()
  expect(page.textContent).toContain('does nothing')
  expect(page.querySelector('[role=alert]')).toBeNull()
})

it('stays as it was if it can’t be saved, and Settings says so', async () => {
  await show(Setting)
  vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => { throw new Error('full') }})
  await press('Turn off')
  expect(page.textContent).toContain('react with ❤️')
  expect(page.querySelector('[role=alert]')!.textContent).toContain('couldn’t be saved')
})

it('doesn’t begin choosing with the second half of a double tap on “Turn off”, whose place the other button takes', async () => {
  await show(Setting)
  await press('Turn off')
  await click('Choose an emoji')
  expect(page.querySelector('dialog')).toBeNull()
  await press('Choose an emoji')
  expect(page.querySelector('dialog')).not.toBeNull()
})

it('isn’t offered where there’s no finger to tap with', async () => {
  vi.stubGlobal('navigator', {maxTouchPoints: 0})
  await show(Setting)
  expect(page.textContent).toBe('')
})
