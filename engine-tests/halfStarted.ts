// For the tests in which making a chat seems to fail, or achat hasn't heard of one.
import {expect} from 'vitest'
import {people} from './achat.ts'

const isSync = ({url}: Request) => new URL(url).pathname.endsWith('/sync')
const isCreating = ({url}: Request) => url.includes('/createRoom')
type Rule = (request: Request, send: (request: Request) => Promise<Response>) => Promise<Response>
/** The engine crashes over an answer without an address. */
const answering = ({url}: Request, status: number, body: string) => Object.defineProperty(new Response(body, {status, headers: {'content-type': 'application/json'}}), 'url', {value: url})

export const setUp = async () => {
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
