import type {Bound} from './bind'
import {ROW} from './focus'
import {isPressed, type Press} from './keys'
import {isWrittenIn} from './typing'

/** These press the button that has the focus, or close the menu. */
const OF_THE_MENU = ['Enter', ' ', 'Escape']

/** The entry of a message's open menu that says these keys, and the message. Null for any other dialog, and while something lies over the
 *  menu or there's a field in it, such as the search for an emoji: a letter can be meant for that before it has the focus. */
export const entryOf = (dialog: HTMLDialogElement, having: readonly Bound[], press: Press): {bound: Bound; row: HTMLElement} | null => {
  const row = dialog.closest<HTMLElement>(ROW)
  if (!row || OF_THE_MENU.includes(press.key)) return null
  if (document.querySelectorAll('dialog[open]').length !== 1 || [...dialog.querySelectorAll('input, textarea')].some(isWrittenIn)) return null
  const shown = [...dialog.querySelectorAll<HTMLElement>('.actions [data-action]')].filter(entry => entry.querySelector('kbd')).map(({dataset}) => dataset.action)
  // As `useKeysOf` has it: only the first keys are shown, and none for what a room's extension brought.
  const bound = having.find(({action, combinations, ofRoom}) => action.about === 'message' && !ofRoom && shown.includes(action.id) && isPressed(combinations[0], press))
  return bound ? {bound, row} : null
}
