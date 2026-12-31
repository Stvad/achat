import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import * as beside from './beside'
import {Composer} from './Composer'
import type {ComposerMode} from './composers'
import {AppProvider, useComposers} from './context'
import {beforeSendingFacet, composerActionsFacet, composerModesFacet} from './extensionPoints'
import {HALF_TO_HALF_MS, passTime, stopClock} from './settled.testing'

const answerTo = (eventId: string): ComposerMode => {
  const message = {eventId, roomId: 'a', senderId: '@b:x'} as Message
  return {id: 'reply', message, label: `Reply to ${eventId}`, replyTo: message}
}
vi.mock('./beside', {spy: true})
let went: string[]
let chat: ChatApi
let composers: ReturnType<typeof useComposers>
let root: Root
let page: HTMLElement
const Tap = () => {
  composers = useComposers()
  return null
}
const box = () => page.querySelector('textarea')!
const button = () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Send')!

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  stopClock()
  went = []
  chat = standIn({
    sendText: async (_: string, {body}: {body: string}) => void went.push(body),
  })
  const replies = composerModesFacet.of({id: 'reply', send: async ({body}, about) => void went.push(`${body}, to ${about.eventId}`)})
  const files = composerActionsFacet.of({id: 'files', Component: () => <><dialog open><button onClick={() => went.push('a file')}>Send it</button></dialog><button onClick={() => went.push('a recording')}>Record</button></>})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([replies, files])}><Tap /><Composer roomId="a" /></AppProvider>))
  // An answer that didn't send waits, because the box has another one.
  await act(async () => {
    composers.start('a', answerTo('$2'))
    composers.setText('a', 'yes')
    composers.restore('a', {body: 'no'}, answerTo('$1'))
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

const at = (time: number, event: Event) => Object.defineProperty(event, 'timeStamp', {value: time})
const tap = (time: number) => act(async () => void button().dispatchEvent(at(time, new MouseEvent('click', {bubbles: true}))))
const enter = (time: number, repeat = false) => act(async () => void box().dispatchEvent(at(time, new KeyboardEvent('keydown', {key: 'Enter', repeat, bubbles: true, cancelable: true}))))

it.each([['tap', tap], ['press of Enter', enter]])('sends one message for a double %s, although another one comes into the box', async (_, send) => {
  await send(1000)
  expect([went, box().value]).toEqual([['yes, to $2'], 'no'])
  await send(1200)
  expect([went, box().value]).toEqual([['yes, to $2'], 'no'])
  await send(3000)
  expect([went, box().value]).toEqual([['yes, to $2', 'no, to $1'], ''])
})

it('Escape gives up an answer, and means nothing else after that', async () => {
  const press = async () => {
    const event = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})
    await act(async () => void box().dispatchEvent(event))
    return event.defaultPrevented
  }
  expect(page.textContent).toContain('Reply to $2')
  expect(await press()).toBe(true)
  expect(page.textContent).not.toContain('Reply to $2')
})

it('sends one message however long Enter is held down', async () => {
  await enter(1000)
  for (const time of [1500, 1530, 1560]) await enter(time, true)
  expect(went).toEqual(['yes, to $2'])
})

it('where a finger is the main pointer, sends with ⌘ or Ctrl and Enter, and leaves Enter alone to new lines', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(pointer: coarse)'}))
  const press = async (time: number, more: KeyboardEventInit = {}) => {
    const event = at(time, new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, ...more}))
    await act(async () => void box().dispatchEvent(event))
    return event.defaultPrevented
  }
  expect([await press(1000), went]).toEqual([false, []])
  expect([await press(3000, {metaKey: true}), went]).toEqual([true, ['yes, to $2']])
  await press(6000, {ctrlKey: true})
  expect(went).toEqual(['yes, to $2', 'no, to $1'])
})

it.each([['tapping', tap], ['pressing Enter', enter]])('sends what someone types quickly after sending, by %s', async (_, send) => {
  await send(1000)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), 'no!')
    box().dispatchEvent(new Event('input', {bubbles: true}))
  })
  await send(1300)
  expect(went).toEqual(['yes, to $2', 'no!, to $1'])
})

it('sends files however soon after a text, because someone opened their dialog since', async () => {
  await tap(1000)
  await act(async () => void page.querySelector('dialog button')!.dispatchEvent(at(1200, new MouseEvent('click', {bubbles: true}))))
  expect(went).toEqual(['yes, to $2', 'a file'])
})

it('doesn’t take the second half of a double tap on a sheet’s “Send” for a press of what was behind it', async () => {
  const record = (time: number, taps = 1) => act(async () => void [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Record')!.dispatchEvent(at(time, new MouseEvent('click', {bubbles: true, detail: taps}))))
  await record(performance.now())
  expect(went.length).toBe(1)
  await act(async () => void page.querySelector('dialog')!.dispatchEvent(new Event('close')))
  await record(performance.now() + 100, 2)
  expect(went.length).toBe(1)
  await record(performance.now() + 100, 0)
  expect(went.length, 'a key isn’t over anything').toBe(2)
  await vi.waitFor(() => expect(page.querySelector('[data-settling]')).toBeNull())
  await record(performance.now() + 1000)
  expect(went.length).toBe(3)
})

it.each([['takes', 'once a keyboard was used', true], ['leaves', 'while there may be none', false]])('on a tablet, the box of a thread beside its room %s the focus %s', async (_, __, hasKeyboard) => {
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(pointer: coarse)'}))
  vi.spyOn(beside, 'hasRoomBeside').mockReturnValue(true)
  if (hasKeyboard) document.documentElement.dataset.hasKeyboard = ''
  onTestFinished(() => {
    delete document.documentElement.dataset.hasKeyboard
    vi.restoreAllMocks()
  })
  const inThread = standIn({threads: {here: '$t'}})
  await act(async () => root.render(null))
  await act(async () => root.render(<AppProvider chat={inThread} runtime={resolveFacetRuntimeSync([])}><Composer roomId="a" /></AppProvider>))
  expect(document.activeElement === box()).toBe(hasKeyboard)
})

// Where the cursor is then, the scenario `tall-sheet` checks: here it's at the end anyway.
it('opens with something in it without moving the cursor in a way that could take the focus', async () => {
  const move = vi.spyOn(HTMLTextAreaElement.prototype, 'setSelectionRange')
  await act(async () => root.render(null))
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Composer roomId="a" /></AppProvider>))
  expect([box().value, move.mock.calls.length, document.activeElement]).toEqual(['yes', 0, document.body])
  move.mockRestore()
})

describe('words that something changes before they’re sent', () => {
  const asked = vi.fn()
  const show = async (words = (typed: string) => typed.replace('->', '→')) => {
    const changes = beforeSendingFacet.of({id: 'arrows', words: (typed, about) => { asked(about); return words(typed) }})
    const modes = ['reply', 'edit'].map(id => composerModesFacet.of({id, send: async ({body}) => void went.push(`${id} ${body}`)}))
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([changes, ...modes])}><Tap /><div className="timeline-frame" /><Composer roomId="b" /></AppProvider>))
    asked.mockClear()
  }
  const type = (text: string) => act(async () => composers.setText('b', text))
  const shown = () => page.querySelector('.instead q')?.textContent ?? null
  const about = (more: object = {}) => ({...answerTo('$1'), message: {eventId: '$1', roomId: 'b'} as Message, replyTo: undefined, ...more})
  let time = 10_000

  it('are shown first, and are what’s sent', async () => {
    await show()
    await type('a -> b ')
    expect(shown()).toBe('a → b')
    expect(box().value, 'what was typed stays').toBe('a -> b ')
    expect(document.getElementById(button().getAttribute('aria-describedby')!)?.textContent).toContain('a → b')
    await tap(time += 5000)
    expect([went, box().value, shown()]).toEqual([['a → b'], '', null])
    await type('nothing to change')
    expect(shown()).toBeNull()
    await enter(time += 5000)
    expect(went).toEqual(['a → b', 'nothing to change'])
  })

  it('are shown with what can’t be seen in them', async () => {
    await show(typed => typed.replace('there', 'the\u200bre'))
    await type('over there')
    expect([shown(), page.querySelector('.instead mark b')?.textContent]).toEqual(['over theU+200Bre', 'U+200B'])
  })

  it('can be sent as typed', async () => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    onTestFinished(() => void vi.useRealTimers())
    await show()
    await type('a -> b')
    const asTyped = [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Send as typed')!
    await act(async () => void asTyped.dispatchEvent(at(time += 5000, new MouseEvent('click', {bubbles: true}))))
    expect([went, box().value]).toEqual([['a -> b'], ''])
    expect(page.querySelector('.timeline-frame')!.hasAttribute('data-settling'), 'for the second half of a double tap').toBe(true)
  })

  it('don’t go with the second half of a double tap on “Cancel”, which brings them back under the finger', async () => {
    const press = (name: string, time: number) => act(async () => void [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!
      .dispatchEvent(at(time, new MouseEvent('click', {bubbles: true, detail: 1}))))
    await show()
    await type('a -> b')
    await act(async () => composers.start('b', {...about(), id: 'edit', text: 'c'}))
    await press('Cancel', performance.now())
    expect(shown()).toBe('a → b')
    passTime(HALF_TO_HALF_MS)
    await press('Send as typed', performance.now())
    expect([went, box().value]).toEqual([[], 'a -> b'])
    passTime(1000)
    await press('Send as typed', performance.now())
    expect(went).toEqual(['a -> b'])
  })

  it('are never others for whoever is mentioned, picked or not', async () => {
    await show(typed => `${typed.replace('...', '…')} @room`)
    await type('a...')
    expect(shown()).toBeNull()
    await show(typed => typed.replace('...', '…'))
    await act(async () => {
      composers.setText('b', 'hi @Zed...')
      composers.mention('b', {userId: '@zed:x', text: '@Zed...'})
    })
    expect(shown()).toBeNull()
  })

  it('come back as they were typed if they don’t send', async () => {
    await show()
    chat.sendText = async () => { throw new Error('offline') }
    await type('a -> b')
    await tap(time += 5000)
    expect(box().value).toBe('a -> b')
  })

  it('are those of messages and answers, not of a change to one', async () => {
    await show()
    await act(async () => composers.start('b', about({replyTo: about().message})))
    await type('a -> b')
    expect(asked).toHaveBeenLastCalledWith({roomId: 'b', threadId: null, isAnswer: true})
    await tap(time += 5000)
    asked.mockClear()
    await act(async () => composers.start('b', {...about(), id: 'edit', text: 'c -> d'}))
    expect([shown(), asked.mock.calls.length]).toEqual([null, 0])
    await tap(time += 5000)
    expect(went).toEqual(['reply a → b', 'edit c -> d'])
  })

  it('go as they are if they have changed since the screen was drawn', async () => {
    await show()
    await type('a -> b')
    await act(async () => {
      composers.setText('b', 'c -> d')
      button().dispatchEvent(at(time += 5000, new MouseEvent('click', {bubbles: true})))
    })
    expect(went).toEqual(['c -> d'])
  })

  it('are never something else than what was on the screen', async () => {
    let n = 0
    await show(typed => `${typed} ${++n}`)
    await type('a')
    const seen = shown()
    await tap(time += 5000)
    expect(went).toEqual([seen])
  })
})
