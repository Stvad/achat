import {SECOND_TAP_MS} from '../settled'
import {isComposing} from './keys'

let typed = 0
/** When an Enter was last for something in a dialog, and when the last two were for anything. Not once something else was pressed. */
let [lastInDialog, last, before] = [-Infinity, -Infinity, -Infinity]

export const isWrittenIn = (element: EventTarget | null) => element instanceof Element && element.matches('textarea, input:not([type=checkbox], [type=radio], [type=file], [type=button])')

const writes = (event: KeyboardEvent) => !event.repeat && !event.metaKey && !event.ctrlKey && (event.key.length === 1 || ['Enter', 'Backspace', 'Delete'].includes(event.key) || isComposing(event))
const isModifier = ({key}: KeyboardEvent) => ['Shift', 'Control', 'Alt', 'Meta'].includes(key)

/** For every key that a person presses, before anything is done with it: what that begins then isn't cut off by its own key. */
export const noteKey = (event: KeyboardEvent, at: number) => {
  const {key, target} = event
  if (isWrittenIn(target) && writes(event)) typed++
  if (event.repeat || isModifier(event)) return
  if (key !== 'Enter') lastInDialog = last = before = -Infinity
  else {
    [before, last] = [last, at]
    if (target instanceof Element && target.closest('dialog')) lastInDialog = at
  }
}
/** The dialog closes with the first of two, and the second would send what waits in the text box. */
export const isSecondEnter = ({timeStamp}: Pick<KeyboardEvent, 'timeStamp'>) => timeStamp - lastInDialog < SECOND_TAP_MS
/** The same for what the first of two opened: whether this one came right after one from before `opened`. */
export const isEnterFromBefore = (opened: number, {key, timeStamp}: Pick<KeyboardEvent, 'key' | 'timeStamp'>) => key === 'Enter' && before <= opened && timeStamp - before < SECOND_TAP_MS

/** Tells later whether someone writes something by then that they hadn't begun. */
export const sinceNow = () => {
  const already = typed
  return () => typed !== already && isWrittenIn(document.activeElement)
}
