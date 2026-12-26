import type {Shortcut, ShortcutKeys, ShortcutPlace} from '../extensionPoints'
import {isMac, isPressed, needsModifier, parseKeys, type Combination, type Press} from './keys'

/** A shortcut with the keys it has in the end. */
export interface Bound extends Shortcut {
  combinations: readonly Combination[]
  /** It comes from an extension of the room, which can call it anything. */
  ofRoom: boolean
}

interface Contributed {
  shortcuts: readonly Shortcut[]
  keys: readonly ShortcutKeys[]
}

const listOf = (keys: Shortcut['keys']) => (typeof keys === 'string' ? [keys] : keys)
const nameOf = (combination: Combination) => JSON.stringify(combination)

/** A letter alone may do something only on a message that has the focus. Anywhere else, someone may be writing. And a room
 *  can't take what a page can't be used without, such as Enter and the arrows. */
const isAllowed = (combination: Combination, {where}: Shortcut, byRoom: boolean) =>
  combination.key !== 'Tab' && (where === 'message' || !needsModifier(combination, byRoom))

const combinationsOf = (shortcut: Shortcut, keys: Shortcut['keys'], byRoom: boolean, mac: boolean) => {
  const found = new Map<string, Combination>()
  for (const each of listOf(keys)) {
    const combination = parseKeys(each, mac)
    if (combination && isAllowed(combination, shortcut, byRoom)) found.set(nameOf(combination), combination)
    else console.warn(`“${each}” can’t be the keys of the shortcut “${shortcut.id}”`)
  }
  return [...found.values()]
}

/**
 * All shortcuts, those that go first at the beginning. A room's extensions come before the app, and replace what has
 * the same id, but nothing that is there `always`: people have to find the way out of every room with the same keys.
 * Keys that someone chose go before those a shortcut came with.
 */
export const bind = (own: Contributed, room: Contributed, mac = isMac()): readonly Bound[] => {
  const roomsKeys = ({id, always}: Shortcut) => (always ? undefined : room.keys.findLast(keys => keys.id === id))
  const chosenKeys = (shortcut: Shortcut) => (roomsKeys(shortcut) ?? own.keys.findLast(keys => keys.id === shortcut.id))?.keys
  const isAlways = (id: string) => own.shortcuts.some(shortcut => shortcut.id === id && shortcut.always)
  const ofRoom = room.shortcuts.filter(({id}) => !isAlways(id)).map(shortcut => ({...shortcut, always: false}))
  const others = own.shortcuts.filter(({id}) => !ofRoom.some(shortcut => shortcut.id === id))
  const inOrder = (shortcuts: readonly Shortcut[], isRooms = false): Bound[] => shortcuts.toReversed()
    .sort((a, b) => Number(!!chosenKeys(b)) - Number(!!chosenKeys(a)))
    .map(shortcut => ({...shortcut, ofRoom: isRooms, combinations: combinationsOf(shortcut, chosenKeys(shortcut) ?? shortcut.keys, isRooms || !!roomsKeys(shortcut), mac)}))
  const always = inOrder(others.filter(shortcut => shortcut.always))
  // Those can never do anything.
  const taken = new Set(always.flatMap(({where, applies, combinations}) => (where || applies ? [] : combinations.map(nameOf))))
  return [...always, ...[...inOrder(ofRoom, true), ...inOrder(others.filter(shortcut => !shortcut.always))]
    .map(bound => ({...bound, combinations: bound.combinations.filter(combination => !taken.has(nameOf(combination)))}))]
}

const isAt = ({where}: Shortcut, {chat, roomId, message, writing}: ShortcutPlace) => {
  switch (where) {
    case undefined: return true
    case 'message': return message !== null
    case 'writing': return writing !== null
    case 'conversation': return roomId !== null && chat.room(roomId)?.invited === false
  }
}

const applies = (shortcut: Shortcut, place: ShortcutPlace) => {
  try {
    return isAt(shortcut, place) && (shortcut.applies?.(place) ?? true)
  } catch (error) {
    console.warn(`The shortcut “${shortcut.id}” couldn’t judge where it is`, error)
    return false
  }
}

/** Those that have these keys, the ones that go first at the beginning. */
export const pressed = (shortcuts: readonly Bound[], press: Press, mac = isMac()): readonly Bound[] => {
  const having = (exactly: boolean) => shortcuts.filter(({combinations}) => combinations.some(wanted => isPressed(wanted, press, {mac, exactly})))
  // On a German keyboard, ⌘⇧7 is also how ⌘/ is pressed.
  return [...new Set([...having(true), ...having(false)])]
}

/** Which of them it is there. Null leaves the keys to the browser. */
export const pick = (shortcuts: readonly Bound[], place: ShortcutPlace): Bound | null => shortcuts.find(shortcut => applies(shortcut, place)) ?? null
