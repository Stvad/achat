import type {ChatCore} from './core'
import {PERSON_ID, serverOf} from './address'
import {fieldsOf} from './raw'
import {within} from './until'

/** For all of this person's devices. Not encrypted: the account's server can put its people into rooms anyway, and sees who invites them. */
const TYPE = 'dev.achat.invitations'
const ANSWER_MS = 15_000
/** An entry in the account's data can have 64 KB. */
const MOST_LEFT = 300

/** As Matrix has them: a name or an address, and perhaps a port. */
const SERVER = /^(?=.{1,253}$)(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/
const isServer = (value: unknown): value is string => typeof value === 'string' && SERVER.test(value)

/** The server that somebody means, also by its web address or by the Matrix id of anyone there. Null if it can't be one. */
export const serverIn = (typed: string): string | null => {
  const text = typed.trim()
  const name = (PERSON_ID.test(text) ? serverOf(text) : text.replace(/^https?:\/\//i, '').replace(/\/+$/, '')).toLowerCase()
  return isServer(name) ? name : null
}

interface Kept {
  servers: readonly string[]
  /** Rooms that this person left or declined, the last one last. */
  left: readonly string[]
}
/** Other versions and apps can write it, too. */
const toKept = (content: unknown): Kept => {
  const {servers, left} = fieldsOf(content)
  return {
    servers: Array.isArray(servers) ? [...new Set(servers.filter(isServer))] : [],
    left: Array.isArray(left) ? left.filter(id => typeof id === 'string') : [],
  }
}

/** From which servers this person wants invitations accepted, and what they've said no to since. */
export const createInvitationServers = ({engine, changed, onDispose}: ChatCore) => {
  const {account} = engine.rpc
  let known: Kept | null = null
  /** These count at once: a new invitation can come before it's saved. */
  const leftHere = new Set<string>()
  let [asked, answered] = [0, 0]
  let last: Promise<unknown> = Promise.resolve()

  const learn = (kept: Kept, asking: number) => {
    if (asking < answered) return
    answered = asking
    known = kept
    void changed()
  }
  /** From the server, whatever was heard before. */
  const read = async () => {
    const mine = ++asked
    const content = await within(ANSWER_MS, account.data({event_type: TYPE}), 'The server doesn’t answer. Try again in a moment.')
    learn(toKept(content), mine)
    return content
  }
  /** Without a connection nothing can be accepted, either. It's asked again once there is one. */
  const refresh = () => void read().catch(() => {})
  refresh()
  onDispose(engine.onEvent(event => {
    if (event.type === 'account_data_changed' ? event.event_type === TYPE : event.type === 'sync_status' && event.state === 'live' && !known) refresh()
  }))

  /** One after the other. `make` gets what the server has now, because another device may have changed it. */
  const change = (make: (now: Kept) => Partial<Kept>): Promise<void> => {
    const mine = last.then(async () => {
      const content = await read()
      const next = {...toKept(content), ...make(toKept(content))}
      await within(ANSWER_MS, account.setData({event_type: TYPE, content: {...fieldsOf(content), ...next}}), 'The server doesn’t answer, so that may not be saved.')
      learn(next, ++asked)
    })
    last = mine.catch(() => {})
    return mine
  }

  return {
    servers: () => known?.servers ?? null,
    add: async (typed: string) => {
      const server = serverIn(typed)
      if (!server) throw new Error('That isn’t the name of a server. It looks like bridge.example.org.')
      await change(({servers}) => ({servers: [...new Set([...servers, server])]}))
    },
    remove: (server: string) => change(({servers}) => ({servers: servers.filter(each => each !== server)})),
    hasLeft: (roomId: string) => leftHere.has(roomId) || !!known?.left.includes(roomId),
    /** Only for who has such a server. */
    noteLeft: (roomId: string) => {
      if (!known?.servers.length || known.left.includes(roomId)) return
      leftHere.add(roomId)
      change(({left}) => ({left: [...left.filter(id => id !== roomId), roomId].slice(-MOST_LEFT)})).catch(error => console.warn('That a room was left isn’t noted', error))
    },
  }
}
