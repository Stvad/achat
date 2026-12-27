import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, onTestFinished, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Composer} from './Composer'
import {AppProvider, useComposers} from './context'
import {composerSuggestersFacet, type ComposerSuggestion} from './extensionPoints'

let root: Root
let composers: ReturnType<typeof useComposers>
const Tap = () => {
  composers = useComposers()
  return null
}
let page: HTMLElement
let answer: () => Promise<readonly ComposerSuggestion[]>
let find: typeof answer
const PARTY: ComposerSuggestion = {id: 'party', label: 'Party', text: 'PARTY'}
const box = () => page.querySelector('textarea')!
const options = () => [...page.querySelectorAll('[role=option]')].map(({textContent}) => textContent!.trim())

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  answer = async () => [{...PARTY, atOnce: true}]
  const chat = {subscribe: () => () => {}, version: () => 0, threads: {here: null}} as unknown as ChatApi
  const party = composerSuggestersFacet.of({id: 'party', trigger: /:party:$/, suggest: () => answer()})
  find = async () => ['Ann', 'Bob', 'Cat'].map(name => ({id: name, label: name, text: `@${name} `}))
  const people = composerSuggestersFacet.of({id: 'people', trigger: /@\w*$/, suggest: () => find()})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([party, people])}><Tap /><Composer roomId="a" /></AppProvider>))
  box().focus()
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** By then, what's taken at once has been. */
const later = () => new Promise<void>(resolve => setTimeout(resolve))

/** As the browser does it, with the cursor after `before`. */
const input = (before: string, after = '', inputType = 'insertText', data = before.at(-1)) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), before + after)
  box().setSelectionRange(before.length, before.length)
  box().dispatchEvent(new InputEvent('input', {bubbles: true, inputType, data}))
})
const change = async (...written: Parameters<typeof input>) => {
  await input(...written)
  await act(later)
}
const tap = (name: string) => act(async () => [...page.querySelectorAll<HTMLElement>('[role=option]')].find(option => option.textContent!.trim() === name)!.click())
/** Whether something was done with it, so that the browser and the shortcuts leave it alone. */
const press = async (key: string, held: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...held})
  await act(async () => void box().dispatchEvent(event))
  return event.defaultPrevented
}

it('takes what’s to be taken at once, and goes on writing after it', async () => {
  await change('a :party:', ' z')
  expect(box().value).toBe('a PARTY z')
  expect(box().selectionStart).toBe('a PARTY'.length)
  expect(options()).toEqual([])
})

it('does it also for someone who types on at once, and leaves the cursor where they are', async () => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input('a :party:')
  await input('a :party: b')
  expect(box().value).toBe('a :party: b')
  await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('a PARTY b')
  expect(box().selectionStart).toBe('a PARTY b'.length)
})

it('takes both of two that somebody wrote before the first was taken, and undo gives back the second for good', async () => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input('a :party:')
  await input('a :party: :party:')
  for (let i = 0; i < 3; i++) await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('a PARTY PARTY')
  await input('a PARTY :party:', '', 'historyUndo')
  await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('a PARTY :party:')
})

it('also if the browser doesn’t say that the cursor moved, or React has seen it there before', async () => {
  const keepQuiet = (event: Event) => event.stopImmediatePropagation()
  addEventListener('selectionchange', keepQuiet, true)
  // As browsers do it: the cursor is after the words when they say that something was written.
  document.execCommand = (_, __, words = '') => {
    const {value, selectionStart: from, selectionEnd: to} = box()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), value.slice(0, from) + words + value.slice(to))
    box().setSelectionRange(from + words.length, from + words.length)
    box().dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: words}))
    return true
  }
  onTestFinished(() => {
    removeEventListener('selectionchange', keepQuiet, true)
    delete (document as Partial<Document>).execCommand
  })
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input('a :party:')
  await input('a :party: :party:')
  for (let i = 0; i < 3; i++) await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('a PARTY PARTY')
})

it('takes two that wait at the same time, for somebody who’s further on by then', async () => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input('a :party:')
  await input('a :party: and :party:')
  await input('a :party: and :party: b')
  for (let i = 0; i < 3; i++) await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('a PARTY and PARTY b')
  expect(box().selectionStart).toBe('a PARTY and PARTY b'.length)
})

it('takes one only once also if what comes in its place begins like it', async () => {
  answer = async () => [{...PARTY, text: ':party:?', atOnce: true}]
  const queue: (() => void)[] = []
  vi.stubGlobal('setTimeout', (act: () => void) => queue.push(act))
  await input('a :party:')
  await input('a :party: :party:')
  for (let i = 0; i < 5; i++) {
    await act(async () => queue.shift()?.())
    await act(async () => void document.dispatchEvent(new Event('selectionchange')))
  }
  expect(box().value).toBe('a :party:? :party:?')
})

it('takes one that waits also if a name after it is tapped before', async () => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input(':party:')
  await input(':party: @')
  await tap('Bob')
  for (let i = 0; i < 3; i++) await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('PARTY @Bob ')
})

it('leaves one alone, and the cursor, for somebody who went back in the text meanwhile', async () => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input('some words :party:')
  box().setSelectionRange(4, 4)
  for (let i = 0; i < 3; i++) await act(async () => void vi.runAllTimers())
  expect([box().value, box().selectionStart]).toEqual(['some words :party:', 4])
})

it('takes one only once that was found twice', async () => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input('some words :party:')
  await act(async () => void box().dispatchEvent(new Event('blur')))
  await input('some words :party: ')
  await input('some words :party:') // the space is gone again
  for (let i = 0; i < 3; i++) await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('some words PARTY')
})

it('leaves the second alone if it was pasted by then', async () => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input('a :party:')
  await input('a :party: :party:', '', 'insertFromPaste')
  for (let i = 0; i < 3; i++) await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('a PARTY :party:')
})

it('doesn’t once the text is gone, for example sent', async () => {
  vi.useFakeTimers({toFake: ['setTimeout']})
  await input('a :party:')
  await act(async () => composers.setText('a', 'z'))
  await act(async () => void vi.runAllTimers())
  expect(box().value).toBe('z')
})

it.each(['historyUndo', 'deleteContentBackward', 'insertFromPaste'])('doesn’t after %s, and offers nothing instead', async inputType => {
  await change('a :party:', '', inputType)
  expect(box().value).toBe('a :party:')
  expect(options()).toEqual([])
})

it('doesn’t after a shortcut put it there, such as the one that takes away the marks of bold words', async () => {
  await change('a :party:', '', 'insertText', ':party:')
  expect(box().value).toBe('a :party:')
})

it('stays away after Escape until something else is written', async () => {
  await change('hey @', 'you')
  await press('Escape')
  expect(options()).toEqual([])
  await change('hey @', 'ou', 'deleteContentForward')
  expect(options()).toEqual([])
})

it('leaves the cursor after what undo gave back, and any other selection alone', async () => {
  const undoTo = (text: string, start: number, end: number) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text)
    box().setSelectionRange(start, end)
    box().dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'historyUndo'}))
  })
  await change('a :party:', ' z')
  await undoTo('a :party: z', 2, 9)
  expect([box().value, box().selectionStart, box().selectionEnd]).toEqual(['a :party: z', 9, 9])
  await undoTo('a :party: zz', 10, 12)
  expect([box().selectionStart, box().selectionEnd]).toEqual([10, 12])
})

it('doesn’t when someone only comes by with the cursor', async () => {
  await change('a :party: z', '', 'insertFromPaste')
  await act(async () => {
    box().setSelectionRange(9, 9)
    document.dispatchEvent(new Event('selectionchange')) // which React goes by
  })
  expect(box().value).toBe('a :party: z')
})

it('doesn’t with another text that came into the box', async () => {
  await change('1234567')
  await act(async () => composers.setText('a', ':party:'))
  expect(box().value).toBe(':party:')
})

it.each([
  ['writes on', () => change('a :party: b')],
  ['goes elsewhere', () => act(async () => box().blur())],
])('doesn’t when it was found only after someone %s', async (_, goOn) => {
  const {promise, resolve} = Promise.withResolvers<readonly ComposerSuggestion[]>()
  answer = () => promise
  await change('a :party:')
  await goOn()
  const {value} = box()
  await act(async () => {
    resolve([{...PARTY, atOnce: true}])
    await later()
  })
  expect(box().value).toBe(value)
  expect(value).toContain(':party:')
})

it('puts in the one that was picked, with the cursor after it', async () => {
  await change('hey @', '!')
  expect(options()).toEqual(['Ann', 'Bob', 'Cat'])
  await press('ArrowDown')
  await press('Enter')
  expect(box().value).toBe('hey @Bob !')
  expect(box().selectionStart).toBe('hey @Bob '.length)
  expect(options()).toEqual([])
})

it.each([
  ['Enter', {shiftKey: true}], ['Tab', {shiftKey: true}], ['ArrowDown', {altKey: true}], ['ArrowUp', {ctrlKey: true}], ['ArrowDown', {metaKey: true}],
])('leaves %s to what it does with %o', async (key, held) => {
  await change('hey @')
  expect(await press(key, held)).toBe(false)
  expect([box().value, page.querySelector('[aria-selected=true]')?.textContent?.trim()]).toEqual(['hey @', 'Ann'])
  expect(await press(key)).toBe(true)
})

it('leaves Shift and Enter to a new line also while it looks for others', async () => {
  await change(':party', '', 'insertFromPaste')
  answer = () => new Promise(() => {})
  await change('hey @')
  await input('a :party:')
  expect(options()).toHaveLength(3)
  expect(await press('Enter', {shiftKey: true})).toBe(false)
  expect(await press('Enter')).toBe(true)
})

it.each([
  ['more letters', 'hey @b', 'hey @bo'], ['fewer', 'hey @bo', 'hey @b'], ['one that doesn’t fit', 'hey @b', 'hey @bx'],
])('puts in the one that was tapped also while it looks for others, after %s', async (_, before, now) => {
  await change(before, ' z')
  find = () => new Promise(() => {})
  await input(now, ' z')
  await tap('Bob')
  expect(box().value).toBe('hey @Bob  z')
  expect(box().selectionStart).toBe('hey @Bob '.length)
  expect(options()).toEqual([])
})

it('puts in nothing that was tapped once somebody has begun another name', async () => {
  await change('hey @b')
  find = () => new Promise(() => {})
  await input('hey @b @x')
  await tap('Bob')
  expect(box().value).toBe('hey @b @x')
})

it('keeps the marked one in sight', async () => {
  const seen: (string | null)[] = []
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { seen.push(this.textContent!.trim()) })
  await change('@')
  await press('ArrowUp')
  expect(seen.at(-1)).toBe('Cat')
})
