import type {ChatCore} from './core'
import {createAccountEntry} from './accountEntry'
import {PERSON_ID, serverOf} from './address'
import {createKeptIds, forgetKeptIds} from './keptIds'
import {fieldsOf} from './raw'

/** For all of this person's devices. Not encrypted: the account's server can put its people into rooms anyway, and sees who invites them. */
const SERVERS = 'dev.achat.invitations'
/** Apart from those, because it's saved without anybody looking: that must never bring back a server that another device has just taken out. */
const LEFT = 'dev.achat.left_rooms'
/** An entry can have 64 KB. */
const MOST_LEFT = 300
const AGAIN_MS = 60_000
/** Rooms that were left here, until the account's data says so. */
const LEFT_HERE = 'achat.left-room'
/** For signing out. */
export const forgetLeftRooms = forgetKeptIds(LEFT_HERE)

/** As Matrix has them: a name or an address, and perhaps a port. */
const SERVER = /^(?=.{1,253}$)(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/
const isServer = (value: unknown): value is string => typeof value === 'string' && SERVER.test(value)

/** The server that somebody means, also by its web address or by the Matrix id of anyone there. Null if it can't be one. */
export const serverIn = (typed: string): string | null => {
  const text = typed.trim()
  const name = (PERSON_ID.test(text) ? serverOf(text) : text.replace(/^https?:\/\//i, '').replace(/\/+$/, '')).toLowerCase()
  return isServer(name) ? name : null
}

/** Other versions and apps can write both, too. */
const serversIn = (content: unknown) => {
  const {servers} = fieldsOf(content)
  return Array.isArray(servers) ? [...new Set(servers.filter(isServer))] : []
}
const leftIn = (content: unknown) => {
  const {rooms} = fieldsOf(content)
  return {rooms: Array.isArray(rooms) ? rooms.filter(id => typeof id === 'string') : []}
}

/** From which servers this person wants invitations accepted, and which rooms they've said no to since. */
export const createInvitationServers = (core: ChatCore) => {
  /** Not that one, also if it's on the list: everyone there could put them into rooms. */
  const ownServer = serverOf(core.userId).toLowerCase()
  const named = createAccountEntry(core, SERVERS, content => ({servers: serversIn(content).filter(server => server !== ownServer)}))
  const left = createAccountEntry(core, LEFT, leftIn)
  const kept = createKeptIds(LEFT_HERE, core.userId)
  /** The same, for a device with no room left. */
  const leftNow = new Set<string>()
  const unsaved = () => [...new Set([...kept.all(), ...leftNow])]
  const servers = () => named.known()?.servers ?? null

  let timer: ReturnType<typeof setTimeout> | undefined
  /** Only for who has such a server. For others there's nothing to keep. */
  const save = async () => {
    clearTimeout(timer)
    const ids = unsaved()
    if (!ids.length) return
    await named.change(() => null) // to know what's there now
    if (servers()?.length) await left.change(({rooms}) => (ids.every(id => rooms.includes(id)) ? null : {rooms: [...rooms.filter(id => !ids.includes(id)), ...ids].slice(-MOST_LEFT)}))
    kept.remove(ids)
    ids.forEach(id => leftNow.delete(id))
  }
  let isOver = false
  /** Tries again until it's saved: with the next connection, or a while later. */
  const saveSoon = () => void save().catch(() => { if (!isOver) timer = setTimeout(saveSoon, AGAIN_MS) })
  saveSoon()
  core.onDispose(core.engine.onEvent(event => { if (event.type === 'sync_status' && event.state === 'live') saveSoon() }))
  core.onDispose(() => {
    isOver = true
    clearTimeout(timer)
  })

  return {
    list: servers,
    /** Whether that's all that this device heard of. Until then, nothing may be accepted. */
    isSure: () => named.isSure() && left.isSure(),
    add: async (typed: string) => {
      const server = serverIn(typed)
      if (!server) throw new Error('That isn’t the name of a server. It looks like bridge.example.org.')
      if (server === ownServer) throw new Error(`${server} is the server of your own account. Everyone with an account there could put you into conversations.`)
      await named.change(now => ({servers: [...new Set([...now.servers, server])]}))
    },
    remove: (server: string) => named.change(now => ({servers: now.servers.filter(each => each !== server)})),
    hasLeft: (roomId: string) => unsaved().includes(roomId) || !!left.known()?.rooms.includes(roomId),
    /** Counts at once, because a new invitation can come before it's saved, or achat be closed. */
    noteLeft: (roomId: string) => {
      if (servers()?.length === 0 && named.isSure()) return
      leftNow.add(roomId)
      kept.add(roomId)
      saveSoon()
    },
  }
}
