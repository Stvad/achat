import {describe, expect, it} from 'vitest'
import {isPressed, needsModifier, parseKeys, showCombination, type Press} from './keys'

const press = (key: string, code: string, held = ''): Press =>
  ({key, code, metaKey: held.includes('meta'), ctrlKey: held.includes('ctrl'), altKey: held.includes('alt'), shiftKey: held.includes('shift')})
const does = (keys: string, pressed: Press, mac = true) => isPressed(parseKeys(keys, mac)!, pressed, {mac})

describe('which keys were pressed', () => {
  it.each([
    ['⌘ on a Mac', 'Mod+K', press('k', 'KeyK', 'meta'), true, true],
    ['not Ctrl there', 'Mod+K', press('k', 'KeyK', 'ctrl'), true, false],
    ['Ctrl elsewhere', 'Mod+K', press('k', 'KeyK', 'ctrl'), false, true],
    ['nothing more than that', 'Mod+K', press('K', 'KeyK', 'meta shift'), true, false],
    ['Caps Lock doesn’t count', 'Mod+K', press('K', 'KeyK', 'meta'), true, true],
    ['the letter on the key, wherever it is', 'Mod+K', press('k', 'KeyV', 'meta'), true, true],
    ['and not what’s in its place', 'Mod+K', press('t', 'KeyK', 'meta'), true, false],
    ['its place, in another alphabet', 'Mod+K', press('л', 'KeyK', 'meta'), true, true],
    ['its place, where ⌥ makes something else of it', 'Mod+Alt+Shift+C', press('Ç', 'KeyC', 'meta alt shift'), true, true],
    ['its place, where the key only begins a letter', 'Alt+N', press('Dead', 'KeyN', 'alt'), true, true],
    ['digits with Shift', 'Mod+Shift+8', press('*', 'Digit8', 'meta shift'), true, true],
    ['digits on a French keyboard', 'Mod+1', press('&', 'Digit1', 'meta'), true, true],
    ['signs that need Shift on a German keyboard', 'Mod+/', press('/', 'Digit7', 'meta shift'), true, true],
    ['signs in another alphabet', 'Mod+,', press('б', 'Comma', 'meta'), true, true],
    ['Alt where it’s wanted', 'Mod+Alt+C', press('c', 'KeyC', 'ctrl'), false, false],
    ['and nowhere else, as with AltGr', 'Mod+Q', press('q', 'KeyQ', 'ctrl alt'), false, false],
    ['Shift where it’s wanted', 'Shift+Escape', press('Escape', 'Escape'), true, false],
    ['what a Mac’s keyboard calls delete', 'Delete', press('Backspace', 'Backspace'), true, true],
    ['but Backspace isn’t that elsewhere', 'Delete', press('Backspace', 'Backspace'), false, false],
  ])('%s', (_, keys, pressed, mac, expected) => {
    expect(does(keys, pressed, mac)).toBe(expected)
  })
})

it.each(['', 'Mod+', 'Cmd+K', 'Mod+Mod+K', 'Mod + K', 'mod+k', ' '])('“%s” isn’t a combination', keys => {
  expect(parseKeys(keys)).toBeNull()
})

it('knows which ones would write something, and which ones every page needs', () => {
  const need = (all: string[], strict = false) => all.filter(keys => needsModifier(parseKeys(keys)!, strict))
  const [writing, using, free] = [['e', 'Shift+E', 'Alt+L', '?', '1'], ['Escape', 'Enter', 'ArrowDown', 'Shift+Backspace', 'Tab'], ['Mod+E', 'Ctrl+1', 'Alt+ArrowUp', 'F6', 'Mod+Enter']]
  expect(need([...writing, ...using, ...free])).toEqual(writing)
  expect(need([...writing, ...using, ...free], true)).toEqual([...writing, ...using])
})

it('shows them as the keyboard does', () => {
  const show = (mac: boolean) => ['Mod+Shift+K', 'Alt+Shift+ArrowUp', 'Delete', 'e', 'Mod+,'].map(keys => showCombination(parseKeys(keys, mac)!, mac))
  expect(show(true)).toEqual(['⇧⌘K', '⌥⇧↑', '⌫', 'E', '⌘,'])
  expect(show(false)).toEqual(['Ctrl+Shift+K', 'Alt+Shift+↑', 'Del', 'E', 'Ctrl+,'])
})
