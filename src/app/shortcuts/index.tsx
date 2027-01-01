import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {GONE} from '../actions'
import {useApart, useRoomFacet, useSheets, useShownRooms, useViewIn, useWholeChat} from '../context'
import {actionsFacet, keyOf, shortcutKeysFacet, type About} from '../extensionPoints'
import {hrefNow, RECOVERY, routeNow, useRoute} from '../route'
import {isDropped} from '../settled'
import {Sheet} from '../Sheet'
import {mayInterrupt} from '../stayOpen'
import {bind, pick, pressed, type Bound, type KeyAction} from './bind'
import {expectFocus, letGoOfRows, noteUse, takeFocus, wakeTextBox} from './focus'
import {noteKeyboard, notePointer} from './keyboards'
import {isComposing, isMac} from './keys'
import {entryOf} from './menu'
import {Missed} from './Missed'
import {hereAt, labelHere, runHere, type Here} from './place'
import './shortcuts.css'
import {noteFocus, noteKeys, noteMouse, typeAnywhere} from './typeAnywhere'
import {noteInput, noteKey} from './typing'

export type {Bound, KeyAction} from './bind'
export {goTo} from './focus'
export {isOnlyTouched, isToSend, keyboards} from './keyboards'
export {isComposing, showCombination} from './keys'
export {labelHere} from './place'
export {askTogether} from '../extensions/guard'

/** Every action that keys can reach right now, in the conversation on the screen. */
export const useShortcuts = (): readonly Bound[] => {
  const {roomId} = useRoute()
  const [actions, keys, before] = [useApart(actionsFacet, roomId), useApart(shortcutKeysFacet, roomId), useRoomFacet(actionsFacet, null)]
  return useMemo(() => bind({actions: actions.own, keys: keys.own}, {actions: actions.ofRoom, keys: keys.ofRoom}, isMac(), before), [actions, keys, before])
}

/** The first keys of an action of achat's own. */
export const useKeysOf = () => {
  const shortcuts = useShortcuts()
  return (about: About, id: string) => shortcuts.find(({action, ofRoom}) => action.about === about && action.id === id && !ofRoom)?.combinations.at(0)
}

const SAID_MS = 5000

/** Mistakes in the code say nothing to people. */
const reasonOf = (error: unknown) => (error instanceof Error && !(error instanceof TypeError || error instanceof ReferenceError) ? error.message : 'That didn’t work.')

/** Where the person was when keys opened the sheet this is in, and what runs an action there, exactly as keys do. */
interface Reached {
  here: Here
  /** `label` is what they picked it by, which can mean something else by now. `event` is what they did for it, because code
   *  can press a button, too. */
  run(action: KeyAction, label: string, event: Event): void
}
const ReachedContext = createContext<Reached | null>(null)
export const useReached = (): Reached | null => useContext(ReachedContext)

/** Listens to the keys, and shows what actions open and why one didn't work, however they were reached. It's there for as long as someone is signed in. */
export const Shortcuts = () => {
  const shortcuts = useShortcuts()
  const route = useRoute()
  const viewIn = useViewIn()
  const wholeChat = useWholeChat()
  const shownRooms = useShownRooms()
  const sheets = useSheets()
  const shown = useSyncExternalStore(sheets.subscribe, sheets.shown)
  const [said, setSaid] = useState('')
  const now = useRef(shortcuts)
  useEffect(() => { now.current = shortcuts })
  useEffect(() => sheets.movedTo(hrefNow()), [sheets, route])

  useEffect(() => sheets.onFailed(error => setSaid(reasonOf(error))), [sheets])

  const run = useCallback((action: KeyAction, here: Here) => {
    const from = location.hash
    if (action.about === 'message') expectFocus() // actions on messages go to a thread or a panel by themselves
    runHere(action, here, sheets).catch(error => {
      console.warn(`“${action.id}” didn’t work`, error)
      sheets.failed(error)
    })
    if (action.about === 'message' && location.hash === from) takeFocus()
  }, [sheets])
  const reached = useMemo((): Reached | null => {
    const here = shown?.by?.here
    return here ? {here, run: (action, label, event) => {
      if (!event.isTrusted) return
      const isStillThere = now.current.some(bound => bound.action === action) && labelHere(action, here) === label
      if (isStillThere) run(action, here)
      else setSaid(GONE)
    }} : null
  }, [shown, run])

  useEffect(() => {
    /** What the keys that are held began, and in which conversation. What's about all of achat can go on in the next one. */
    let began: {action: KeyAction; roomId: string | null; threadId: string | null} | null = null
    const onKeyDown = (event: KeyboardEvent) => {
      const held = event.repeat ? began : null
      began = null
      if (!event.isTrusted || event.defaultPrevented || isComposing(event)) return
      // AltGr writes signs, and counts as Ctrl with Alt. Firefox says the same of a Mac's ⌥.
      if (!isMac() && event.getModifierState('AltGraph')) return typeAnywhere(event)
      // Browsers press a button again and again while it's held, and by then the focus can be on another one: that of what the
      // first press opened. The space bar presses only when it's let go.
      if (event.repeat && event.key === 'Enter' && event.target instanceof Element && !event.target.matches('textarea')) return event.preventDefault()
      const having = pressed(now.current, event)
      if (!having.length) return typeAnywhere(event)
      const route = routeNow()
      // A new recovery key is only on that screen.
      if (route.screen === RECOVERY && !mayInterrupt()) return
      const hereFrom = (target: Element | null) => hereAt({target, route, viewIn, wholeChat, rooms: shownRooms.current})
      // The one it was pressed in may have closed over it, and that press was for it.
      const dialog = (event.target instanceof Element && event.target.closest('dialog')) || document.querySelector<HTMLDialogElement>('dialog[open]')
      const entry = dialog?.open && entryOf(dialog, having, event)
      if (entry) {
        event.preventDefault()
        if (event.repeat) return
        dialog.close() // first, because nothing under it can take the focus while it's open
        wakeTextBox()
        return run(entry.action, {...hereFrom(entry.row), messageId: entry.row.dataset.id ?? null})
      }
      const here = hereFrom(document.activeElement)
      const action = pick(having, here)?.action
      if (!action) return typeAnywhere(event)
      if (dialog && !(action.about === 'app' && action.overSheets)) {
        if (keyOf(action) !== sheets.shown()?.by?.id) return
        event.preventDefault()
        if (!event.repeat) dialog.close()
        return
      }
      event.preventDefault()
      const isHeldHere = held?.action === action && (action.about === 'app' || (held.roomId === here.roomId && held.threadId === here.threadId))
      if (event.repeat && !(action.repeats && isHeldHere)) return
      began = {action, roomId: here.roomId, threadId: here.threadId}
      run(action, here)
    }
    const note = (event: KeyboardEvent) => {
      if (!event.isTrusted) return
      noteKey(event, event.timeStamp)
      noteKeys(event)
      noteKeyboard(event)
    }
    const onFocus = (event: Event) => {
      noteUse(event)
      noteFocus(event)
    }
    const onInput = (event: Event) => { if (event.isTrusted) noteInput(event) }
    const onPointerDown = (event: PointerEvent) => {
      if (isDropped(event)) return // or a double click would keep the cursor from what the first half opens
      noteUse(event)
      noteMouse(event)
      takeFocus()
      letGoOfRows()
    }
    const onPointer = (event: PointerEvent) => { if (event.isTrusted) notePointer(event) }
    addEventListener('keydown', note, true)
    addEventListener('input', onInput, true)
    addEventListener('keydown', onKeyDown)
    addEventListener('pointerdown', onPointerDown, true)
    addEventListener('pointerdown', onPointer, true)
    addEventListener('pointermove', onPointer, true)
    addEventListener('focusin', onFocus)
    return () => {
      removeEventListener('keydown', note, true)
      removeEventListener('input', onInput, true)
      removeEventListener('keydown', onKeyDown)
      removeEventListener('pointerdown', onPointerDown, true)
      removeEventListener('pointerdown', onPointer, true)
      removeEventListener('pointermove', onPointer, true)
      removeEventListener('focusin', onFocus)
    }
  }, [viewIn, wholeChat, shownRooms, sheets, run])

  useEffect(() => {
    if (!said) return
    const timer = setTimeout(() => setSaid(''), SAID_MS)
    return () => clearTimeout(timer)
  }, [said])

  return (
    <>
      {shown && <Sheet key={shown.nth} label={shown.label} wide={shown.wide} onClose={() => {
        sheets.closed(shown.nth)
        if (shown.by) wakeTextBox()
      }}>{close => <ReachedContext value={reached}><shown.Component close={() => {
        close()
        if (shown.by) wakeTextBox() // before whatever comes next
      }} /></ReachedContext>}</Sheet>}
      <Missed />
      {said && <p className="toast shortcut-said" role="alert">{said}</p>}
    </>
  )
}
