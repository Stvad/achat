/**
 * Keys pressed together, such as `Mod+Shift+K`, `Alt+ArrowUp` or `e`. `Mod` is ⌘ on a Mac and Ctrl elsewhere,
 * and `Ctrl` is always Ctrl. The last part is a letter, a digit, a sign, or what the browser calls the key.
 */
export type Keys = string

export interface Combination {
  meta: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
  key: string
}
export type Press = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

/** Safari ends a composition before it says which key did, and then it's 229. */
export const isComposing = ({isComposing, keyCode}: KeyboardEvent) => isComposing || keyCode === 229

export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform)

/** Where these signs are on the keyboards that have them. For those that write another alphabet. */
const SIGNS: Record<string, string> = {',': 'Comma', '.': 'Period', '/': 'Slash', '\\': 'Backslash', '[': 'BracketLeft', ']': 'BracketRight', ';': 'Semicolon', '\'': 'Quote', '`': 'Backquote', '-': 'Minus', '=': 'Equal'}
const LETTER = /^[a-z]$/
const DIGIT = /^\d$/

/** Null for what isn't one. */
export const parseKeys = (keys: Keys, mac = isMac()): Combination | null => {
  const parts = keys.split('+')
  const last = parts.pop() ?? ''
  const key = last.length === 1 ? last.toLowerCase() : last
  if (!key || /\s/.test(key) || new Set(parts).size < parts.length || parts.some(part => !['Mod', 'Ctrl', 'Alt', 'Shift'].includes(part))) return null
  const has = (part: string) => parts.includes(part)
  return {meta: mac && has('Mod'), ctrl: has('Ctrl') || (!mac && has('Mod')), alt: has('Alt'), shift: has('Shift'), key}
}

/** Whether pressing it would write something, so it can't be a shortcut while someone writes. If it's `strict`, also
 *  whether it's what people use any page with. */
export const needsModifier = ({key, meta, ctrl, alt}: Combination, strict = false): boolean =>
  !meta && !ctrl && (key.length === 1 || (strict && !alt && !/^F\d+$/.test(key)))

const isSameKey = (wanted: string, {key, code}: Press, mac: boolean): boolean => {
  if (DIGIT.test(wanted)) return code === `Digit${wanted}` // on some keyboards, digits need Shift
  if (wanted.length > 1) return key === wanted || (mac && wanted === 'Delete' && key === 'Backspace') // what a Mac's keyboard calls delete
  if (key.toLowerCase() === wanted) return true
  // Another alphabet, or what ⌥ makes of a letter. Then the place of the key counts.
  const isLatin = /^[\x21-\x7e]$/.test(key)
  return !isLatin && code === (LETTER.test(wanted) ? `Key${wanted.toUpperCase()}` : SIGNS[wanted])
}

/** Which signs need Shift depends on the keyboard. So unless it has to be `exactly` that, with a sign Shift doesn't count. */
export const isPressed = (wanted: Combination, press: Press, {mac = isMac(), exactly = false} = {}): boolean => {
  const isSign = wanted.key.length === 1 && !LETTER.test(wanted.key) && !DIGIT.test(wanted.key)
  const shift = press.shiftKey === wanted.shift || (isSign && press.shiftKey && !exactly)
  return press.metaKey === wanted.meta && press.ctrlKey === wanted.ctrl && press.altKey === wanted.alt && shift && isSameKey(wanted.key, press, mac)
}

const NAMES: Record<string, string> = {ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Delete: 'Del', ' ': 'Space'}
const MAC_NAMES: Record<string, string> = {...NAMES, Delete: '⌫', Enter: '↩'}

/** As the keyboard has it: `⇧⌘K` on a Mac, `Ctrl+Shift+K` elsewhere. */
export const showCombination = ({meta, ctrl, alt, shift, key}: Combination, mac = isMac()): string => {
  const name = (mac ? MAC_NAMES : NAMES)[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  return mac ? `${ctrl ? '⌃' : ''}${alt ? '⌥' : ''}${shift ? '⇧' : ''}${meta ? '⌘' : ''}${name}`
    : [ctrl && 'Ctrl', alt && 'Alt', shift && 'Shift', name].filter(Boolean).join('+')
}
