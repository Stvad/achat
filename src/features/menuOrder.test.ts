import {expect, it, vi} from 'vitest'
import {actionsAbout, isInMenu, menuOf} from '@/app/actions'
import {actionsFacet, type MessageAction, type Place} from '@/app/extensionPoints'
import {inOrder} from '@/app/inOrder'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '.'
import {workshop} from './changeThis/workshop'

// The owner picked this order (#234): answer, change, take along, later, and last what can't be undone.

const all = actionsAbout(resolveFacetRuntimeSync(features).read(actionsFacet), 'message').filter(isInMenu)
const isSent = ({status}: Message) => status === 'sent'
const own = (message: Message) => message.mine && isSent(message)
const chat = standIn({
  replies: {canReply: isSent}, reminders: {canRemind: isSent}, pins: {canPin: isSent, mayChange: () => true, isPinned: () => false}, identities: {mayWrite: () => true},
  places: {of: ({kind}: Message) => (kind === 'm.location' ? {place: {}} : null)},
  changes: {canEdit: (message: Message) => own(message) && message.kind === 'm.text', canCaption: (message: Message) => own(message) && !!message.attachment, canDelete: own},
  outbox: {canRetry: ({status}: Message) => status === 'failed', canDrop: (message: Message) => !isSent(message)},
})
const words = {id: '1', eventId: '$1', roomId: '!a:x', kind: 'm.text', body: 'hello', caption: null, attachment: null, mine: false, threadId: null, status: 'sent'} as unknown as Message
const photo = {...words, kind: 'm.image', body: 'lake.jpg', attachment: {filename: 'lake.jpg'}} as unknown as Message
/** As the sheet shows them, which puts the red ones last. */
const menu = (message: Message, actions: readonly MessageAction[] = all) => {
  const entries = menuOf(actions, {message, chat}, () => ({}) as Place<'message'>)
  return [...entries.filter(({destructive}) => !destructive), ...entries.filter(({destructive}) => destructive)].map(({label}) => label)
}

it.each<[string, Message, string[]]>([
  ['somebody’s words', words, ['Reply', 'Reply in a thread', 'Copy text', 'Forward', 'Copy link', 'Remind me', 'Pin for everyone', 'Mark as unread from here']],
  ['somebody’s photo', photo, ['Reply', 'Reply in a thread', 'Forward', 'Save', 'Copy link', 'Remind me', 'Pin for everyone', 'Mark as unread from here']],
  ['a photo that its sender hid', {...photo, attachment: {filename: 'lake.jpg', spoiler: ''}} as unknown as Message, ['Reply', 'Reply in a thread', 'Forward', 'Show what’s hidden', 'Save', 'Copy link', 'Remind me', 'Pin for everyone', 'Mark as unread from here']],
  ['one’s own words', {...words, mine: true}, ['Reply', 'Reply in a thread', 'Edit', 'Copy text', 'Forward', 'Copy link', 'Remind me', 'Pin for everyone', 'Mark as unread from here', 'Delete for everyone']],
  ['one’s own photo with words', {...photo, mine: true, caption: 'the lake'}, ['Reply', 'Reply in a thread', 'Edit text', 'Copy text', 'Forward', 'Save', 'Copy link', 'Remind me', 'Pin for everyone', 'Mark as unread from here', 'Remove text', 'Delete for everyone']],
  ['a place', {...words, kind: 'm.location'}, ['Reply', 'Reply in a thread', 'Copy coordinates', 'Copy link', 'Remind me', 'Pin for everyone', 'Mark as unread from here']],
  ['what wasn’t sent', {...words, mine: true, status: 'failed', eventId: null}, ['Try again', 'Copy text', 'Don’t send']],
])('offers for %s: %s', (_, message, expected) => {
  expect(menu(message)).toEqual(expected)
})

it('has “Change this…” last of what can be undone, for those whom Claude listens to', () => {
  const where = vi.spyOn(workshop, 'where').mockReturnValue('in')
  expect(menu({...words, mine: true}).slice(-3)).toEqual(['Mark as unread from here', 'Change this…', 'Delete for everyone'])
  where.mockRestore()
})

const ids = (actions: readonly MessageAction[]) => inOrder(actions).filter(({destructive}) => !destructive).map(({id}) => id)
const order = ids(all)
it.each(order)('keeps the order of the others when an extension switches off “%s”', gone => {
  expect(ids(all.filter(({id}) => id !== gone))).toEqual(order.filter(id => id !== gone))
})

it.each(order)('puts what an extension adds right before or after “%s”, if it says so', id => {
  const added = (place: object) => ids([...all, {about: 'message', id: 'mine', label: 'Mine', run: () => {}, ...place}])
  expect(added({after: id})).toEqual(order.toSpliced(order.indexOf(id) + 1, 0, 'mine'))
  expect(added({before: id})).toEqual(order.toSpliced(order.indexOf(id), 0, 'mine'))
})
