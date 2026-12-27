import {expect, it} from 'vitest'
import {arrangeRooms} from '@/app/arrangeRooms'
import {roomFiltersFacet} from '@/app/extensionPoints'
import type {RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {roomMarksFeature} from './roomMarks'

const [kinds] = resolveFacetRuntimeSync(roomMarksFeature).read(roomFiltersFacet)
const unread = kinds.choices(standIn()).find(({id}) => id === 'unread')!
const room = (name: string, over: Partial<RoomSummary> = {}) =>
  ({id: name, name, unread: 0, markedUnread: false, quietNews: false, invited: false, favourite: false, lowPriority: false, notify: 'all', lastActivity: 1, ...over}) as RoomSummary

it('shows what is new without notifying under Unread, after what notifies, and nothing from a group that is off', () => {
  const rooms = [
    room('Read'), room('Told', {unread: 2, quietNews: true}), room('Marked', {markedUnread: true}), room('Invited', {invited: true, quietNews: true}),
    room('On mentions', {notify: 'mentions', quietNews: true, lastActivity: 9}), room('Mentioned', {notify: 'mentions', unread: 1, quietNews: true}),
    room('A program said something', {quietNews: true, lastActivity: 8}), room('On mentions, read', {notify: 'mentions'}), room('Off', {notify: 'none', quietNews: true}),
  ]
  const {main} = arrangeRooms(rooms.filter(unread.matches), '', unread.isLast)
  expect(main.map(({name}) => name)).toEqual(['Invited', 'Told', 'Marked', 'Mentioned', 'On mentions', 'A program said something'])
})
