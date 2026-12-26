import {useEffect, useMemo, useRef, useState} from 'react'
import {useFacet, useRoomFacet, useShownRooms, useViewIn, useWholeChat} from '../context'
import {messageActionsFacet, shortcutKeysFacet, shortcutsFacet, type MessageAction, type Shortcut, type ShortcutPlace} from '../extensionPoints'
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

const ofAction = ({id, label, keys = [], applies, run}: MessageAction): Shortcut => ({
  id, label, keys, group: 'On a message', where: 'message',
  applies: ({message, chat}) => applies?.(message!, chat) ?? true,
  run: ({message, chat, compose}) => run(message!, {chat, compose}),
})

const split = <Item,>(all: readonly Item[], everywhere: readonly Item[]) => ({own: all.filter(each => everywhere.includes(each)), ofRoom: all.filter(each => !everywhere.includes(each))})

/** Every shortcut there is right now, in the conversation on the screen. */
export const useShortcuts = (): readonly Bound[] => {
  const {roomId} = useRoute()
  const [actions, allActions] = [useFacet(messageActionsFacet), useRoomFacet(messageActionsFacet, roomId)]
  const [shortcuts, allShortcuts] = [useFacet(shortcutsFacet), useRoomFacet(shortcutsFacet, roomId)]
  const [keys, allKeys] = [useFacet(shortcutKeysFacet), useRoomFacet(shortcutKeysFacet, roomId)]
  return useMemo(() => {
    // What a room's extension changed counts as the room's. What it switched off is in neither.
    const [actionsHere, shortcutsHere, keysHere] = [split(allActions, actions), split(allShortcuts, shortcuts), split(allKeys, keys)]
    return bind(
      {shortcuts: [...actionsHere.own.map(ofAction), ...shortcutsHere.own], keys: keysHere.own},
      {shortcuts: [...actionsHere.ofRoom.map(ofAction), ...shortcutsHere.ofRoom], keys: keysHere.ofRoom},
    )
  }, [actions, shortcuts, keys, allActions, allShortcuts, allKeys])
}

/** The first keys of a shortcut of achat's own, or of a message action, by its id. */
export const useKeysOf = () => {
  const shortcuts = useShortcuts()
  return (id: string) => shortcuts.find(shortcut => shortcut.id === id && !shortcut.ofRoom)?.combinations.at(0)
}

const SAID_MS = 5000

/** `by` is the shortcut that opened it, which closes it too. */
type Shown = Parameters<ShortcutPlace['show']>[0] & {by: string}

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
  const now = useRef({shortcuts, shown})
  useEffect(() => { now.current = {shortcuts, shown} })
  useEffect(() => setShown(null), [route]) // something in it led there

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // AltGr writes signs, and counts as Ctrl with Alt. Firefox says the same of a Mac's ⌥.
      if (event.defaultPrevented || isComposing(event) || (!isMac() && event.getModifierState('AltGraph'))) return
      const {shortcuts, shown} = now.current
      const having = pressed(shortcuts, event)
      if (!having.length) return
      const route = readRoute(location.hash)
      // A new recovery key is only on that screen.
      if (route.screen === RECOVERY && !mayInterrupt()) return
      let by = ''
      const place = placeAt({
        target: document.activeElement, route, viewIn, wholeChat, rooms: shownRooms.current,
        show: sheet => setShown({by, ...sheet}),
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
      {shown && <Sheet key={shown.by} label={shown.label} wide={shown.wide} onClose={() => setShown(null)}>{close => <shown.Component close={close} />}</Sheet>}
      {said && <p className="toast shortcut-said" role="alert">{said}</p>}
    </>
  )
}
