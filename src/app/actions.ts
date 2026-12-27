import type {SheetAction} from './ActionSheet'
import type {ComposerMode} from './composers'
import {useComposers, useFacet, useRoomFacet, useSheets} from './context'
import {actionsFacet, judge, type About, type Action, type ActionOn, type Means, type Place, type Subjects} from './extensionPoints'
import {inOrder} from './inOrder'
import {conversationAt, textBoxIn} from './shortcuts/focus'
import {whileHere, writeIn} from './shortcuts/place'

export type ActionAbout<Of extends About> = Extract<Action, {about: Of}>

export const actionsAbout = <Of extends About>(actions: readonly Action[], about: Of): readonly ActionAbout<Of>[] =>
  actions.filter((action): action is ActionAbout<Of> => action.about === about)
/** Those there are where it's drawn, with everything that others made of them. Not kept anywhere, or it would miss a change. */
export const useActions = <Of extends About>(about: Of): readonly ActionAbout<Of>[] => actionsAbout(useFacet(actionsFacet), about)
/** For something about a room that isn't drawn inside it. An extension can be for that one only. */
export const useActionsIn = <Of extends About>(roomId: string, about: Of): readonly ActionAbout<Of>[] => actionsAbout(useRoomFacet(actionsFacet, roomId), about)

export const doesApply = <Of extends About>(action: ActionOn<Of>, at: Subjects[Of]): boolean => judge(() => action.applies?.(at) ?? true)
export const labelOf = <Of extends About>({label}: ActionOn<Of>, at: Subjects[Of]): string => (typeof label === 'function' ? label(at) : label)

export const isInMenu = <Of extends About>({notIn}: ActionOn<Of>): boolean => !notIn?.includes('menu')

export const GONE = 'That isn’t possible any more.'
/** The one way to run an action, from a menu, a swipe, keys or a button. Rejects with the reason if it doesn't work. What it
 *  was offered for can have changed meanwhile. */
export const runAction = async <Of extends About>(action: ActionOn<Of>, at: Place<Of>): Promise<void> => {
  if (!doesApply(action, at)) throw new Error(GONE)
  await action.run(at)
}

/** What an action on a message can use that isn't reached with keys. Call what it gives when the action starts: what that does later
 *  is for where the person was then. After a tap, nothing takes the focus that nobody is about to write in, or a phone would show its keyboard. */
export const useMeans = (roomId: string): (() => Means['message']) => {
  const [composers, sheets] = [useComposers(), useSheets()]
  return () => {
    const box = textBoxIn(conversationAt(null))
    return whileHere({
      open: (href: string) => { location.hash = href },
      compose: (mode: ComposerMode) => composers.start(roomId, mode),
      write: (words: string) => writeIn(box, words, composers, roomId),
    }, sheets)
  }
}

/** For an `ActionSheet`: those that apply, in their order. `placeOf` gives what they can use, which can include closing it. */
export const menuOf = <Of extends About>(actions: readonly ActionOn<Of>[], at: Subjects[Of], placeOf: (close: () => void) => Place<Of>): readonly SheetAction[] =>
  inOrder(actions).filter(action => isInMenu(action) && doesApply(action, at)).map(action => ({
    id: action.id, label: labelOf(action, at), destructive: action.destructive, run: close => runAction(action, placeOf(close)),
  }))
