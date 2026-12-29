const mice = matchMedia('(any-hover: hover)')

/** Whether there's likely a real keyboard: something other than a finger points here, or ⌘, Ctrl or Alt was held, which a phone's
 *  own keyboard doesn't have. A phone hardly ever has either, and a tablet can have a keyboard without a touchpad. `shortcuts.css` goes by the same. */
export const keyboards = {
  get matches() { return mice.matches || 'keyboard' in document.documentElement.dataset },
}
/** For every key that a person presses. Arrows and the like don't count, because some keyboards on the screen have them. */
export const noteKeyboard = ({metaKey, ctrlKey, altKey}: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey'>) => {
  if (metaKey || ctrlKey || altKey) document.documentElement.dataset.keyboard = ''
}

/** Whether this sends what's in a text box. With a finger as the main pointer, Enter alone makes a new line, as in every other chat app
 *  on phones. ⌘ or Ctrl are only on a real keyboard, so with them it sends there, too. */
export const isToSend = ({key, shiftKey, metaKey, ctrlKey}: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey'>) =>
  key === 'Enter' && !shiftKey && (metaKey || ctrlKey || !matchMedia('(pointer: coarse)').matches)
