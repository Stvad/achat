import {expect, it} from 'vitest'
import {panelHref, readRoute, roomHref, screenHref} from './route'

it('reads back every link it makes', () => {
  expect(readRoute(roomHref('!a/b:x.org'))).toEqual({screen: null, roomId: '!a/b:x.org', panel: null, argument: null})
  expect(readRoute(panelHref('!a/b:x.org', 'people'))).toEqual({screen: null, roomId: '!a/b:x.org', panel: 'people', argument: null})
  expect(readRoute(panelHref('!a:x.org', 'thread', '$e/1'))).toEqual({screen: null, roomId: '!a:x.org', panel: 'thread', argument: '$e/1'})
  expect(readRoute(screenHref('join', '#a/b:x.org'))).toEqual({screen: 'join', roomId: null, panel: null, argument: '#a/b:x.org'})
})

it('goes to the room list for anything else', () => {
  for (const hash of ['', '#/', '#/room/', '#/screen/', '#/room/%E0%A4%A', '#state=s&code=c'])
    expect(readRoute(hash)).toMatchObject({screen: null, roomId: null})
})
