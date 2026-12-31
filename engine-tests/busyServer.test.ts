// A server that says it was asked too much: what's here shows meanwhile, and achat asks again by itself. Where the view stands then is in
// src/app/opening.test.tsx and src/app/keepPlace.test.tsx.
import {expect, it} from 'vitest'
import {type Achat, soon} from './achat.ts'
import {plainText, sendInThread} from './shared.ts'
import {refusal, together} from './together.ts'

const REFUSED_FOR_NOW = () => Response.json({errcode: 'M_LIMIT_EXCEEDED', error: 'Too many requests', retry_after_ms: 300}, {status: 429})

it('shows what’s here of a thread while the server is busy, says that some may be missing, and gets the rest once it can', async () => {
  const MISSED = 30 // more than the first sync brings
  const {start, open, bob, roomId, phone} = await together()
  const before = await start()
  const {event_id: root} = await bob.sendTextMessage(roomId, 'where to next?')
  await sendInThread(bob, roomId, root, 'read before')
  const inThread = ({chat}: Pick<Achat, 'chat'>) => {
    const thread = chat.threads.in(roomId, root)
    return {thread, said: () => thread.messages(roomId).map(({body}) => body)}
  }
  const {thread, said} = inThread(before)
  await soon(() => expect(said()).toContain('read before'))
  await soon(() => expect(thread.history.isBehind(roomId)).toBe(false))
  await before.stop()

  const missed = Array.from({length: MISSED}, (_, i) => `missed ${i}.`)
  for (const body of missed) await sendInThread(bob, roomId, root, body)
  let refusals = 0
  let isBusy = true
  phone.network.between = async (request, send) => {
    if (!isBusy || !request.url.includes('/relations/')) return send(request)
    refusals++
    return REFUSED_FOR_NOW()
  }
  const again = await open()
  await again.untilItHas(roomId)
  const now = inThread(again)
  await soon(() => expect(now.said()).toContain(missed.at(-1)))
  await soon(() => expect(refusals, 'it asks again by itself').toBeGreaterThan(1))
  // Some of them can be here by now: the room's own history has them, too.
  expect(now.thread.history.isBehind(roomId), 'some may be missing').toBe(true)
  isBusy = false
  await soon(() => expect(now.said().slice(-MISSED - 1)).toEqual(['read before', ...missed]))
  await soon(() => expect(now.thread.history.isBehind(roomId)).toBe(false))
})

it('goes on showing a conversation that starts over after being away, and says that older messages are held up while the server refuses', async () => {
  const {start, alice, bob, phone} = await together()
  const {room_id: room} = await alice.createRoom({name: 'Long read', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  /** The last of them comes last. */
  const fillWith = async (word: string) => {
    await Promise.all(Array.from({length: 39}, (_, i) => plainText(bob, room, `${word} ${i}.`)))
    await plainText(bob, room, `${word} 39.`)
  }
  await fillWith('before')
  const {chat, untilItHas} = await start()
  await untilItHas(room)
  const said = () => chat.messages(room).map(({body}) => body)
  await soon(() => expect(said()).toContain('before 39.'))
  const place = chat.messages(room).find(({body}) => body === 'before 39.')!.eventId!

  phone.network.setOnline(false)
  await fillWith('meanwhile') // more than one sync brings
  let asked = 0
  phone.network.between = async (request, send) => {
    if (!request.url.includes('/messages?')) return send(request)
    asked++
    return refusal(429, 'M_LIMIT_EXCEEDED')
  }
  const lengths: number[] = []
  chat.subscribe(() => lengths.push(said().length))
  phone.network.setOnline(true)
  await soon(() => expect(said()).toContain('meanwhile 39.'))
  expect(said()).not.toContain('before 39.')
  const goingBack = chat.history.loadBackTo(room, place) // as the screen does it for somebody who was reading there
  goingBack.catch(() => {})
  await soon(() => expect(chat.history.isHeldUp(room)).toBe(true))
  await soon(() => expect(asked).toBeGreaterThan(1))
  expect(Math.min(...lengths), 'it’s never empty').toBeGreaterThan(0)
  phone.network.between = null
  const id = await goingBack
  expect(chat.messages(room).find(message => message.id === id)?.body).toBe('before 39.')
  expect(chat.history.isHeldUp(room)).toBe(false)
})
