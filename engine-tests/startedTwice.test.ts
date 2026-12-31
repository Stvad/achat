// Starting a chat again right after it seemed to fail, or right after achat was opened: whatever got lost on the way, one person gets one chat.
import {describe, expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {untilHeard} from './shared.ts'

const isSync = ({url}: Request) => new URL(url).pathname.endsWith('/sync')
const isCreating = ({url}: Request) => url.includes('/createRoom')
type Rule = (request: Request, send: (request: Request) => Promise<Response>) => Promise<Response>
/** The engine crashes over an answer without an address. */
const answering = ({url}: Request, status: number, body: string) => Object.defineProperty(new Response(body, {status, headers: {'content-type': 'application/json'}}), 'url', {value: url})

const setUp = async () => {
  const all = await people()
  const {alice, bob, phone} = all
  const joined = async () => (await alice.getJoinedRooms()).joined_rooms
  const known = new Set(await joined())
  let hears = Promise.withResolvers<void>()
  hears.resolve()
  /** What becomes of the next request to make a room. */
  let next: Rule | null = null
  phone.network.between = async (request, send) => {
    if (isSync(request)) {
      await hears.promise
      const answer = await send(request)
      await hears.promise
      return answer
    }
    const happens = isCreating(request) && next
    if (!happens) return send(request)
    next = null
    return happens(request, send)
  }
  const fails = {
    /** The room gets made and he's invited, but nobody here hears of it. */
    'the answer got lost': async (request, send) => {
      expect((await send(request)).ok).toBe(true)
      throw new TypeError('Failed to fetch')
    },
    /** As when his server doesn't answer. */
    'he couldn’t be invited': async (request, send) => {
      const {method, url, headers} = request
      expect((await send(new Request(url, {method, headers, body: JSON.stringify({...await request.json() as object, invite: []})}))).ok).toBe(true)
      return answering(request, 504, '{}')
    },
    /** The chat gets made, but not listed as one with him. */
    'the connection went right after that': async (request, send) => {
      const text = await (await send(request)).text()
      setTimeout(() => phone.network.setOnline(false))
      return answering(request, 200, text)
    },
  } satisfies Record<string, Rule>
  return {
    ...all, him: bob.getUserId()!,
    /** That she's in since. */
    newRooms: async () => (await joined()).filter(id => !known.has(id)),
    invitations: () => bob.getRooms().filter(room => room.getMyMembership() === 'invite').map(({roomId}) => roomId),
    failOnce: (how: keyof typeof fails) => { next = fails[how] },
    /** Until the returned function is called, nothing comes by itself. */
    deafen: () => {
      hears = Promise.withResolvers()
      return hears.resolve
    },
  }
}

describe.each(['the answer got lost', 'he couldn’t be invited'] as const)('when %s', how => {
  it.each(['a chat', 'a group'] as const)('goes on with %s at once, before the list has it', async what => {
    const {alice, bob, him, open, newRooms, invitations, failOnce, deafen} = await setUp()
    const {chat, untilBobKnowsIt, untilItHas} = await open()
    await untilBobKnowsIt()
    const start = () => (what === 'a chat' ? chat.joining.direct(him) : chat.joining.group({name: 'Film night', people: [him], encrypted: true}))
    const hearAgain = deafen()
    failOnce(how)
    await expect(start()).rejects.toThrow()
    const [begun, ...others] = await newRooms()
    expect(others).toEqual([])
    expect(chat.room(begun!)).toBeNull()
    expect(await start()).toBe(begun)
    await chat.sendText(begun!, {body: 'Hello after all'})
    hearAgain()
    await untilItHas(begun!)
    if (what === 'a chat') {
      await soon(() => expect(chat.room(begun!)).toMatchObject({direct: true, personId: him}))
      expect(await start(), 'also once more').toBe(begun)
    }
    await soon(() => expect(invitations()).toEqual([begun]))
    expect(await newRooms()).toEqual([begun])
    await bob.joinRoom(begun!)
    await untilHeard(bob, 'what she wrote', () => bob.getRoom(begun!)!.getLiveTimeline().getEvents().some(event => event.getWireType() === 'm.room.encrypted' && event.getContent().body === 'Hello after all'))
    const joins = (await alice.createMessagesRequest(begun!, null, 50, 'b' as never)).chunk.filter(event => event.type === 'm.room.member' && (event as {state_key?: string}).state_key === alice.getUserId())
    expect(joins, 'nobody sees that she tried twice').toHaveLength(1)
  })
})

it('goes on with a chat in which he has already answered, though she never heard that it was made', async () => {
  const {bob, him, open, newRooms, invitations, failOnce} = await setUp()
  const {chat, untilBobKnowsIt} = await open()
  await untilBobKnowsIt()
  failOnce('the answer got lost')
  await expect(chat.joining.direct(him)).rejects.toThrow()
  const [begun] = await newRooms()
  await soon(() => expect(invitations()).toEqual([begun]))
  await bob.joinRoom(begun!)
  const {event_id: answer} = await bob.sendTextMessage(begun!, 'Hello')
  await soon(() => expect(chat.room(begun!)?.lastEventId).toBe(answer))
  expect(await chat.joining.direct(him)).toBe(begun)
  await soon(() => expect(chat.room(begun!)).toMatchObject({direct: true, personId: him}))
  expect(await newRooms()).toEqual([begun])
})

it('leads to the chat it has made, also after a restart, though it couldn’t be listed as one with him', async () => {
  const {him, open, phone, newRooms, failOnce} = await setUp()
  let achat = await open()
  await achat.untilBobKnowsIt()
  failOnce('the connection went right after that')
  const begun = await achat.chat.joining.direct(him)
  achat.cutOff()
  phone.network.setOnline(true)
  achat = await open()
  expect(await achat.chat.joining.direct(him)).toBe(begun)
  await soon(() => expect(achat.chat.room(begun)).toMatchObject({direct: true, personId: him}))
  expect(await newRooms()).toEqual([begun])
})

it('makes a new chat if she has left the one that was begun, which this device hasn’t heard', async () => {
  const {alice, him, open, newRooms, failOnce, deafen} = await setUp()
  const {chat, untilBobKnowsIt} = await open()
  await untilBobKnowsIt()
  const hearAgain = deafen()
  failOnce('the answer got lost')
  await expect(chat.joining.direct(him)).rejects.toThrow()
  const [begun] = await newRooms()
  await alice.leave(begun!)
  const another = await chat.joining.direct(him)
  hearAgain()
  expect(another).not.toBe(begun)
  expect(await newRooms()).toEqual([another])
})

it.each(['he', 'she, on another device,'])('leads right after a start to the chat that %s began while achat was closed', async who => {
  const {alice, bob, him, open, newRooms, deafen} = await setUp()
  let achat = await open()
  await achat.untilBobKnowsIt()
  await achat.stop()
  const [maker, other] = who === 'he' ? [bob, alice] : [alice, bob]
  const {room_id: begun} = await maker.createRoom({preset: 'trusted_private_chat' as never, is_direct: true, invite: [other.getUserId()!]})
  if (who !== 'he') {
    await alice.setAccountData('m.direct' as never, {[him]: [begun]} as never)
    await bob.joinRoom(begun)
  }
  const hearAgain = deafen()
  achat = await open()
  const starting = achat.chat.joining.direct(him)
  await achat.chat.people.known() // so that what was asked before has had its answers
  hearAgain()
  expect(await starting).toBe(begun)
  expect(await newRooms()).toEqual(who === 'he' ? [] : [begun])
})
