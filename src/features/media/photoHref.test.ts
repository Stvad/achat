import {expect, it} from 'vitest'
import {readRoute} from '@/app/route'
import type {Message} from '@/chat/api'
import {photoHref, readPhoto} from './Viewer'

it('leads back to the same picture, in the room or in a thread, sent or not', () => {
  for (const eventId of ['$photo', null]) for (const threadId of [null, '$root']) {
    const message = {roomId: '!r:x', eventId, id: threadId ? `${threadId} 7` : '7'} as Message
    expect(readPhoto(readRoute(photoHref(message, threadId)).argument!)).toEqual({threadId, picture: eventId ?? message.id})
  }
})
