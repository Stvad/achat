import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {useApart, useSheets, useShownRooms, useViewIn, useWholeChat} from '../context'
import {actionsFacet, keyOf, shortcutKeysFacet, type About} from '../extensionPoints'
import {readRoute, RECOVERY, useRoute} from '../route'
import {Sheet} from '../Sheet'
import {mayInterrupt} from '../stayOpen'
import {bind, pick, pressed, type Bound, type KeyAction} from './bind'
import {expectFocus, letGoOfRows, noteUse, takeFocus} from './focus'
import {isComposing, isMac} from './keys'
import {hereAt, runHere} from './place'
import './shortcuts.css'

export type {Bound, KeyAction} from './bind'
export {goTo} from './focus'
export {isComposing, showCombination} from './keys'

/** Every action that keys can reach right now, in the conversation on the screen. */
export const useShortcuts = (): readonly Bound[] => {
  const {roomId} = useRoute()
  const [actions, keys] = [useApart(actionsFacet, roomId), useApart(shortcutKeysFacet, roomId)]
  return useMemo(() => bind({actions: actions.own, keys: keys.own}, {actions: actions.ofRoom, keys: keys.ofRoom}), [actions, keys])
}

/** The first keys of an action of achat's own. */
export const useKeysOf = () => {
  const shortcuts = useShortcuts()
  return (about: About, id: string) => shortcuts.find(({action, ofRoom}) => action.about === about && action.id === id && !ofRoom)?.combinations.at(0)
}

const SAID_MS = 5000

/** Mistakes in the code say nothing to people. */
const reasonOf = (error: unknown) => (error instanceof Error && !(error instanceof TypeError || error instanceof ReferenceError) ? error.message : 'That didn’t work.')

/** Listens to the keys, for as long as someone is signed in. */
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
  useEffect(() => sheets.close(), [sheets, route]) // something in it led there

  useEffect(() => {
    /** What the keys that are held began, and in which conversation. */
    let began: {action: KeyAction; roomId: string | null; threadId: string | null} | null = null
    const onKeyDown = (event: KeyboardEvent) => {
      const held = event.repeat ? began : null
      began = null
      // AltGr writes signs, and counts as Ctrl with Alt. Firefox says the same of a Mac's ⌥.
      if (!event.isTrusted || event.defaultPrevented || isComposing(event) || (!isMac() && event.getModifierState('AltGraph'))) return
      // Browsers press a button again and again while it's held, and by then the focus can be on another one: that of what the
      // first press opened. The space bar presses only when it's let go.
      if (event.repeat && event.key === 'Enter' && event.target instanceof Element && !event.target.matches('textarea')) return event.preventDefault()
      const having = pressed(now.current, event)
      if (!having.length) return
      const route = readRoute(location.hash)
      // A new recovery key is only on that screen.
      if (route.screen === RECOVERY && !mayInterrupt()) return
      const here = hereAt({target: document.activeElement, route, viewIn, wholeChat, rooms: shownRooms.current})
      const action = pick(having, here)?.action
      if (!action) return
      // The one it was pressed in may have closed over it, and that press was for it.
      const dialog = (event.target instanceof Element && event.target.closest('dialog')) || document.querySelector<HTMLDialogElement>('dialog[open]')
      if (dialog) {
        if (keyOf(action) !== sheets.shown()?.by) return
        event.preventDefault()
        if (!event.repeat) dialog.close()
        return
      }
      event.preventDefault()
      const isHeldHere = held?.action === action && held.roomId === here.roomId && held.threadId === here.threadId
      if (event.repeat && !(action.repeats && isHeldHere)) return
      began = {action, roomId: here.roomId, threadId: here.threadId}
      const from = location.hash
      if (action.about === 'message') expectFocus() // actions on messages go to a thread or a panel by themselves
      runHere(action, here, sheets).catch(error => {
        console.warn(`“${action.id}” didn’t work`, error)
        setSaid(reasonOf(error))
      })
      if (action.about === 'message' && location.hash === from) takeFocus()
    }
    const onPointerDown = (event: Event) => {
      noteUse(event)
      takeFocus()
      letGoOfRows()
    }
    addEventListener('keydown', onKeyDown)
    addEventListener('pointerdown', onPointerDown, true)
    addEventListener('focusin', noteUse)
    return () => {
      removeEventListener('keydown', onKeyDown)
      removeEventListener('pointerdown', onPointerDown, true)
      removeEventListener('focusin', noteUse)
    }
  }, [viewIn, wholeChat, shownRooms, sheets])

  useEffect(() => {
    if (!said) return
    const timer = setTimeout(() => setSaid(''), SAID_MS)
    return () => clearTimeout(timer)
  }, [said])

  return (
    <>
      {shown && <Sheet key={shown.nth} label={shown.label} wide={shown.wide} onClose={() => sheets.closed(shown.nth)}>{close => <shown.Component close={close} />}</Sheet>}
      {said && <p className="toast shortcut-said" role="alert">{said}</p>}
    </>
  )
}
