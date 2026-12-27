import {afterEach, expect, it, vi} from 'vitest'
import {doesApply} from '@/app/actions'
import {actionsFacet, type MessageAction, type Place} from '@/app/extensionPoints'
import {roomHref, roomListHref} from '@/app/route'
import type {Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {unreadFromFeature} from './unreadFrom'

const action = resolveFacetRuntimeSync(unreadFromFeature).read(actionsFacet)[0] as MessageAction
const message = {roomId: '!r:x', eventId: '$1', status: 'sent', threadId: null, kind: 'm.text'} as Message
afterEach(() => { location.hash = '' })

it('leaves the conversation once it’s marked, unless somebody went elsewhere meanwhile', async () => {
  for (const [isElsewhere, leaves] of [[false, 1], [true, 0]] as const) {
    location.hash = roomHref('!r:x')
    const [marked, open] = [Promise.withResolvers<void>(), vi.fn()]
    const unread = vi.fn(() => marked.promise)
    const done = action.run({message, chat: {marks: {unread}}, open} as unknown as Place<'message'>)
    expect(unread).toHaveBeenCalledWith('!r:x', '$1')
    expect(open).not.toHaveBeenCalled()
    if (isElsewhere) location.hash = roomHref('!other:x')
    marked.resolve()
    await done
    expect(open.mock.calls).toEqual(Array(leaves).fill([roomListHref]))
  }
})

it('is only for what the server has in the room itself', () => {
  const applies = (over: Partial<Message>) => doesApply(action, {message: {...message, ...over}} as Place<'message'>)
  expect([{}, {eventId: null}, {status: 'sending'}, {threadId: '$t'}, {kind: 'deleted'}].map(over => applies(over as Partial<Message>))).toEqual([true, false, false, false, false])
})
