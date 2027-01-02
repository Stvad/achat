import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {keepVerificationOrder} from './verificationOrder'

const at = (what: string, id: string) => `https://x.org/_matrix/client/v3/sendToDevice/${what}/${id}`
const [MAC, DONE, ASK] = ['m.key.verification.mac', 'm.key.verification.done', 'm.secret.request']
let sent: string[]
let answers: Map<string, {resolve: (response: Response) => void; reject: (error: Error) => void}>
let ask: typeof fetch
const settle = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => {
  vi.useFakeTimers()
  ;[sent, answers] = [[], new Map()]
  ask = keepVerificationOrder((input => {
    const name = String(input instanceof Request ? input.url : input).split('/').slice(-2).map(part => part.replace('m.key.verification.', '')).join(' ')
    sent.push(name)
    return new Promise<Response>((resolve, reject) => answers.set(name, {resolve, reject}))
  }))
})
afterEach(() => void vi.useRealTimers())
const send = (what: string, id: string) => void ask(at(what, id), {method: 'PUT', body: '{}'}).catch(() => {})
const sendIn = (room: string, id: string, type = 'm.room.encrypted') =>
  void ask(`https://x.org/_matrix/client/v3/rooms/${room}/send/${type}/${id}`, {method: 'PUT', body: '{}'}).catch(() => {})
const say = async (name: string, status = 200) => {
  answers.get(name)!.resolve(new Response('{}', {status}))
  await settle()
}

it('sends the end of a comparison only once the server has the confirmation before it', async () => {
  send(MAC, '1')
  send(DONE, '2')
  await settle()
  expect(sent).toEqual(['mac 1'])
  await say('mac 1')
  expect(sent).toEqual(['mac 1', 'done 2'])
})

it.each(['refused', 'broken off'])('goes on once the confirmation was %s, because the engine sends no other', async how => {
  send(MAC, '1')
  send(DONE, '2')
  if (how === 'broken off') answers.get('mac 1')!.reject(new TypeError('offline'))
  else await say('mac 1', 502)
  await settle()
  expect(sent).toEqual(['mac 1', 'done 2'])
  send(MAC, '3')
  send(DONE, '4')
  await settle()
  expect(sent).toEqual(['mac 1', 'done 2', 'mac 3'])
  await say('mac 3')
  expect(sent.at(-1)).toBe('done 4')
})

it('waits only so long, or no other messages would come', async () => {
  send(MAC, '1')
  send(DONE, '2')
  await vi.advanceTimersByTimeAsync(9000)
  expect(sent).toEqual(['mac 1'])
  await vi.advanceTimersByTimeAsync(2000)
  expect(sent).toEqual(['mac 1', 'done 2'])
})

// The other device drops for good what comes from one that it hasn't verified yet, and then a key never comes.
it('asks for the keys only once the server has the end of the comparison', async () => {
  send(MAC, '1')
  send(DONE, '2')
  send(ASK, '3')
  send(ASK, '4')
  await say('mac 1')
  expect(sent).toEqual(['mac 1', 'done 2'])
  await say('done 2')
  expect(sent).toEqual(['mac 1', 'done 2', 'm.secret.request 3', 'm.secret.request 4'])
  send(ASK, '5')
  await settle()
  expect(sent.at(-1), 'nothing is on its way that they’d have to wait for').toBe('m.secret.request 5')
})

it('waits with that also while the end of the comparison is still due, because the engine begins it only after the answer to the confirmation', async () => {
  send(MAC, '1')
  send(ASK, '2')
  await say('mac 1')
  expect(sent).toEqual(['mac 1'])
  send(DONE, '3')
  await settle()
  expect(sent).toEqual(['mac 1', 'done 3'])
  await say('done 3')
  expect(sent).toEqual(['mac 1', 'done 3', 'm.secret.request 2'])
})

it('asks also if the end never begins, as when the comparison was called off', async () => {
  send(MAC, '1')
  await say('mac 1')
  send(ASK, '2')
  await vi.advanceTimersByTimeAsync(9000)
  expect(sent).toEqual(['mac 1'])
  await vi.advanceTimersByTimeAsync(2000)
  expect(sent).toEqual(['mac 1', 'm.secret.request 2'])
})

it('asks for them also if the end of the comparison doesn’t arrive, or takes too long', async () => {
  send(DONE, '1')
  send(ASK, '2')
  answers.get('done 1')!.reject(new TypeError('offline'))
  await settle()
  expect(sent).toEqual(['done 1', 'm.secret.request 2'])
  send(DONE, '3')
  send(ASK, '4')
  await vi.advanceTimersByTimeAsync(9000)
  expect(sent.at(-1)).toBe('done 3')
  await vi.advanceTimersByTimeAsync(2000)
  expect(sent.at(-1)).toBe('m.secret.request 4')
})

it('lets everything else through at once', async () => {
  send(MAC, '1')
  send('m.key.verification.cancel', '2')
  send('m.room.encrypted', '3')
  send(MAC, '4')
  await settle()
  expect(sent).toEqual(['mac 1', 'cancel 2', 'm.room.encrypted 3', 'mac 4'])
})

// A comparison with somebody else is in the chat with them, where the server and the worker see only that something is encrypted.
it('sends what is encrypted in one chat in its order, one after the other', async () => {
  sendIn('!a', '1')
  sendIn('!a', '2')
  sendIn('!a', '3')
  sendIn('!b', '4')
  sendIn('!a', '5', 'm.reaction')
  await settle()
  expect(sent).toEqual(['m.room.encrypted 1', 'm.room.encrypted 4', 'm.reaction 5'])
  await say('m.room.encrypted 1')
  expect(sent.slice(3)).toEqual(['m.room.encrypted 2'])
  answers.get('m.room.encrypted 2')!.reject(new TypeError('offline'))
  await settle()
  expect(sent.slice(4)).toEqual(['m.room.encrypted 3'])
})

it('waits only so long in a chat, too', async () => {
  sendIn('!a', '1')
  sendIn('!a', '2')
  await vi.advanceTimersByTimeAsync(9000)
  expect(sent).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(2000)
  expect(sent).toHaveLength(2)
  await say('m.room.encrypted 2')
  sendIn('!a', '3')
  await settle()
  expect(sent, 'one that never ends holds back only what came right after it').toHaveLength(3)
})

it('lets none overtake those before it, also when one of them is quick', async () => {
  send(MAC, '1')
  send(MAC, '2')
  send(DONE, '3')
  await say('mac 2')
  expect(sent).toEqual(['mac 1', 'mac 2'])
  await say('mac 1')
  expect(sent.at(-1)).toBe('done 3')
  sendIn('!a', '4')
  sendIn('!a', '5')
  await say('m.room.encrypted 4')
  sendIn('!a', '6')
  await settle()
  expect(sent.at(-1), 'the first has ended, the second not').toBe('m.room.encrypted 5')
})
