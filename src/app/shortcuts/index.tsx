import {useEffect, useMemo, useRef, useState} from 'react'
import {useRoomFacet, useShownRooms, useViewIn, useWholeChat} from '../context'
import {actionsAbout, doesApply, runAction} from '../actions'
import {actionsFacet, mainShortcutsFacet, shortcutKeysFacet, shortcutsFacet, type MessageAction, type Point, type Shortcut, type ShortcutPlace} from '../extensionPoints'
import {readRoute, RECOVERY, useRoute} from '../route'
import {Sheet} from '../Sheet'
import {mayInterrupt} from '../stayOpen'
import {bind, pick, pressed, type Bound} from './bind'
import {expectFocus, letGoOfRows, noteUse, takeFocus} from './focus'
import {isComposing, isMac} from './keys'
import {placeAt} from './place'
import './shortcuts.css'

export type {Bound} from './bind'
export {goTo} from './focus'
export {isComposing, showCombination} from './keys'

const ofAction = (action: MessageAction): Shortcut => {
  const at = ({message, chat, compose}: ShortcutPlace) => ({message: message!, chat, compose})
  return {
    id: action.id, label: action.label, keys: action.keys ?? [], group: 'On a message', where: 'message',
    applies: place => doesApply(action, at(place)),
    run: place => runAction(action, at(place)),
  }
}

/** What there is without the room, and what its extensions bring. What they take away is in neither. */
const useApart = <Item extends {id: string}>(point: Point<Item>, roomId: string | null) => {
  const [usual, here] = [useRoomFacet(point, null) as readonly Item[], useRoomFacet(point, roomId) as readonly Item[]]
  return useMemo(() => ({usual, own: here.filter(each => usual.includes(each)), ofRoom: here.filter(each => !usual.includes(each))}), [usual, here])
}

/** Every shortcut there is right now, in the conversation on the screen. */
export const useShortcuts = (): readonly Bound[] => {
  const {roomId} = useRoute()
  const main = useRoomFacet(mainShortcutsFacet, null)
  const [actions, shortcuts, keys] = [useApart(actionsFacet, roomId), useApart(shortcutsFacet, roomId), useApart(shortcutKeysFacet, roomId)]
  return useMemo(() => bind(
    main,
    {shortcuts: [...actionsAbout(actions.own, 'message').map(ofAction), ...shortcuts.own], keys: keys.usual},
    {shortcuts: [...actionsAbout(actions.ofRoom, 'message').map(ofAction), ...shortcuts.ofRoom], keys: keys.ofRoom},
  ), [main, actions, shortcuts, keys])
}

/** The first keys of a shortcut of achat's own, or of a message action, by its id. */
export const useKeysOf = () => {
  const shortcuts = useShortcuts()
  return (id: string) => shortcuts.find(shortcut => shortcut.id === id && !shortcut.ofRoom)?.combinations.at(0)
}

const SAID_MS = 5000

/** `by` is the shortcut that opened it, which closes it too. `nth` is the press that did, and
 *  tells it from the one before, which the browser says has closed only a moment after it did. */
type Shown = Parameters<ShortcutPlace['show']>[0] & {by: string; nth: number}

/** Mistakes in the code say nothing to people. */
const reasonOf = (error: unknown) => (error instanceof Error && !(error instanceof TypeError || error instanceof ReferenceError) ? error.message : 'That didn’t work.')

/** Listens to the keys, for as long as someone is signed in. */
export const Shortcuts = () => {
  const shortcuts = useShortcuts()
  const route = useRoute()
  const viewIn = useViewIn()
  const wholeChat = useWholeChat()
  const shownRooms = useShownRooms()
  const [shown, setShown] = useState<Shown | null>(null)
  const [said, setSaid] = useState('')
  const presses = useRef(0)
  const now = useRef({shortcuts, shown})
  useEffect(() => { now.current = {shortcuts, shown} })
  useEffect(() => setShown(null), [route]) // something in it led there

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // AltGr writes signs, and counts as Ctrl with Alt. Firefox says the same of a Mac's ⌥.
      if (!event.isTrusted || event.defaultPrevented || isComposing(event) || (!isMac() && event.getModifierState('AltGraph'))) return
      // Browsers press a button again and again while it's held, and by then the focus can be on another one: that of what the
      // first press opened. The space bar presses only when it's let go.
      if (event.repeat && event.key === 'Enter' && event.target instanceof Element && !event.target.matches('textarea')) return event.preventDefault()
      const {shortcuts, shown} = now.current
      const having = pressed(shortcuts, event)
      if (!having.length) return
      const route = readRoute(location.hash)
      // A new recovery key is only on that screen.
      if (route.screen === RECOVERY && !mayInterrupt()) return
      let by = ''
      const nth = ++presses.current
      const place = placeAt({
        target: document.activeElement, route, viewIn, wholeChat, rooms: shownRooms.current,
        show: sheet => setShown({by, nth, ...sheet}),
      })
      const shortcut = pick(having, place)
      if (!shortcut) return
      // The one it was pressed in may have closed over it, and that press was for it.
      const dialog = (event.target instanceof Element && event.target.closest('dialog')) || document.querySelector<HTMLDialogElement>('dialog[open]')
      if (dialog) {
        if (shortcut.id !== shown?.by) return
        event.preventDefault()
        if (!event.repeat) dialog.close()
        return
      }
      event.preventDefault()
      if (event.repeat && !shortcut.repeats) return
      by = shortcut.id
      const from = location.hash
      if (shortcut.where === 'message') expectFocus() // actions on messages go to a thread or a panel by themselves
      const failed = (error: unknown) => {
        console.warn(`The shortcut “${shortcut.id}” didn’t work`, error)
        setSaid(reasonOf(error))
      }
      try {
        Promise.resolve(shortcut.run(place)).catch(failed)
      } catch (error) {
        failed(error)
      }
      if (shortcut.where === 'message' && location.hash === from) takeFocus()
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
  }, [viewIn, wholeChat, shownRooms])

  useEffect(() => {
    if (!said) return
    const timer = setTimeout(() => setSaid(''), SAID_MS)
    return () => clearTimeout(timer)
  }, [said])

  return (
    <>
      {shown && <Sheet key={shown.nth} label={shown.label} wide={shown.wide} onClose={() => setShown(now => (now?.nth === shown.nth ? null : now))}>{close => <shown.Component close={close} />}</Sheet>}
      {said && <p className="toast shortcut-said" role="alert">{said}</p>}
    </>
  )
}
