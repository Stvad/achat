import {expect, it} from 'vitest'
import {actionsAbout, isInMenu, menuOf} from '@/app/actions'
import {actionsFacet, type MessageAction, type Place} from '@/app/extensionPoints'
import {inOrder} from '@/app/inOrder'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '.'

// The owner picked this order (#234): answer, change, take along, later, and last what can't be undone.

const all = actionsAbout(resolveFacetRuntimeSync(features).read(actionsFacet), 'message').filter(isInMenu)
const isSent = ({status}: Message) => status === 'sent'
const own = (message: Message) => message.mine && isSent(message)
const chat = {
  replies: {canReply: isSent}, threads: {here: null}, reminders: {canRemind: isSent}, identities: {mayWrite: () => true},
  places: {of: ({kind}: Message) => (kind === 'm.location' ? {place: {}} : null)},
  changes: {canEdit: (message: Message) => own(message) && message.kind === 'm.text', canCaption: (message: Message) => own(message) && !!message.attachment, canDelete: own},
  outbox: {canRetry: ({status}: Message) => status === 'failed', canDrop: (message: Message) => !isSent(message)},
} as unknown as ChatApi
const words = {id: '1', eventId: '$1', roomId: '!a:x', kind: 'm.text', body: 'hello', caption: null, attachment: null, mine: false, status: 'sent'} as unknown as Message
const photo = {...words, kind: 'm.image', body: 'lake.jpg', attachment: {filename: 'lake.jpg'}} as unknown as Message
/** As the sheet shows them, which puts the red ones last. */
const menu = (message: Message, actions: readonly MessageAction[] = all) => {
  const entries = menuOf(actions, {message, chat}, () => ({}) as Place<'message'>)
  return [...entries.filter(({destructive}) => !destructive), ...entries.filter(({destructive}) => destructive)].map(({label}) => label)
}

it.each<[string, Message, string[]]>([
  ['somebody’s words', words, ['Reply', 'Reply in a thread', 'Copy text', 'Remind me']],
  ['somebody’s photo', photo, ['Reply', 'Reply in a thread', 'Forward', 'Save', 'Remind me']],
  ['one’s own words', {...words, mine: true}, ['Reply', 'Reply in a thread', 'Edit', 'Copy text', 'Remind me', 'Delete for everyone']],
  ['one’s own photo with words', {...photo, mine: true, caption: 'the lake'}, ['Reply', 'Reply in a thread', 'Edit text', 'Copy text', 'Forward', 'Save', 'Remind me', 'Remove text', 'Delete for everyone']],
  ['a place', {...words, kind: 'm.location'}, ['Reply', 'Reply in a thread', 'Copy coordinates', 'Remind me']],
  ['what wasn’t sent', {...words, mine: true, status: 'failed', eventId: null}, ['Try again', 'Copy text', 'Don’t send']],
])('offers for %s: %s', (_, message, expected) => {
  expect(menu(message)).toEqual(expected)
})

it('keeps the order of the others when an extension switches one off', () => {
  const ids = (actions: readonly MessageAction[]) => inOrder(actions).filter(({destructive}) => !destructive).map(({id}) => id)
  const order = ids(all)
  for (const gone of order.filter(id => !['reply', 'retry'].includes(id))) { // the one goes by the other, and is hardly ever there with it
    expect(ids(all.filter(({id}) => id !== gone)), gone).toEqual(order.filter(id => id !== gone))
  }
})
