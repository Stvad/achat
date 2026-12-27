import {askTogether} from '@/app/shortcuts'
import {notificationLooksFacet, type Contributed, type NotificationLook, type NotificationLooks} from '@/app/extensionPoints'
import type {RoomSummary} from '@/chat/api'

/** By the keys of the extensions that had a hand in it, one per line. */
export type Looks = Readonly<Record<string, NotificationLook>>
/** What was said about a room. */
export interface Said {
  looks: Looks
  /** The keys of those that may want something, and can't say so now. */
  unsaid: readonly string[]
}

/** How several want it, as one. */
export const together = (looks: readonly (NotificationLook | null)[]): NotificationLook | null => {
  const said = looks.filter(look => look !== null)
  if (!said.length) return null
  const last = <Part extends 'sign' | 'title'>(part: Part) => said.findLast(look => look[part]?.trim())?.[part]?.trim()
  return {
    show: (['nothing', 'name'] as const).find(show => said.some(look => look.show === show)),
    silent: said.some(({silent}) => silent) || undefined, sign: last('sign'), title: last('title'),
  }
}

/** What extensions say about each room. They're asked again only when something about it changed, because each new message brings all rooms. */
export const createLooks = (points: Pick<Contributed, 'read' | 'broughtBy' | 'waiting'>) => {
  const known = new WeakMap<RoomSummary, {by: readonly NotificationLooks[]} & Said>()
  const ask = (room: RoomSummary): Said => {
    const by = points.read(notificationLooksFacet, room.id)
    const before = known.get(room)
    if (before?.by === by) return before
    const looks: Record<string, NotificationLook> = {}
    const unsaid: string[] = []
    for (const one of by) {
      const hands = points.broughtBy(one)
      const key = hands.join('\n')
      try {
        const look = one.look(room)
        if (look === undefined) unsaid.push(...hands)
        else if (look) looks[key] = together([looks[key] ?? null, look])!
      } catch (error) {
        console.warn(`“${one.id}” couldn’t say how notifications look`, error)
        unsaid.push(...hands)
      }
    }
    const now = {by, looks, unsaid}
    known.set(room, now)
    return now
  }
  return (rooms: readonly RoomSummary[]): ReadonlyMap<string, Said> => askTogether(() => new Map(rooms.map(room => {
    const {looks, unsaid} = ask(room)
    return [room.id, {looks, unsaid: [...unsaid, ...points.waiting(room.id)]}]
  })))
}

/** What counts of a room, with what was wanted `before` by those that can't say now whether that has changed. Or a notification
 *  that comes just while achat starts would show what it shouldn't. */
export const settleLooks = ({looks, unsaid}: Said, before: Looks = {}): {look: NotificationLook | null; looks: Looks} => {
  const isWaiting = (key: string) => key.split('\n').some(hand => unsaid.includes(hand))
  const keys = [...new Set([...Object.keys(looks), ...Object.keys(before).filter(isWaiting)])].sort()
  const settled = Object.fromEntries(keys.flatMap(key => {
    const look = together([(isWaiting(key) && before[key]) || null, looks[key] ?? null])
    return look ? [[key, look]] : []
  }))
  return {look: together(Object.values(settled)), looks: settled}
}
