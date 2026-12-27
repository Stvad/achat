import {expect, it} from 'vitest'
import {handOut, isHandedOut, isKnownPicture} from './handedOut'

it('can’t be changed by whoever gets it, however deep', () => {
  const sharing = handOut({reading: true, people: [{id: '@a:x', picture: 'mxc://x/1'}]})
  expect(() => { sharing.reading = false }).toThrow(TypeError)
  expect(() => { sharing.people[0].id = '@b:x' }).toThrow(TypeError)
  expect(() => sharing.people.push(sharing.people[0])).toThrow(TypeError)
})

it('knows what came from here, and which pictures were in it', () => {
  const [message, blob] = [handOut({content: {source: 'mxc://x/2'}, picture: 'mxc://x/3', senderPicture: 'mxc://x/4'}), new Blob()]
  expect([message, message.content, {...message}, null, 'x'].map(isHandedOut)).toEqual([true, true, false, false, false])
  expect(['mxc://x/3', 'mxc://x/4', 'mxc://x/2', 'mxc://evil/data', null].map(isKnownPicture)).toEqual([true, true, false, false, false])
  expect([handOut(blob), Object.isFrozen(blob), handOut(null), handOut('x')]).toEqual([blob, false, null, 'x'])
})
