import {routeNow} from '../route'
import {conversationAt, isPageBeside, textBoxIn} from './focus'
import {isMac} from './keys'

/** What takes letters itself. */
const HAS_USE_FOR_KEYS = 'input, textarea, select, audio, video, iframe, [contenteditable]'
/** A page over the conversation or beside it. A thread is one, too, but has a text box. */
const PAGE = '.panel:not(.thread)'

/** What was pressed last with a mouse. */
let pressed: Element | null = null
let isWithMouse = false
/** Whether what has the focus was gone to with keys. A click on a conversation in the list leaves the focus there, too, and then nobody
 *  is about to do anything with the list. */
let isByKeys = false
export const noteMouse = ({target}: Event) => [pressed, isWithMouse] = [target instanceof Element ? target : null, true]
export const noteFocus = () => { isByKeys = !isWithMouse }
/** Before anything is done with a key. */
export const noteKeys = () => { isWithMouse = false }

const isWriting = (event: KeyboardEvent): boolean => {
  const {key, ctrlKey, metaKey, altKey} = event
  if (key === 'Dead') return true // the first half of é, for example
  if (key.length !== 1 || key === ' ' || metaKey) return false
  return (!ctrlKey && (!altKey || isMac())) || event.getModifierState('AltGraph')
}
const isPasting = ({key, ctrlKey, metaKey, altKey}: KeyboardEvent) => key.toLowerCase() === 'v' && !altKey && (isMac() ? metaKey && !ctrlKey : ctrlKey && !metaKey)

/** Whether the conversation can be seen: not one behind a page, nor the one from before while the next one is still to come. */
const isOnScreen = () => {
  const {roomId, panel} = routeNow()
  return document.querySelector<HTMLElement>('.room')?.dataset.room === roomId && (panel === null || isPageBeside())
}

/** The text box that somebody at a computer means who just types, if that would go nowhere otherwise. */
const meantBox = (event: KeyboardEvent): HTMLTextAreaElement | null => {
  if (event.repeat || matchMedia('(pointer: coarse)').matches || !(isWriting(event) || isPasting(event)) || document.querySelector('dialog[open]')) return null
  const at = document.activeElement === document.body ? null : document.activeElement
  if (at && (isByKeys || at.matches(HAS_USE_FOR_KEYS))) return null
  if ((pressed?.isConnected && pressed.closest(PAGE)) || !isOnScreen()) return null
  return textBoxIn(conversationAt(at))
}
/** For a key that nothing else took. The browser writes it where the focus is by then. */
export const typeAnywhere = (event: KeyboardEvent) => meantBox(event)?.focus({preventScroll: true})
