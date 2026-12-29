import {conversationAt, isChatInSight, textBoxIn} from './focus'
import {isMac, isPressed, parseKeys} from './keys'

/** What takes letters itself. */
const HAS_USE_FOR_KEYS = 'input, textarea, select, audio, video, iframe, [contenteditable]'
/** A page over the conversation or beside it. A thread is one, too, but has a text box. */
const PAGE = '.panel:not(.thread)'

/** Whether what was pressed last with a mouse was in such a page. That can lead to the next one by now. */
let isInPage = false
let isWithMouse = false
/** What had the focus when a mouse or a key was last used, or got it since. */
let lastFocused: EventTarget | null = null
/** Whether what has the focus was gone to with keys. A click on a conversation in the list leaves the focus there, too, and then nobody
 *  is about to do anything with the list. */
let isByKeys = false
export const noteMouse = ({target}: Event) => [isInPage, isWithMouse, isByKeys, lastFocused] = [target instanceof Element && target.closest(PAGE) !== null, true, false, document.activeElement]
export const noteFocus = ({target}: Event) => {
  if (target !== lastFocused) isByKeys = !isWithMouse // or the window only has it back
  lastFocused = target
}
const LEAD_NOWHERE = ['Shift', 'Control', 'Alt', 'Meta', 'Escape']
/** Before anything is done with a key. */
export const noteKeys = ({key, target}: KeyboardEvent) => {
  lastFocused = document.activeElement
  if (LEAD_NOWHERE.includes(key)) return // Escape gives the focus back to what a mouse opened something with
  isWithMouse = false
  if (key === 'Enter' && target instanceof Element && target.closest('.rooms a')) isByKeys = false // this one it is
}

const isWriting = (event: KeyboardEvent): boolean => {
  const {key, ctrlKey, metaKey, altKey} = event
  if (key === 'Dead') return true // the first half of é, for example
  if (key.length !== 1 || key === ' ' || metaKey) return false
  return (!ctrlKey && (!altKey || isMac())) || event.getModifierState('AltGraph')
}
const isPasting = (event: KeyboardEvent) => ['Mod+V', 'Mod+Shift+V'].some(keys => isPressed(parseKeys(keys)!, event))

/** The text box that somebody means who just types, if that would go nowhere otherwise. Also at a tablet: a keyboard on the screen is
 *  there only for a field, so this is a real one, and none comes up. */
const meantBox = (event: KeyboardEvent): HTMLTextAreaElement | null => {
  if (event.repeat || !(isWriting(event) || isPasting(event)) || document.querySelector('dialog[open]')) return null
  const at = document.activeElement === document.body ? null : document.activeElement
  if (at && (isByKeys || at.matches(HAS_USE_FOR_KEYS))) return null
  if ((isInPage && document.querySelector(PAGE)) || !isChatInSight()) return null
  return textBoxIn(conversationAt(at))
}
/** For a key that nothing else took. The browser writes it where the focus is by then. */
export const typeAnywhere = (event: KeyboardEvent) => meantBox(event)?.focus({preventScroll: true})
