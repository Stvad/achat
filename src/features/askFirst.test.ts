import {expect, it, vi} from 'vitest'
import {actionsFacet, type MessageAction, type Place} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '.'

// Every way to an action runs the same function, so what can't be undone has to ask in there.

const all = resolveFacetRuntimeSync(features).read(actionsFacet).filter((action): action is MessageAction => action.about === 'message' && !!action.destructive)

it.each(all.map(({id, run}) => ({id, run})))('$id asks first, and does nothing after a No', async ({run}) => {
  const did = vi.fn(async () => {})
  const chat = standIn({changes: {setCaption: did, delete: did}, outbox: {drop: did, refusedText: () => null}})
  const at = {message: {mine: true, status: 'failed'} as Message, chat} as Place<'message'>
  for (const [answer, times] of [[false, 0], [true, 1]] as const) {
    const ask = vi.fn(() => answer)
    vi.stubGlobal('confirm', ask)
    await run(at)
    expect(ask).toHaveBeenCalledOnce()
    expect(did).toHaveBeenCalledTimes(times)
  }
  vi.unstubAllGlobals()
})

it('takes only the text away from a message with a file, never the message', async () => {
  const [setCaption, others] = [vi.fn(async () => {}), vi.fn(async () => {})]
  vi.stubGlobal('confirm', () => true)
  const message = {id: 'voice', mine: true, status: 'sent', caption: 'Hey'} as Message
  const chat = standIn({changes: {setCaption, delete: others}, outbox: {drop: others, refusedText: () => null}})
  await all.find(({id}) => id === 'remove-caption')!.run({message, chat} as Place<'message'>)
  expect(setCaption).toHaveBeenCalledExactlyOnceWith(message, null)
  expect(others).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

const dropIt = (status: Message['status'], outbox: Partial<ChatApi['outbox']>) =>
  all.find(({id}) => id === 'drop')!.run({message: {status} as Message, chat: standIn({outbox})} as Place<'message'>)

it('stops at once what’s still on its way, or it could be sent before anyone has answered', async () => {
  const drop = vi.fn(async () => {})
  vi.stubGlobal('confirm', () => { throw new Error('asked') })
  await dropIt('sending', {drop, refusedText: () => null})
  expect(drop).toHaveBeenCalledOnce()
  vi.unstubAllGlobals()
})

it.each([
  ['a message that waits for the network', 'waiting', null, /this message/],
  ['a message that was refused', 'failed', null, /this message/],
  ['a change that was refused', 'failed', {body: 'New words'}, /this change.*stays as it was/],
] as const)('says what is lost with %s', async (_, status, refused, words) => {
  const ask = vi.fn<(question: string) => boolean>(() => false)
  vi.stubGlobal('confirm', ask)
  await dropIt(status, {drop: vi.fn(), refusedText: () => refused})
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(words))
  vi.unstubAllGlobals()
})

it.each([
  ['your own', {mine: true}, 'Delete this message for everyone?'],
  ['somebody else’s', {mine: false}, 'Delete the message from Bea (@b:x) for everyone?'],
  ['one of two people with the same name', {mine: false, senderName: 'Bea (@b:x)'}, 'Delete the message from Bea (@b:x) for everyone?'],
  ['someone whose name has another id in it, which begins with their own', {mine: false, senderId: '@b:x.co', senderName: 'Bea (@b:x.com)'}, 'Delete the message from Bea (@b:x.com) (@b:x.co) for everyone?'],
  ['someone without a name', {mine: false, senderName: '@b:x'}, 'Delete the message from @b:x for everyone?'],
  ['someone whose name goes on and on', {mine: false, senderName: `Bea${'\u200b'.repeat(500)}${'a'.repeat(500)}`}, `Delete the message from Bea${'a'.repeat(57)}… (@b:x) for everyone?`],
  ['someone whose id tries to', {mine: false, senderId: '@b\n\u202E:x'}, 'Delete the message from Bea (@b[U+000A][U+202E]:x) for everyone?'],
  ['someone without a name whose id tries to', {mine: false, senderId: '@b\u200B:x', senderName: '@b\u200B:x'}, 'Delete the message from @b[U+200B]:x for everyone?'],
  ['someone whose name tries to say something else', {mine: false, senderName: 'you?\n\n\u202Ekeep'}, 'Delete the message from you? keep (@b:x) for everyone?'],
])('says whose message is deleted: %s', async (_, over, question) => {
  const ask = vi.fn(() => false)
  vi.stubGlobal('confirm', ask)
  await all.find(({id}) => id === 'delete')!.run({message: {senderId: '@b:x', senderName: 'Bea', ...over} as Message} as Place<'message'>)
  expect(ask).toHaveBeenCalledExactlyOnceWith(question)
  vi.unstubAllGlobals()
})
