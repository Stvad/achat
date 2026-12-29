import {isComposing} from './keys'
import {isWrittenIn} from './typing'

const mice = matchMedia('(any-hover: hover)')
const fingers = '(pointer: coarse)'
/** What was used so far, for the stylesheets too. A page can't ask whether a tablet has a keyboard. `hasKeyboard` stays once there was one,
 *  and `mouse` is there while a mouse or a touchpad was used last, rather than a finger. */
const used = document.documentElement.dataset

/** Whether there's likely a real keyboard: something other than a finger points here, or one was used. A phone hardly ever has either. */
export const keyboards = {
  get matches() { return mice.matches || 'hasKeyboard' in used },
}
/** Whether a text box that takes the focus would bring up a keyboard on the screen, as far as anyone can tell: a real one that's taken off
 *  again isn't noticed. */
export const isOnlyTouched = () => matchMedia(fingers).matches && !('hasKeyboard' in used)

/** For every key that a person presses, before anything is done with it. Hardly any keyboard on the screen has ⌘, Ctrl or Alt, and it's there
 *  only for a field, so what's pressed outside of one is on a real one. Not Enter with the focus nowhere: the field may just have gone. Escape doesn't count, because nothing says that only a real one sends it. */
export const noteKeyboard = (event: KeyboardEvent) => {
  const {key, metaKey, ctrlKey, altKey, target} = event
  const isOutside = !isComposing(event) && !isWrittenIn(target) && (key.length === 1 || (key === 'Enter' && target !== document.body) || key.startsWith('Arrow'))
  if (metaKey || ctrlKey || altKey || isOutside) used.hasKeyboard = ''
}
/** For every pointer that moves or presses. A finger on a button may be on one that's there only for the mouse. If that went now, the tap
 *  would hit what's under it. */
export const notePointer = ({pointerType, target}: Pick<PointerEvent, 'pointerType' | 'target'>) => {
  if (pointerType === 'mouse') {
    if (!('mouse' in used)) used.mouse = ''
  } else if (!(target instanceof Element && target.closest('button'))) delete used.mouse
}

/** Whether this sends what's in a text box. With a finger as the main pointer, Enter alone makes a new line, as in every other chat app
 *  on phones, also with a keyboard: whether there's one can show only while somebody writes, and then Enter mustn't change what it does.
 *  ⌘ or Ctrl are only on a real one, so with them it sends there, too. */
export const isToSend = ({key, shiftKey, metaKey, ctrlKey}: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey'>) =>
  key === 'Enter' && !shiftKey && (metaKey || ctrlKey || !matchMedia(fingers).matches)
