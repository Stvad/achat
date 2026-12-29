import {afterEach, expect, it, vi} from 'vitest'
import {isToSend, keyboards, noteKeyboard} from './keyboards'

vi.hoisted(() => vi.stubGlobal('matchMedia', () => ({matches: false}))) // the test browser says that it has a mouse

const press = (key: string, more: KeyboardEventInit = {}) => new KeyboardEvent('keydown', {key, ...more})
afterEach(() => {
  delete document.documentElement.dataset.keyboard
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

it.each([['Meta', {metaKey: true}, true], ['Enter', {ctrlKey: true}, true], ['å', {altKey: true}, true], ['Escape', {}, false], ['a', {}, false], ['Enter', {}, false], ['ArrowUp', {}, false]])(
  'knows a real keyboard by keys that a phone’s own doesn’t have: %s %o', (key, more, expected) => {
    const before = document.documentElement.dataset.keyboard
    noteKeyboard(press(key, more))
    expect([before, 'keyboard' in document.documentElement.dataset]).toEqual([undefined, expected])
    expect(keyboards.matches).toBe(expected)
  })
