import {expect, it} from 'vitest'
import {panelHref, readRoute, roomHref} from './route'

it('reads back every link it makes', () => {
  expect(readRoute(roomHref('!a/b:x.org'))).toEqual({roomId: '!a/b:x.org', panel: null, argument: null})
  expect(readRoute(panelHref('!a/b:x.org', 'people'))).toEqual({roomId: '!a/b:x.org', panel: 'people', argument: null})
  expect(readRoute(panelHref('!a:x.org', 'thread', '$e/1'))).toEqual({roomId: '!a:x.org', panel: 'thread', argument: '$e/1'})
})

it('goes to the room list for anything else', () => {
  for (const hash of ['', '#/', '#/room/', '#/room/%E0%A4%A', '#state=s&code=c'])
    expect(readRoute(hash).roomId).toBeNull()
})
