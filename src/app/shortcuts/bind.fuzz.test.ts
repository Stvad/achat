import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {actionsFacet, openToOf, type Action, type Fixed} from '../extensionPoints'
import {bind, pick, pressed, type Bound} from './bind'
import {isPressed, type Press} from './keys'
import type {Here} from './place'

// Whatever keys achat, the person and a room's extensions give to their actions, in whatever order: a room never takes a
// way out of it, and of several for the same keys it's always clear which goes first.

const OWN = ['a', 'b', 'c']
const ABOUT = ['app', 'message', 'openRoom', 'room', 'writing']
/** The sign is there more often, because only with one do keys fit without being exactly those. */
const KEYS = ['Mod+/', 'Mod+/', 'Mod+/', 'Mod+Shift+/', 'Mod+Shift+7', 'Mod+7', 'Mod+K', 'F8', 'Escape']
const press = (key: string, code: string, {metaKey = true, shiftKey = false} = {}): Press => ({key, code, metaKey, shiftKey, ctrlKey: false, altKey: false})
const PRESSES = {
  '⌘K': press('k', 'KeyK'), 'F8': press('F8', 'F8', {metaKey: false}), 'Esc': press('Escape', 'Escape', {metaKey: false}), '⌘7': press('7', 'Digit7'),
  '⌘/': press('/', 'Slash'), '⌘⇧/ on an English keyboard': press('?', 'Slash', {shiftKey: true}), '⌘⇧7 on a German keyboard, which is also ⌘/': press('/', 'Digit7', {shiftKey: true}),
}
const JOINED = {room: () => ({invited: false})}
const HERE = {roomId: '!a:x', threadId: null, chat: JOINED, wholeChat: JOINED, message: {} as Message, writing: null, rooms: [], means: {}} as unknown as Here

const keys = fc.array(fc.constantFrom(...KEYS), {maxLength: 2})
const actions = (ids: readonly string[], isOwn: boolean) => fc.array(fc.record({
  id: fc.constantFrom(...ids), about: fc.constantFrom(...ABOUT.filter(about => isOwn || openToOf(actionsFacet, {id: '', about}) === 'room')), keys,
  fixed: isOwn ? fc.boolean() : fc.constant(false),
  // Missing for most, and that's not the same as one that says yes.
  applies: fc.option(fc.boolean().map(does => () => does), {nil: undefined, freq: 1}),
}).map(action => ({...action, label: action.id, run: () => {}}) as unknown as Action & Fixed), {maxLength: 5})
const chosen = (ids: readonly string[]) => fc.array(fc.record({id: fc.constantFrom(...ids), keys}), {maxLength: 3})

fuzz('goes by the same order whatever comes in which order, and a room takes no way out', 1000, fc.property(
  actions(OWN, true), chosen([...OWN, 'r']), actions(['a', 'r', 's'], false), chosen([...OWN, 'r']), fc.constantFrom(...Object.keys(PRESSES) as (keyof typeof PRESSES)[]),
  (ownActions, ownKeys, roomActions, roomKeys, name) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const own = {actions: ownActions, keys: ownKeys}
    const all = bind(own, {actions: roomActions, keys: roomKeys}, true)
    const found = pick(pressed(all, PRESSES[name], true), HERE)
    const withoutRoom = pick(pressed(bind(own, {actions: [], keys: []}, true), PRESSES[name], true), HERE)
    if (withoutRoom?.action.fixed) expect(found?.action, 'the way out, as without the room').toBe(withoutRoom.action)

    const fits = (exactly: boolean) => ({combinations}: Bound) => combinations.some(wanted => isPressed(wanted, PRESSES[name], {mac: true, exactly}))
    const canRun = all.filter(bound => pick([bound], HERE))
    expect(!!found, 'something happens if anything can').toBe(canRun.some(bound => fits(true)(bound) || fits(false)(bound)))
    if (!found) return
    const exact = canRun.filter(fits(true))
    if (!exact.includes(found)) {
      expect(exact.filter(({hasRoomsKeys}) => !hasRoomsKeys), 'exactly those keys go first').toEqual([])
      if (exact.length) expect(found.action.fixed, 'or else it’s a way out').toBe(true)
    }
    // Beside a way out that has this sign, a room's exact keys don't count, so what's left of achat's goes first.
    const isBesideWayOut = all.some(bound => bound.action.fixed && fits(false)(bound) && !fits(true)(bound))
    const others = exact.includes(found) ? exact.filter(({hasRoomsKeys}) => !(isBesideWayOut && hasRoomsKeys && !found.hasRoomsKeys)) : canRun.filter(bound => fits(false)(bound) && !exact.includes(bound))
    const kindOf = ({action, ofRoom}: Bound) => (action.fixed ? 0 : ofRoom ? 1 : 2)
    /** Null where the room has one with the same id as achat's, and the person chose keys for that: bind.test.ts says what those are for. */
    const isChosen = ({action: {id}, ofRoom, hasRoomsKeys}: Bound) => {
      if (ofRoom && ownKeys.some(each => each.id === id) && ownActions.some(each => each.id === id)) return null
      return ownKeys.some(each => each.id === id) || (hasRoomsKeys && roomKeys.some(each => each.id === id))
    }
    const nth = ({action, ofRoom}: Bound) => (ofRoom ? roomActions : ownActions).indexOf(action)
    for (const other of others.filter(each => each !== found)) {
      expect(kindOf(found), 'ways out, then the room’s, then the rest').toBeLessThanOrEqual(kindOf(other))
      if (kindOf(found) !== kindOf(other)) continue
      const [mine, theirs] = [isChosen(found), isChosen(other)]
      if (mine === null || theirs === null) continue
      if (mine !== theirs) expect(mine, 'chosen keys before those that it came with').toBe(true)
      else expect(nth(found), 'the later one first').toBeGreaterThan(nth(other))
    }
  }))
