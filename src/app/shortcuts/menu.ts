import type {Bound, KeyAction} from './bind'
import {ROW} from './focus'
import {isPressed, type Press} from './keys'
import {isWrittenIn} from './typing'

/** These press the button that has the focus, or close the menu. The space bar can't be a shortcut anyway. */
const OF_THE_MENU = ['Enter', 'Escape']

/** Whether a letter can be meant for something in there, also before that has the focus, or while it's still loading. */
const hasField = (dialog: HTMLElement) =>
  dialog.querySelector('select, [contenteditable], [aria-busy=true]') !== null || [...dialog.querySelectorAll('input, textarea')].some(isWrittenIn)
const isCopyingFrom = (dialog: HTMLElement, {key, ctrlKey, metaKey}: Press) => {
  const selected = getSelection()
  return key.toLowerCase() === 'c' && (ctrlKey || metaKey) && !!selected && !selected.isCollapsed && dialog.contains(selected.anchorNode)
}

/** The entry of a message's open menu that says these keys, and the message. Null for any other dialog, and while something lies over the
 *  menu or there's a field in it, such as the search for an emoji. */
export const entryOf = (dialog: HTMLDialogElement, having: readonly Bound[], press: Press): {action: KeyAction; row: HTMLElement} | null => {
  const row = dialog.closest<HTMLElement>(ROW)
  if (!row || OF_THE_MENU.includes(press.key)) return null
  if (document.querySelectorAll('dialog[open]').length !== 1 || hasField(dialog) || isCopyingFrom(dialog, press)) return null
  const entries = [...dialog.querySelectorAll<HTMLElement>('.actions [data-action]')].map(({dataset}) => dataset.action)
  // As `useKeysOf` has it: only the first keys are shown, and none for what a room's extension brought.
  const bound = having.find(({action, combinations, ofRoom}) => action.about === 'message' && !ofRoom && entries.includes(action.id) && isPressed(combinations[0], press))
  return bound ? {action: bound.action, row} : null
}
