import type {ChatCore} from './core'
import {PERSON_ID, serverOf} from './address'
import {createKeptIds, forgetKeptIds} from './keptIds'
import {fieldsOf} from './raw'
import {within} from './until'

/** For all of this person's devices. Not encrypted: the account's server can put its people into rooms anyway, and sees who invites them. */
const TYPE = 'dev.achat.invitations'
const ANSWER_MS = 15_000
/** An entry in the account's data can have 64 KB. */
const MOST_LEFT = 300
const [AGAIN_MS, LONGEST_MS] = [60_000, 3_600_000]
/** Rooms that were left here, until the account's data says so. */
const LEFT = 'achat.left-room'
/** For signing out. */
export const forgetLeftRooms = forgetKeptIds(LEFT)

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
export const createInvitationServers = ({engine, userId, changed, onDispose}: ChatCore) => {
  const {account} = engine.rpc
  let known: Kept | null = null
  const leftHere = createKeptIds(LEFT, userId)
  /** The same, for a device with no room left. */
  const leftNow = new Set<string>()
  const unsaved = () => [...new Set([...leftHere.all(), ...leftNow])]
  let [asked, answered] = [0, 0]
  /** The first question whose answer has all that this device heard of. An older one may lack that a server was taken out. */
  let newsSince = 1
  const isSure = () => answered >= newsSince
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
  /** One after the other. `make` gets what the server has now, because another device may have changed it. Null changes nothing. */
  const change = (make: (now: Kept) => Partial<Kept> | null): Promise<void> => {
    const mine = last.then(async () => {
      const before = newsSince
      const content = await read()
      const now = toKept(content)
      const made = make(now)
      if (!made) return
      const next = {...now, ...made}
      await within(ANSWER_MS, account.setData({event_type: TYPE, content: {...fieldsOf(content), ...next}}), 'The server doesn’t answer, so that may not be saved.')
      // Whatever was heard of meanwhile may have come after this.
      if (newsSince === before) learn(next, ++asked)
      else await read()
    })
    last = mine.catch(() => {})
    return mine
  }
  /** Only for who has such a server. For others there's nothing to keep. */
  const saveLeft = async () => {
    const ids = unsaved()
    if (!ids.length) return
    await change(({servers, left}) => (servers.length && !ids.every(id => left.includes(id)) ? {left: [...left.filter(id => !ids.includes(id)), ...ids].slice(-MOST_LEFT)} : null))
    leftHere.remove(ids)
    ids.forEach(id => leftNow.delete(id))
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let [failures, isOver] = [0, false]
  const refresh = async () => {
    clearTimeout(timer)
    try {
      await read()
      await saveLeft()
      failures = 0
    } catch {
      later()
    }
  }
  const refreshIfNeeded = () => { if (!isSure() || unsaved().length) void refresh() }
  /** Rarer each time. With the next connection it's asked again anyway. */
  const later = () => {
    clearTimeout(timer)
    if (!isOver) timer = setTimeout(refreshIfNeeded, Math.min(AGAIN_MS * 2 ** failures++, LONGEST_MS))
  }
  void refresh()
  onDispose(engine.onEvent(event => {
    if (event.type === 'account_data_changed' && event.event_type === TYPE) {
      newsSince = asked + 1
      void refresh()
    } else if (event.type === 'sync_status' && event.state === 'live') refreshIfNeeded()
  }))
  onDispose(() => {
    isOver = true
    clearTimeout(timer)
  })

  return {
    list: () => known?.servers ?? null,
    /** Whether that's all that this device heard of. Until then, nothing may be accepted. */
    isSure,
    add: async (typed: string) => {
      const server = serverIn(typed)
      if (!server) throw new Error('That isn’t the name of a server. It looks like bridge.example.org.')
      await change(({servers}) => ({servers: [...new Set([...servers, server])]}))
    },
    remove: (server: string) => change(({servers}) => ({servers: servers.filter(each => each !== server)})),
    hasLeft: (roomId: string) => unsaved().includes(roomId) || !!known?.left.includes(roomId),
    /** Counts at once, because a new invitation can come before it's saved, or achat be closed. */
    noteLeft: (roomId: string) => {
      if (known && (!known.servers.length || known.left.includes(roomId))) return
      leftNow.add(roomId)
      leftHere.add(roomId)
      saveLeft().catch(later)
    },
  }
}
