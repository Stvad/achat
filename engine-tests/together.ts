// Alice's achat and Bob's app in one room, for tests about what goes from her to him, and what gets in its way.
import {people, soon} from './achat.ts'

type Send = (request: Request) => Promise<Response>
/** What sends a message, an edit or a reaction. */
export const isSend = ({method, url}: Request) => method === 'PUT' && /\/send\//.test(url)
/** What puts a file on the server the usual way: before its message. */
export const isUpload = ({method, url}: Request) => method === 'POST' && /\/media\/.*\/upload/.test(url)
export const refusal = (status: number, errcode: string) => Response.json({errcode, error: 'No'}, {status})

export const together = async () => {
  const all = await people()
  const {bob, roomId, open, phone: {network}} = all
  const events = (id = roomId) => bob.getRoom(id)!.getLiveTimeline().getEvents()
  /** achat with their room open, as its screen does it. */
  const start = async () => {
    const achat = await open()
    const {chat, untilItHas, untilBobKnowsIt} = achat
    await Promise.all([untilItHas(roomId), untilBobKnowsIt()])
    chat.messages(roomId)
    const find = (body: string, id = roomId) => chat.messages(id).find(message => message.body === body)
    return {
      ...achat, find,
      say: (body: string, id = roomId) => chat.sendText(id, {body}),
      /** Once the server has it, so that it can be changed. */
      sent: (body: string, id = roomId) => soon(() => {
        const message = find(body, id)
        if (message?.status !== 'sent') throw new Error(`“${body}” is ${message?.status ?? 'not there'}`)
        return message
      }),
    }
  }
  return {
    ...all, start, events,
    /** How many of Bob's messages say that. */
    got: (body: string, id = roomId) => events(id).filter(event => event.getContent().body === body).length,
    /** What Bob sees a message changed to. */
    changedTo: () => events().flatMap(event => (event.replacingEvent()?.getContent()['m.new_content'] as {body: string} | undefined)?.body ?? []),
    /** From here on, requests of this kind wait until the returned function is called. `then` is what becomes of them after that. */
    hold: (isHeld: (request: Request) => boolean, then: (request: Request, send: Send) => Promise<Response> = (request, send) => send(request)) => {
      const {promise, resolve} = Promise.withResolvers<void>()
      let count = 0
      network.between = async (request, send) => {
        if (!isHeld(request)) return send(request)
        count++
        await promise
        return then(request, send)
      }
      return Object.assign(resolve, {count: () => count})
    },
    /** The next ones of this kind get this answer instead of reaching the server. */
    refuse: (isRefused: (request: Request) => boolean, times: number, status = 403, errcode = 'M_FORBIDDEN') => {
      network.between = async (request, send) => (isRefused(request) && times-- > 0 ? refusal(status, errcode) : send(request))
    },
  }
}
