import {SECOND_TAP_MS} from '../settled'

let typed = 0
/** When an Enter was last for something in a dialog, and when the last two were for anything. Not once something else was pressed. */
let [lastInDialog, last, before] = [-Infinity, -Infinity, -Infinity]

export const isWrittenIn = (element: EventTarget | null) => element instanceof Element && element.matches('textarea, input:not([type=checkbox], [type=radio], [type=file], [type=button], [type=range])')

/** What an extension writes comes as the same kind of event. */
let isOurs = false
export const quietly = (write: () => void) => {
  isOurs = true
  try {
    write()
  } finally {
    isOurs = false
  }
}
/** For every change to what's in a field: typed, pasted, cut, dictated. What's in a dialog goes with it. */
export const noteInput = ({target}: Event) => { if (!isOurs && isWrittenIn(target) && !(target as Element).closest('dialog')) typed++ }

const isModifier = ({key}: KeyboardEvent) => ['Shift', 'Control', 'Alt', 'Meta'].includes(key)

/** For every key that a person presses, before anything is done with it. */
export const noteKey = (event: KeyboardEvent, at: number) => {
  const {key, target} = event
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
