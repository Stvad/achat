import {expect, it} from 'vitest'
import type {Message} from './api'
import {withoutKeys} from './withoutKeys'

it('leaves no key of a file in a message that’s kept on the device', () => {
  const content = {source: '{"file":{"key":{"k":"secret"}}}'}
  const picture = {picture: {content}}
  const message = {id: '1', body: 'look', content, replyTo: picture, linked: [picture], linkPreviews: [picture]} as unknown as Message
  expect(withoutKeys(message)).toMatchObject({id: '1', body: 'look'})
  expect(JSON.stringify(withoutKeys(message))).not.toContain('secret')
})
