import {isComposing} from './keys'
import {isWrittenIn} from './typing'

const mice = matchMedia('(any-hover: hover)')
const fingers = '(pointer: coarse)'
/** What was used so far, for the stylesheets too. A page can't ask whether a tablet has a keyboard. `keyboard` stays once there was one,
 *  and `mouse` is there while a mouse or a touchpad was used last, rather than a finger. */
const used = document.documentElement.dataset

/** Whether there's likely a real keyboard: something other than a finger points here, or one was used. A phone hardly ever has either. */
export const keyboards = {
  get matches() { return mice.matches || 'keyboard' in used },
}
/** Whether a text box that takes the focus would bring up a keyboard on the screen. */
export const isOnlyTouched = () => matchMedia(fingers).matches && !('keyboard' in used)

/** For every key that a person presses, before anything is done with it. A keyboard on the screen has no ⌘, Ctrl or Alt, and is there only
 *  for a field, so what's pressed outside of one is on a real one. Escape doesn't count, because nothing says that only a real one sends it. */
export const noteKeyboard = (event: KeyboardEvent) => {
  const {key, metaKey, ctrlKey, altKey, target} = event
  const isOutside = !isComposing(event) && !isWrittenIn(target) && (key.length === 1 || key === 'Enter' || key.startsWith('Arrow'))
  if (metaKey || ctrlKey || altKey || isOutside) used.keyboard = ''
}
/** For every pointer that moves or presses. */
export const notePointer = ({pointerType}: Pick<PointerEvent, 'pointerType'>) => {
  if (pointerType !== 'mouse') delete used.mouse
  else if (!('mouse' in used)) used.mouse = ''
}

/** Whether this sends what's in a text box. With a finger as the main pointer, Enter alone makes a new line, as in every other chat app
 *  on phones, also with a keyboard: whether there's one can show only while somebody writes, and then Enter mustn't change what it does.
 *  ⌘ or Ctrl are only on a real one, so with them it sends there, too. */
export const isToSend = ({key, shiftKey, metaKey, ctrlKey}: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey'>) =>
  key === 'Enter' && !shiftKey && (metaKey || ctrlKey || !matchMedia(fingers).matches)
