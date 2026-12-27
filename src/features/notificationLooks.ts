import {askTogether} from '@/app/shortcuts'
import {notificationLooksFacet, type BackgroundWork, type NotificationLook, type NotificationLooks} from '@/app/extensionPoints'
import type {RoomSummary} from '@/chat/api'

/** How several want it, as one. */
export const together = (looks: readonly (NotificationLook | null)[]): NotificationLook | null => {
  const said = looks.filter(look => look !== null)
  if (!said.length) return null
  const last = <Part extends 'sign' | 'title'>(part: Part) => said.findLast(look => look[part]?.trim())?.[part]?.trim()
  return {
    show: (['nothing', 'name'] as const).find(show => said.some(look => look.show === show)),
    silent: said.some(({silent}) => silent), sign: last('sign'), title: last('title'),
  }
}

/** What extensions say about each room. They're asked again only when something about it changed, because each new message brings all rooms. */
export const createLooks = (points: Pick<Parameters<BackgroundWork['start']>[1], 'read'>) => {
  const known = new WeakMap<RoomSummary, {by: readonly NotificationLooks[]; look: NotificationLook | null}>()
  const lookOf = (room: RoomSummary): NotificationLook | null => {
    const by = points.read(notificationLooksFacet, room.id)
    const before = known.get(room)
    if (before?.by === by) return before.look
    const look = together(by.map(one => {
      try {
        return one.look(room)
      } catch (error) {
        console.warn(`“${one.id}” couldn’t say how notifications look`, error)
        return null
      }
    }))
    known.set(room, {by, look})
    return look
  }
  return (rooms: readonly RoomSummary[]): ReadonlyMap<string, NotificationLook | null> => askTogether(() => new Map(rooms.map(room => [room.id, lookOf(room)])))
}
