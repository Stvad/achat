import {SECOND_TAP_MS} from '../settled'

let typed = 0
/** When an Enter was last for something in a dialog. */
let lastInDialog = -Infinity

export const isWrittenIn = (element: EventTarget | null) => element instanceof Element && element.matches('textarea, input:not([type=checkbox], [type=radio], [type=file], [type=button])')

/** For every key that a person presses. */
export const noteKey = ({key, target}: KeyboardEvent, at: number) => {
  if (isWrittenIn(target)) typed++
  if (key !== 'Enter') lastInDialog = -Infinity
  else if (target instanceof Element && target.closest('dialog')) lastInDialog = at
}
/** The dialog closes with the first of two, and the second would send what waits in the text box. */
export const isSecondEnter = ({timeStamp}: Pick<KeyboardEvent, 'timeStamp'>) => timeStamp - lastInDialog < SECOND_TAP_MS

/** Tells later whether someone writes something by then that they hadn't begun. */
export const sinceNow = () => {
  const before = typed
  return () => typed !== before && isWrittenIn(document.activeElement)
}
