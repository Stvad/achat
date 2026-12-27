import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {item} from './engine.testing'
import {toMessage} from './message'
import {summarizeThreads} from './threads'

const PEOPLE = ['@ann:x', '@bob:x', '@cid:x']
const THREADS = ['$one', '$two', null]
const CONTENT = {
  words: {kind: 'message', msgtype: 'text', body: 'words'}, locked: {kind: 'unable_to_decrypt'}, deleted: {kind: 'redacted'}, joining: {kind: 'membership'},
}
const STATE = {sent: null, waiting: {status: 'failed', recoverable: true}, failed: {status: 'failed', recoverable: false}}
const keysOf = <T extends object>(from: T) => fc.constantFrom(...Object.keys(from) as (keyof T)[])
const said = fc.record({thread: fc.constantFrom(...THREADS), sender: fc.constantFrom(...PEOPLE), content: keysOf(CONTENT), state: keysOf(STATE)})

fuzz('names everyone who wrote in a thread once, the latest first, and what came last', 300, fc.property(fc.array(said, {maxLength: 25}), all => {
  const items = all.map(({thread, sender, content, state}, i) => item(String(i), {
    event_id: `$${i}`, thread_root: thread, sender, sender_name: sender.slice(1, 4), sender_avatar: `picture ${i}`, timestamp: i + 1, content: CONTENT[content], send_state: STATE[state], row: content === 'joining' ? 'state' : 'message',
  }))
  const threads = summarizeThreads(items, one => toMessage(one, '!r:x', '@me:x'), () => ({unread: 0, mayBeFewer: false, notifying: 0, mentions: 0}))
  for (const thread of ['$one', '$two']) {
    const messages = all.map((one, i) => ({...one, i})).filter(one => one.thread === thread && (one.content === 'words' || one.content === 'locked'))
    const summary = threads.get(thread)
    if (!messages.length) {
      expect(summary).toBeUndefined()
      continue
    }
    const arrived = messages.filter(({state}) => state !== 'failed')
    const lastOf = new Map(arrived.map(({sender, i}) => [sender, i]))
    expect(summary).toMatchObject({replies: arrived.length, failed: arrived.length < messages.length, lastAt: arrived.length ? arrived.at(-1)!.i + 1 : 0})
    expect(summary!.people).toEqual([...lastOf].sort(([, one], [, other]) => other - one).map(([id, i]) => ({id, name: id.slice(1, 4), picture: `picture ${i}`})))
    const last = arrived.at(-1)
    expect(summary!.last && [summary!.last.senderName, summary!.last.words]).toEqual(last ? [last.sender.slice(1, 4), last.content === 'words' ? 'words' : 'A message that can’t be decrypted yet'] : null)
  }
}))
