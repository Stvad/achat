// Reactions as others get them. Which ones the menu offers, and where, is in src/features/reactions/quick.test.ts.
import {expect, it} from 'vitest'
import {pickToned} from '../src/features/reactions/quick.ts'
import {pause, people, soon} from './achat.ts'

it('adds and takes back one’s own, also one that another app sent in another form or tone, knows which were used last, and goes by the last of very fast clicks', async () => {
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

  // Clicked so fast that the engine is still at it: what was clicked last counts. Once Bob has the other one, he has what was sent before it.
  await pickToned(chat, message(), '👏🏽')
  const markers: string[] = []
  let isMine = false
  for (const [clicks, wait, marker] of [[2, 0, '🍎'], [3, 60, '🍊'], [4, 20, '🍇'], [2, 40, '🍓']] as const) {
    for (let i = 0; i < clicks; i++) {
      void chat.reactions.toggle(message(), '👏')
      await pause(wait)
    }
    if (clicks % 2) isMine = !isMine
    markers.push(marker)
    await chat.reactions.toggle(message(), marker)
    await soon(() => expect(atBob()).toContain(`alice ${marker}`))
    await both([...isMine ? ['alice 👏'] : [], 'bob 👏', `bob ${bare}`, ...markers.map(each => `alice ${each}`)], [isMine ? '👏 2, mine' : '👏 1', `${bare} 1`, ...markers.map(each => `${each} 1, mine`)])
  }
})

it('say whose message they’re for, by which the server tells that person, also after waiting for a connection', async () => {
  const {alice, bob, roomId, open, phone} = await people()
  const {chat, untilItHas, untilBobKnowsIt} = await open()
  await Promise.all([untilItHas(roomId), untilBobKnowsIt()])
  const [{event_id: his}, {event_id: hers}] = [await bob.sendTextMessage(roomId, 'I passed the exam'), await alice.sendTextMessage(roomId, 'So did I')]
  const message = (id: string) => chat.messages(roomId).find(({eventId}) => eventId === id)!
  await soon(() => expect([message(his), message(hers)]).not.toContain(undefined))
  /** As the server has them, with what isn't encrypted. */
  const whom = (id: string) => bob.getRoom(roomId)!.relations.getChildEventsForEvent(id, 'm.annotation', 'm.reaction')?.getRelations().map(event => event.getWireContent()['dev.achat.reacts_to']) ?? []
  phone.network.setOnline(false)
  void chat.reactions.toggle(message(his), '❤️').catch(() => {})
  void chat.reactions.toggle(message(hers), '🎉').catch(() => {})
  await soon(() => expect([his, hers].map(id => message(id).reactions.map(({key}) => key))).toEqual([['❤️'], ['🎉']]))
  await pause(300) // the engine has it in its queue then
  expect([whom(his), whom(hers)]).toEqual([[], []])
  phone.network.setOnline(true)
  await soon(() => expect([whom(his), whom(hers)], 'nobody is told of one to a message of one’s own').toEqual([[bob.getUserId()], [undefined]]))
})
