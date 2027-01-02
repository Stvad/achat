import {expect, it, vi} from 'vitest'
import {answering, asked} from '@/app/ask.testing'
import {actionsFacet, type MessageAction, type Place} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '.'

// Every way to an action runs the same function, so what can't be undone has to ask in there.

const all = resolveFacetRuntimeSync(features).read(actionsFacet).filter((action): action is MessageAction => action.about === 'message' && !!action.destructive)

/** What the button says that does it. Another action here needs its own. */
const DOES: Record<string, string> = {'remove-caption': 'Remove text', delete: 'Delete for everyone', drop: 'Delete it'}

it.each(all.map(({id, run}) => ({id, run})))('$id asks first, and does nothing after a No', async ({id, run}) => {
  const did = vi.fn(async () => {})
  const chat = standIn({messages: () => [], changes: {canCaption: () => true, setCaption: did, canDelete: () => true, delete: did}, outbox: {drop: did, refusedText: () => null}})
  const at = {message: {mine: true, status: 'failed', body: 'Hello', content: {}} as unknown as Message, chat} as Place<'message'>
  await answering('Cancel', () => run(at))
  expect(did).not.toHaveBeenCalled()
  await answering(DOES[id], () => run(at))
  expect(did).toHaveBeenCalledOnce()
})

it('takes only the text away from a message with a file, never the message', async () => {
  const [setCaption, others] = [vi.fn(async () => {}), vi.fn(async () => {})]
  const message = {id: 'voice', mine: true, status: 'sent', caption: 'Hey'} as Message
  const chat = standIn({changes: {canCaption: () => true, setCaption, delete: others}, outbox: {drop: others, refusedText: () => null}})
  await answering('Remove text', () => all.find(({id}) => id === 'remove-caption')!.run({message, chat} as Place<'message'>))
  expect(setCaption).toHaveBeenCalledExactlyOnceWith(message, null)
  expect(others).not.toHaveBeenCalled()
})

const dropIt = (status: Message['status'], outbox: Partial<ChatApi['outbox']>) =>
  all.find(({id}) => id === 'drop')!.run({message: {status, body: 'See you at 8'} as Message, chat: standIn({outbox})} as Place<'message'>)

it('stops at once what’s still on its way, or it could be sent before anyone has answered', async () => {
  const drop = vi.fn(async () => {})
  await dropIt('sending', {drop, refusedText: () => null})
  expect([asked(), drop.mock.calls.length]).toEqual([null, 1])
})

it.each([
  ['a message that waits for the network', 'waiting', null, 'Delete “See you at 8” without sending it?\nYou can’t get it back.'],
  ['a message that was refused', 'failed', null, 'Delete “See you at 8” without sending it?\nYou can’t get it back.'],
  ['a change that was refused', 'failed', {body: 'New words'}, 'Give up on your change to this message?\nThe message stays as it was.'],
] as const)('says what is lost with %s', async (_, status, refused, words) => {
  expect((await answering('Cancel', () => dropIt(status, {drop: vi.fn(), refusedText: () => refused}))).question).toBe(words)
})

it.each([
  ['your own', {mine: true}, 'Delete this message for everyone?'],
  ['somebody else’s', {mine: false}, 'Delete the message from Bea for everyone?\n@b:x'],
  ['one of two people with the same name', {mine: false, senderName: 'Bea (@b:x)'}, 'Delete the message from Bea for everyone?\n@b:x'],
  ['someone whose name has another id in it, which begins with their own', {mine: false, senderId: '@b:x.co', senderName: 'Bea (@b:x.com)'}, 'Delete the message from Bea (@b:x.com) for everyone?\n@b:x.co'],
  ['someone without a name', {mine: false, senderName: '@b:x'}, 'Delete the message from @b:x for everyone?'],
  ['someone whose name goes on and on', {mine: false, senderName: `Bea${'\u200b'.repeat(500)}${'a'.repeat(500)}`}, `Delete the message from Bea${'a'.repeat(57)}… for everyone?\n@b:x`],
  ['someone whose id tries to', {mine: false, senderId: '@b\n\u202E:x'}, 'Delete the message from Bea for everyone?\n@b[U+000A][U+202E]:x'],
  ['someone without a name whose id tries to', {mine: false, senderId: '@b\u200B:x', senderName: '@b\u200B:x'}, 'Delete the message from @b[U+200B]:x for everyone?'],
  ['someone whose name tries to say something else', {mine: false, senderName: 'you?\n\n\u202Ekeep'}, 'Delete the message from you? keep for everyone?\n@b:x'],
])('says whose message is deleted: %s', async (_, over, question) => {
  const at = {message: {senderId: '@b:x', senderName: 'Bea', kind: 'm.text', body: 'See you at 8', content: {}, ...over} as unknown as Message, chat: standIn({messages: () => [], changes: {canDelete: () => true}})} as Place<'message'>
  expect((await answering('Cancel', () => all.find(({id}) => id === 'delete')!.run(at))).question).toBe(`${question}\n“See you at 8”`)
})
