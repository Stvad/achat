import {doesApply} from '../actions'
import {actionsFacet, keyOf, openToOf, type About, type Action, type ActionOn, type Fixed, type ShortcutKeys, type Subjects} from '../extensionPoints'
import {isMac, isPressed, needsModifier, parseKeys, type Combination, type Press} from './keys'
import {appliesHere, type Here} from './place'

/** Those that keys can reach. Nobody could tell which person they'd mean. */
export type KeyAction = Exclude<Action, {about: 'person'}> & Fixed

/** An action with the keys it has in the end. */
export interface Bound {
  action: KeyAction
  combinations: readonly Combination[]
  /** It comes from an extension of the room, which can call it anything. */
  ofRoom: boolean
  /** Its keys do, though it may be one of achat's. */
  hasRoomsKeys: boolean
  /** Where it came among the others, whatever keys it has. */
  nth: number
}

interface Contributed {
  actions: readonly (Action & Fixed)[]
  keys: readonly ShortcutKeys[]
}

type Wanted = NonNullable<KeyAction['keys']>
const listOf = (keys: Wanted) => (typeof keys === 'string' ? [keys] : keys)
const nameOf = (combination: Combination) => JSON.stringify(combination)
const hasNoPerson = (action: Action & Fixed): action is KeyAction => action.about !== 'person'

/** For the browser, and for any text. With ⌘V or ⌘R, nobody expects to do something in a room. */
const KEPT_FREE = [
  ...['A', 'C', 'V', 'X', 'Y', 'Z', 'Shift+V', 'Shift+Z', 'L', 'N', 'Q', 'R', 'T', 'W', 'Shift+N', 'Shift+R', 'Shift+T', 'Shift+W', '[', ']'].map(keys => `Mod+${keys}`),
  'F5', 'Alt+ArrowLeft', 'Alt+ArrowRight',
]
const isKeptFree = (combination: Combination, about: About, mac: boolean) =>
  !(about === 'message' && combination.key === 'c') && KEPT_FREE.some(keys => nameOf(parseKeys(keys, mac)!) === nameOf(combination))

/** A letter alone may do something only on a message that has the focus. Anywhere else, someone may be writing. And a room
 *  can't take what a page can't be used without, such as Enter and the arrows. */
const isAllowed = (combination: Combination, about: About, byRoom: boolean, mac: boolean) =>
  combination.key !== 'Tab' && (about === 'message' || !needsModifier(combination, byRoom)) && !(byRoom && isKeptFree(combination, about, mac))

const combinationsOf = ({id, about}: KeyAction, keys: Wanted, byRoom: boolean, mac: boolean) => {
  const found = new Map<string, Combination>()
  for (const each of listOf(keys)) {
    const combination = parseKeys(each, mac)
    if (combination && isAllowed(combination, about, byRoom, mac)) found.set(nameOf(combination), combination)
    else console.warn(`“${each}” can’t be the keys of “${id}”`)
  }
  return [...found.values()]
}

/**
 * All actions that keys can reach, those that go first at the beginning. What's `fixed` comes before all others: people have
 * to find the way out of every room with the same keys. Then those of a room's extensions, then the rest. Keys that someone
 * chose go before those an action came with. `own` is what the room has no hand in, and `before` what there is without the room.
 */
export const bind = (own: Contributed, room: Contributed, mac = isMac(), before: readonly (Action & Fixed)[] = own.actions): readonly Bound[] => {
  const isRoomsToChange = (action: KeyAction) => !action.fixed && openToOf(actionsFacet, action) === 'room'
  const roomsKeys = (action: KeyAction) => (isRoomsToChange(action) ? room.keys.findLast(({id}) => id === action.id) : undefined)
  /** A person chose keys for what they knew, not for something of the room's that has the same id beside it. */
  const ownKeys = (action: KeyAction, ofRoom: boolean) => (ofRoom && own.actions.some(({id}) => id === action.id) ? undefined : own.keys.findLast(({id}) => id === action.id))
  const chosenKeys = (action: KeyAction, ofRoom: boolean) => (roomsKeys(action) ?? ownKeys(action, ofRoom))?.keys
  const inOrder = (actions: readonly (Action & Fixed)[], ofRoom: boolean): Bound[] => actions.filter(hasNoPerson).map((action, nth) => ({action, nth})).toReversed()
    .sort((a, b) => Number(!!chosenKeys(b.action, ofRoom)) - Number(!!chosenKeys(a.action, ofRoom)))
    .map(({action, nth}) => {
      const hasRoomsKeys = ofRoom || !!roomsKeys(action)
      return {action, nth, ofRoom, hasRoomsKeys, combinations: combinationsOf(action, chosenKeys(action, ofRoom) ?? action.keys ?? [], hasRoomsKeys, mac)}
    })
  const sameIn = <One extends {id: string; about: About}>(actions: readonly One[], action: Action): One | undefined => actions.find(each => keyOf(each) === keyOf(action))
  /** What the room made of an action can't have keys such as Escape. If it still asks for them, they stay with ours: in the same place,
   *  for the same thing, and only where both apply. */
  const withWhatsLeft = ({action, combinations, ...bound}: Bound): Bound[] => {
    const changed = sameIn(room.actions.filter(hasNoPerson), action)!
    const [asked, given] = [false, true].map(byRoom => combinationsOf(changed, chosenKeys(changed, true) ?? changed.keys ?? [], byRoom, mac).map(nameOf))
    const applies = (at: Subjects[About]) => [action, changed].every(each => doesApply(each as ActionOn<About>, at))
    const left = combinations.filter(each => asked.includes(nameOf(each)) && !given.includes(nameOf(each)))
    return left.length ? [{...bound, action: {...action, applies, notIn: [...action.notIn ?? [], 'jump']} as KeyAction, combinations: left}] : []
  }
  const all = [...before.flatMap(each => (own.actions.includes(each) ? each : sameIn(own.actions, each) ?? (sameIn(room.actions, each) ? each : []))), ...own.actions.filter(each => !sameIn(before, each))]
  const ours = inOrder(all, false).flatMap(bound => (sameIn(own.actions, bound.action) ? [bound] : withWhatsLeft(bound)))
  const first = ours.filter(({action}) => action.fixed)
  // Those can never do anything.
  const taken = new Set(first.flatMap(({action: {about, applies}, combinations}) => (about !== 'app' || applies ? [] : combinations.map(nameOf))))
  return [...first, ...[...inOrder(room.actions, true), ...ours.filter(({action}) => !action.fixed)]
    .map(bound => ({...bound, combinations: bound.combinations.filter(combination => !taken.has(nameOf(combination)))}))]
}

/** Those that have these keys, the ones that go first at the beginning. */
export const pressed = (all: readonly Bound[], press: Press, mac = isMac()): readonly Bound[] => {
  const having = (exactly: boolean) => all.filter(({combinations}) => combinations.some(wanted => isPressed(wanted, press, {mac, exactly})))
  // On a German keyboard, ⌘⇧7 is also how ⌘/ is pressed. There a room's own ⌘⇧7 mustn't take the way out.
  const [exactly, others] = [having(true), having(false)]
  const isWayOut = (bound: Bound) => !!bound.action.fixed && !exactly.includes(bound)
  return [...new Set([...(others.some(isWayOut) ? [...exactly.filter(({hasRoomsKeys}) => !hasRoomsKeys), ...others.filter(isWayOut)] : []), ...exactly, ...others])]
}

/** Which of them it is there. Null leaves the keys to the browser. */
export const pick = (all: readonly Bound[], here: Here): Bound | null => all.find(({action}) => appliesHere(action, here)) ?? null
