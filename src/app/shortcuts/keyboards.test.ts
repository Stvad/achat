import {afterEach, expect, it, vi} from 'vitest'
import {isOnlyTouched, isToSend, keyboards, noteKeyboard, notePointer} from './keyboards'

vi.hoisted(() => vi.stubGlobal('matchMedia', () => ({matches: false}))) // the test browser says that it has a mouse

const press = (key: string, more: KeyboardEventInit = {}) => new KeyboardEvent('keydown', {key, ...more})
afterEach(() => {
  delete document.documentElement.dataset.hasKeyboard
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  ['a computer', 'Enter', {}, false, true], ['a phone or tablet', 'Enter', {}, true, false],
  ['a tablet with ⌘', 'Enter', {metaKey: true}, true, true], ['a tablet with Ctrl', 'Enter', {ctrlKey: true}, true, true],
  ['a computer with Shift', 'Enter', {shiftKey: true}, false, false], ['a tablet with ⇧⌘', 'Enter', {metaKey: true, shiftKey: true}, true, false],
  ['a tablet with ⌘ and a letter', 'k', {metaKey: true}, true, false],
])('which key sends: %s', (_, key, more, isTouch, expected) => {
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(pointer: coarse)' && isTouch}))
  expect(isToSend(press(key, more))).toBe(expected)
})

const dispatch = (key: string, more: KeyboardEventInit, into: string) => {
  const element = into === 'body' ? document.body : document.body.appendChild(document.createElement(into))
  element.addEventListener('keydown', noteKeyboard)
  element.dispatchEvent(press(key, more))
  element.removeEventListener('keydown', noteKeyboard)
  if (element !== document.body) element.remove()
}
it.each<[string, KeyboardEventInit, string, boolean]>([
  ['Meta', {metaKey: true}, 'textarea', true], ['Enter', {ctrlKey: true}, 'textarea', true], ['å', {altKey: true}, 'textarea', true],
  ['a', {}, 'textarea', false], ['Enter', {}, 'textarea', false], ['ArrowUp', {}, 'textarea', false], ['a', {}, 'input', false],
  ['a', {}, 'button', true], ['Enter', {}, 'button', true], ['ArrowUp', {}, 'button', true], ['a', {}, 'body', true], ['Enter', {}, 'body', false],
  ['Escape', {}, 'button', false], ['Unidentified', {}, 'button', false], ['a', {isComposing: true}, 'button', false],
])('knows a real keyboard by what one on the screen can’t do: %s with %o in a %s', (key, more, into, expected) => {
  expect(keyboards.matches).toBe(false)
  dispatch(key, more, into)
  expect(keyboards.matches).toBe(expected)
})

it('a text box may take the focus on a tablet once a keyboard was used, and always on a computer', () => {
  let isTouch = true
  vi.stubGlobal('matchMedia', () => ({matches: isTouch}))
  expect(isOnlyTouched()).toBe(true)
  dispatch('a', {}, 'button')
  expect(isOnlyTouched()).toBe(false)
  delete document.documentElement.dataset.hasKeyboard
  isTouch = false
  expect(isOnlyTouched()).toBe(false)
})

it('a mouse counts until a finger is used, but not while that’s on a button, which may be there only for the mouse', () => {
  const [button, page] = [document.createElement('button'), document.createElement('p')]
  const inButton = button.appendChild(document.createElement('span'))
  const seen = ([['touch', page], ['mouse', page], ['mouse', page], ['touch', inButton], ['touch', page]] as const).map(([pointerType, target]) => {
    notePointer({pointerType, target})
    return 'mouse' in document.documentElement.dataset
  })
  expect(seen).toEqual([false, true, true, true, false])
})
