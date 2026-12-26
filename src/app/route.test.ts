import {expect, it} from 'vitest'
import {arrivedHref, arrivedIn, messageHref, messageIn, panelHref, readRoute, roomHref, screenHref, threadHref} from './route'

it('reads back every link it makes', () => {
  const nothing = {screen: null, roomId: null, threadId: null, panel: null, argument: null}
  expect(readRoute(roomHref('!a/b:x.org'))).toEqual({...nothing, roomId: '!a/b:x.org'})
  expect(readRoute(panelHref('!a/b:x.org', 'people'))).toEqual({...nothing, roomId: '!a/b:x.org', panel: 'people'})
  expect(readRoute(panelHref('!a:x.org', 'photo', '$e/1'))).toEqual({...nothing, roomId: '!a:x.org', panel: 'photo', argument: '$e/1'})
  expect(readRoute(threadHref('!a:x.org', '$t/1'))).toEqual({...nothing, roomId: '!a:x.org', threadId: '$t/1'})
  expect(readRoute(panelHref('!a:x.org', 'photo', '$e/1', '$t/1'))).toEqual({...nothing, roomId: '!a:x.org', threadId: '$t/1', panel: 'photo', argument: '$e/1'})
  expect(readRoute(screenHref('join', '#a/b:x.org'))).toEqual({...nothing, screen: 'join', argument: '#a/b:x.org'})
})

it('goes to the room list for anything else', () => {
  for (const hash of ['', '#/', '#/room/', '#/screen/', '#/room/%E0%A4%A', '#state=s&code=c'])
    expect(readRoute(hash)).toMatchObject({screen: null, roomId: null})
})

it('tells a link to a message from one to where a message arrived', () => {
  const [message, arrived] = [messageHref, arrivedHref].map(href => readRoute(href('!a:x.org', '$e/1')))
  expect([messageIn(message), arrivedIn(message)]).toEqual(['$e/1', null])
  expect([messageIn(arrived), arrivedIn(arrived)]).toEqual([null, '$e/1'])
})
