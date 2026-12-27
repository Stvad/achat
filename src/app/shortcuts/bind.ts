import type {MainShortcut, MainShortcutPlace, Shortcut, ShortcutKeys} from '../extensionPoints'
import {isMac, isPressed, needsModifier, parseKeys, type Combination, type Press} from './keys'

/** A shortcut with the keys it has in the end. */
export interface Bound extends MainShortcut {
  combinations: readonly Combination[]
  /** It's for getting around. */
  main: boolean
  /** It comes from an extension of the room, which can call it anything. */
  ofRoom: boolean
  /** Its keys do, though it may be one of achat's. */
  hasRoomsKeys: boolean
}

interface Contributed {
  shortcuts: readonly Shortcut[]
  keys: readonly ShortcutKeys[]
}

const listOf = (keys: Shortcut['keys']) => (typeof keys === 'string' ? [keys] : keys)
const nameOf = (combination: Combination) => JSON.stringify(combination)

/** For the browser, and for any text. With ⌘V or ⌘R, nobody expects to do something in a room. */
const KEPT_FREE = [
  ...['A', 'C', 'V', 'X', 'Y', 'Z', 'Shift+V', 'Shift+Z', 'L', 'N', 'Q', 'R', 'T', 'W', 'Shift+N', 'Shift+R', 'Shift+T', 'Shift+W', '[', ']'].map(keys => `Mod+${keys}`),
  'F5', 'Alt+ArrowLeft', 'Alt+ArrowRight',
]
const isKeptFree = (combination: Combination, where: Shortcut['where'], mac: boolean) =>
  !(where === 'message' && combination.key === 'c') && KEPT_FREE.some(keys => nameOf(parseKeys(keys, mac)!) === nameOf(combination))

/** A letter alone may do something only on a message that has the focus. Anywhere else, someone may be writing. And a room
 *  can't take what a page can't be used without, such as Enter and the arrows. */
const isAllowed = (combination: Combination, where: Shortcut['where'], byRoom: boolean, mac: boolean) =>
  combination.key !== 'Tab' && (where === 'message' || !needsModifier(combination, byRoom)) && !(byRoom && isKeptFree(combination, where, mac))

const combinationsOf = ({id, where}: MainShortcut, keys: Shortcut['keys'], byRoom: boolean, mac: boolean) => {
  const found = new Map<string, Combination>()
  for (const each of listOf(keys)) {
    const combination = parseKeys(each, mac)
    if (combination && isAllowed(combination, where, byRoom, mac)) found.set(nameOf(combination), combination)
    else console.warn(`“${each}” can’t be the keys of the shortcut “${id}”`)
  }
  return [...found.values()]
}

/**
 * All shortcuts, those that go first at the beginning. A room's extensions come before the app, and replace what has
 * the same id, but nothing that's for getting around: people have to find the way out of every room with the same keys.
 * Keys that someone chose go before those a shortcut came with.
 */
export const bind = (main: readonly MainShortcut[], own: Contributed, room: Contributed, mac = isMac()): readonly Bound[] => {
  const isMain = (id: string) => main.some(shortcut => shortcut.id === id)
  const roomsKeys = (id: string) => (isMain(id) ? undefined : room.keys.findLast(keys => keys.id === id))
  const chosenKeys = (id: string) => (roomsKeys(id) ?? own.keys.findLast(keys => keys.id === id))?.keys
  const ofRoom = room.shortcuts.filter(({id}) => !isMain(id)).map(shortcut => ({...shortcut, where: shortcut.where ?? 'conversation' as const}))
  const others = own.shortcuts.filter(({id}) => !ofRoom.some(shortcut => shortcut.id === id))
  const inOrder = (shortcuts: readonly MainShortcut[], is: Pick<Bound, 'main' | 'ofRoom'>): Bound[] => shortcuts.toReversed()
    .sort((a, b) => Number(!!chosenKeys(b.id)) - Number(!!chosenKeys(a.id)))
    .map(shortcut => {
      const hasRoomsKeys = is.ofRoom || !!roomsKeys(shortcut.id)
      return {...shortcut, ...is, hasRoomsKeys, combinations: combinationsOf(shortcut, chosenKeys(shortcut.id) ?? shortcut.keys, hasRoomsKeys, mac)}
    })
  const first = inOrder(main, {main: true, ofRoom: false})
  // Those can never do anything.
  const taken = new Set(first.flatMap(({where, applies, combinations}) => (where || applies ? [] : combinations.map(nameOf))))
  return [...first, ...[...inOrder(ofRoom, {main: false, ofRoom: true}), ...inOrder(others, {main: false, ofRoom: false})]
    .map(bound => ({...bound, combinations: bound.combinations.filter(combination => !taken.has(nameOf(combination)))}))]
}

const isAt = ({where}: Pick<Shortcut, 'where'>, {chat, roomId, message, writing}: MainShortcutPlace) => {
  switch (where) {
    case undefined: return true
    case 'message': return message !== null
    case 'writing': return writing !== null
    case 'conversation': return roomId !== null && chat.room(roomId)?.invited === false
  }
}

const applies = (shortcut: MainShortcut, place: MainShortcutPlace) => {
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
  // On a German keyboard, ⌘⇧7 is also how ⌘/ is pressed. There a room's own ⌘⇧7 mustn't take the way out.
  const [exactly, all] = [having(true), having(false)]
  const isWayOut = (shortcut: Bound) => shortcut.main && !exactly.includes(shortcut)
  return [...new Set([...(all.some(isWayOut) ? [...exactly.filter(({hasRoomsKeys}) => !hasRoomsKeys), ...all.filter(isWayOut)] : []), ...exactly, ...all])]
}

/** Which of them it is there. Null leaves the keys to the browser. */
export const pick = (shortcuts: readonly Bound[], place: MainShortcutPlace): Bound | null => shortcuts.find(shortcut => applies(shortcut, place)) ?? null
