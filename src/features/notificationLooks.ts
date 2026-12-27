import {askTogether} from '@/app/shortcuts'
import {notificationLooksFacet, type Contributed, type NotificationLook, type NotificationLooks} from '@/app/extensionPoints'
import type {RoomSummary} from '@/chat/api'

/** What's known of a room. `isSure` is false while an extension that may have something to say about it can't. */
export interface Known {
  look: NotificationLook | null
  isSure: boolean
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
export const createLooks = (points: Pick<Contributed, 'read' | 'isWhole'>) => {
  const known = new WeakMap<RoomSummary, {by: readonly NotificationLooks[]} & Known>()
  const lookOf = (room: RoomSummary): Known => {
    const by = points.read(notificationLooksFacet, room.id)
    const before = known.get(room)
    if (before?.by === by) return before
    const looks = by.map(one => {
      try {
        return one.look(room)
      } catch (error) {
        console.warn(`“${one.id}” couldn’t say how notifications look`, error)
        return undefined
      }
    })
    const now = {by, look: together(looks.map(look => look ?? null)), isSure: !looks.includes(undefined)}
    known.set(room, now)
    return now
  }
  return (rooms: readonly RoomSummary[]): ReadonlyMap<string, Known> => {
    const isWhole = points.isWhole()
    return askTogether(() => new Map(rooms.map(room => {
      const {look, isSure} = lookOf(room)
      return [room.id, {look, isSure: isSure && isWhole}]
    })))
  }
}
