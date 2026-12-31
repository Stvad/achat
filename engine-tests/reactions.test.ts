// Reactions as others get them. Which ones the menu offers, and where, is in src/features/reactions/quick.test.ts.
import {expect, it} from 'vitest'
import {pickToned} from '../src/features/reactions/quick.ts'
import {people, soon} from './achat.ts'

it('adds and takes back one’s own, also one that another app sent in another form or tone, and knows which were used last', async () => {
  const {alice, bob, roomId, open} = await people()
  const {chat, untilItHas, untilBobKnowsIt} = await open()
  await Promise.all([untilItHas(roomId), untilBobKnowsIt()])
  const {event_id: id} = await bob.sendTextMessage(roomId, 'I passed the exam')
  const message = () => chat.messages(roomId).find(({eventId}) => eventId === id)!
  await soon(() => expect(message()).toBeDefined())
  /** Whose there are, for Bob. */
  const atBob = () => (bob.getRoom(roomId)!.relations.getChildEventsForEvent(id, 'm.annotation', 'm.reaction')?.getRelations() ?? [])
    .filter(event => !event.isRedacted()).map(event => `${event.getSender() === alice.getUserId() ? 'alice' : 'bob'} ${event.getRelation()!.key}`).sort()
  const here = () => message().reactions.map(({key, count, mine}) => `${key} ${count}${mine ? ', mine' : ''}`).sort()
  const both = (bobs: string[], hers: string[]) => soon(() => expect([atBob(), here()]).toEqual([bobs.toSorted(), hers.toSorted()]))
  const react = (key: string) => bob.sendEvent(roomId, 'm.reaction' as never, {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key}} as never)

  await chat.reactions.toggle(message(), '❤️')
  await both(['alice ❤️'], ['❤️ 1, mine'])
  await react('👏')
  await both(['alice ❤️', 'bob 👏'], ['❤️ 1, mine', '👏 1'])
  await chat.reactions.toggle(message(), '👏')
  await both(['alice ❤️', 'alice 👏', 'bob 👏'], ['❤️ 1, mine', '👏 2, mine'])
  await chat.reactions.toggle(message(), '❤️')
  await both(['alice 👏', 'bob 👏'], ['👏 2, mine'])
  await soon(() => expect(chat.reactions.recent()?.slice(0, 2).toSorted()).toEqual(['❤️', '👏'].toSorted()))

  const bare = '\u2764' // some apps send the heart without the mark that asks for its coloured form
  await react(bare)
  await both(['alice 👏', 'bob 👏', `bob ${bare}`], ['👏 2, mine', `${bare} 1`])
  await chat.reactions.toggle(message(), bare)
  await both(['alice 👏', 'bob 👏', `alice ${bare}`, `bob ${bare}`], ['👏 2, mine', `${bare} 2, mine`])
  await pickToned(chat, message(), '❤️')
  await both(['alice 👏', 'bob 👏', `bob ${bare}`], ['👏 2, mine', `${bare} 1`])
  await pickToned(chat, message(), '👏🏽')
  await both(['alice 👏🏽', 'bob 👏', `bob ${bare}`], ['👏 1', '👏🏽 1, mine', `${bare} 1`])
})
