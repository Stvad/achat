import type {CoreEvent, RoomListItemView} from '@/engine/generated/protocol'
import {sizeOf} from '../../shared/codeFile'
import {readClaims} from '../../shared/extension'
import type {ChatApi, ExtensionAbout, RoomExtension} from './api'
import {addressOf, createCodeFiles, fitsInEvent, goOut, parseCodeFile, type CodeFile} from './codeFiles'
import {fields, isClosed, mayBeEncrypted, type ChatCore} from './core'
import {hasState, inDiffs} from './diffs'
import {hashOf} from './hash'
import {changeLevels, levelFor} from './levels'
import {createPeople, LEVEL} from './people'
import {trustIssueIn} from './trust'

/** One state event for each extension, with its id as the key. State is never encrypted, so it only names a message. */
const POINTER = 'dev.achat.room.extension'
/** In the message that has the code. Other apps show the message's text, which says what it is. */
const FIELD = 'dev.achat.extension'
const TRY_AGAIN_MS = 30_000
/** The server gives all of a room's state, so not for each message there. */
const NOW_AND_THEN_MS = 60_000

const NONE: readonly RoomExtension[] = []
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** achat makes them. Each person's list of what they decided has them, and has only so much room. */
const isId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,64}$/.test(value)
/** Matrix can't delete state, so one that was removed names no message. */
const toExtensions = (state: readonly unknown[]): RoomExtension[] => state.flatMap(raw => {
  const {type, state_key: id, sender, content} = (raw ?? {}) as Record<string, unknown>
  const eventId = (content as {event?: unknown} | null | undefined)?.event
  return type === POINTER && isId(id) && isText(sender) && isText(eventId) ? [{id, eventId, addedBy: sender}] : []
}).sort((a, b) => (a.id < b.id ? -1 : 1))

/** What the message has: the code itself, or the file that it's in, and what it's called. */
type InMessage = {source: string; file?: undefined} | {file: CodeFile; name: string; source?: undefined}
/** The server says what a room carries and which message has which id. So a new version names the one before by this. Of a file it takes the
 *  hash, so a version can be told without fetching it, also once it's lost. */
const versionOf = (id: string | null, {source, file}: InMessage, after: string | null) => hashOf(JSON.stringify([id, file ? {hash: file.hash} : source, after]))

/** What other apps show of the message. */
const bodyOf = (name: string, isNew: boolean) => `${isNew ? 'Added' : 'Changed'} the extension “${name}” of this conversation. Everyone who uses achat can look at its code and turn it on for themselves.`
const isAsWritten = ({'m.mentions': mentions = {}, ...content}: Record<string, unknown>, source: string): boolean => {
  const {name} = readClaims(source)
  const mentionsNobody = JSON.stringify(mentions) === '{}' // the engine puts that into every message
  return mentionsNobody && Object.keys(content).every(key => ['msgtype', 'body', FIELD].includes(key)) && content.msgtype === 'm.notice' && name !== null && [true, false].some(isNew => content.body === bodyOf(name, isNew))
}

interface Carried {
  list: readonly RoomExtension[]
  /** The engine keeps what it had before a gap in syncing. From then on only the server is asked about this room. */
  behind: boolean
  /** The number of gaps there had been when the list was last read. */
  gapsSeen: number
  /** Counts questions. Only the answer to the newest one counts. */
  asked: number
  newest: Promise<void>
}

export const createRoomExtensions = (core: ChatCore): ChatApi['roomExtensions'] => {
  const {engine, changed, rooms, onDispose} = core
  const {room_state, members, messages, timeline} = engine.rpc
  const people = createPeople(core)
  const known = new Map<string, Carried>()
  let onScreen: string | null = null
  let gaps = 0
  const planned = new Map<string, ReturnType<typeof setTimeout>>()
  onDispose(() => planned.forEach(timer => clearTimeout(timer)))

  const carriedIn = (roomId: string) => {
    const carried = known.get(roomId) ?? {list: NONE, behind: false, gapsSeen: 0, asked: 0, newest: Promise.resolve()}
    known.set(roomId, carried)
    return carried
  }
  /** Resolves once an answer shows that's at least as new. */
  const read = (roomId: string): Promise<void> => {
    const carried = carriedIn(roomId)
    const [nth, gapsNow] = [++carried.asked, gaps]
    const answer = async (): Promise<void> => {
      const found = toExtensions(await (carried.behind ? room_state.fullState({room_id: roomId}) : room_state.eventsRaw({room_id: roomId, event_type: POINTER})))
      if (nth !== carried.asked) return carried.newest
      carried.gapsSeen = gapsNow
      if (JSON.stringify(found) === JSON.stringify(carried.list)) return
      carried.list = found
      await changed()
    }
    return carried.newest = answer()
  }
  /** One that carries something goes on running it, also when it isn't on the screen. The others are read when they open. */
  const matters = (roomId: string) => roomId === onScreen || carriedIn(roomId).list.length > 0
  const refresh = (roomId: string) => void read(roomId).catch(error => {
    console.warn('A room’s extensions couldn’t be read', error)
    plan(roomId, TRY_AGAIN_MS)
  })
  const plan = (roomId: string, ms: number) => {
    if (planned.has(roomId) || !matters(roomId)) return
    planned.set(roomId, setTimeout(() => {
      planned.delete(roomId)
      if (matters(roomId)) refresh(roomId)
    }, ms))
  }
  const askServer = (roomId: string) => {
    carriedIn(roomId).behind = true
    return read(roomId)
  }

  /** The engine has no event for this kind of state. An open conversation shows it, and the list of rooms tells of most
   *  other changes. That list also tells of every message, too often for asking the server each time. */
  const hear = (event: CoreEvent) => {
    if (event.type === 'timeline_diff' && hasState(event.diffs, POINTER)) [...known.keys()].forEach(refresh)
    if (event.type !== 'room_list_diff') return
    for (const roomId of new Set(inDiffs<RoomListItemView>(event.diffs).map(({room_id}) => room_id))) {
      const carried = known.get(roomId)
      if (carried?.behind) { if (roomId !== onScreen) plan(roomId, NOW_AND_THEN_MS) } else if (carried) refresh(roomId)
    }
  }
  const catchUp = (roomId: string) => {
    const carried = carriedIn(roomId)
    carried.behind = true
    if (matters(roomId)) refresh(roomId)
  }
  let wasGone = false
  onDispose(engine.onEvent(event => {
    if (event.type === 'sync_status') {
      if (event.state === 'offline' || event.state === 'error') wasGone = true
      else if (event.state === 'live' && wasGone) {
        wasGone = false
        gaps++ // perhaps, for rooms whose conversation isn't open to tell
        known.forEach(({list}, roomId) => { if (list.length && roomId !== onScreen) catchUp(roomId) })
      }
    }
    hear(event)
  }))
  core.onGap(roomId => {
    gaps++
    if (known.has(roomId)) catchUp(roomId)
  })

  /** Ids of those that were added with an error. It may have worked all the same, so trying again takes the same one. */
  const unfinished = new Map<string, string>()

  const point = async (roomId: string, id: string, event: string | null) => {
    await room_state.sendEvent({room_id: roomId, event_type: POINTER, state_key: id, content: event ? {event} : {}})
    // The engine hears of it only later, and until then the old version would still be offered here.
    await askServer(roomId).catch(() => { throw new Error('That’s done, but couldn’t be read back. Open this page again in a moment.') })
  }

  const current = async (roomId: string) => {
    await askServer(roomId)
    return carriedIn(roomId).list
  }
  type Levels = Awaited<ReturnType<typeof members.powerLevels>>
  const levelNeeded = (levels: Levels): number => levelFor(POINTER, levels)
  const isForEveryone = (levels: Levels) => levelNeeded(levels) <= levels.users_default
  /** What it takes while not everyone may: the same as for other settings, unless everyone may change those. Undefined where everyone is an admin. */
  const levelWithRole = ({state_default, users_default}: Pick<Levels, 'state_default' | 'users_default'>) => [state_default, LEVEL.moderator, LEVEL.admin].find(level => level > users_default)
  /** The code goes there as a message. */
  const everyoneMayWrite = (roomId: string, {events, events_default, users_default}: Levels) => {
    const isEncrypted = rooms().find(({room_id}) => room_id === roomId)?.encrypted
    return !isClosed(core, roomId) && (events[isEncrypted ? 'm.room.encrypted' : 'm.room.message'] ?? events_default) <= users_default
  }

  const files = createCodeFiles(engine)
  const messageOf = async (roomId: string, {id: asked, eventId, addedBy}: RoomExtension): Promise<{about: ExtensionAbout; content: Record<string, unknown>; code: InMessage}> => {
    const found = await timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})
    const {sender, content} = JSON.parse(found.source) as {sender?: unknown; content?: Record<string, {id?: unknown; source?: unknown; file?: unknown; name?: unknown; after?: unknown; afterId?: unknown} | undefined>}
    const {id: itsId, source, file: given, name, after: before, afterId} = content?.[FIELD] ?? {}
    const file = parseCodeFile(given)
    const code = isText(source) ? {source} : file && isText(name) ? {file, name} : null
    if (!isText(sender) || !code) throw new Error('Its code can’t be read. It was deleted, or this device has no key to that message.')
    const [id, after] = [itsId, before].map(value => (isText(value) ? value : null))
    const [there, levels] = await Promise.all([people.inRoom(roomId), members.powerLevels({room_id: roomId})])
    const find = (id: string) => there.find(person => person.id === id)
    const nameOf = (id: string) => find(id)?.name ?? id
    const isEncrypted = rooms().find(({room_id}) => room_id === roomId)?.encrypted
    const about = {
      name: code.file ? code.name : readClaims(code.source).name, hash: code.file ? code.file.hash : await hashOf(code.source), size: code.file ? code.file.size : sizeOf(code.source), version: await versionOf(id, code, after), after: id === asked ? after : null, afterId: isText(afterId) ? afterId : null, writtenBy: nameOf(sender), writer: {id: sender, mine: sender === core.userId}, addedBy: addedBy === sender ? null : nameOf(addedBy),
      mayStillChange: [sender, addedBy].every(id => (find(id)?.level ?? -Infinity) >= levelNeeded(levels)),
      encrypted: isEncrypted === true,
      trustIssue: trustIssueIn(core, roomId, found, {strict: true}),
    }
    return {about, content: content!, code}
  }
  const look: ChatApi['roomExtensions']['look'] = async (roomId, extension) => (await messageOf(roomId, extension)).about

  return {
    mayChange: async roomId => {
      const [{own_power_level: own}, levels] = await Promise.all([members.permissions({room_id: roomId}), members.powerLevels({room_id: roomId})])
      return own >= levelNeeded(levels)
    },
    whoMayChange: async roomId => {
      const [there, levels] = await Promise.all([people.inRoom(roomId), members.powerLevels({room_id: roomId})])
      return there.filter(({level, invited}) => !invited && level >= levelNeeded(levels))
    },
    forEveryone: async roomId => {
      const [{own_power_level: own, can_change_power_levels: mayChangeRoles}, levels] = await Promise.all([members.permissions({room_id: roomId}), members.powerLevels({room_id: roomId})])
      const [isOn, withRole] = [isForEveryone(levels), levelWithRole(levels)]
      // Nobody can set a level that's above their own, or change one that is.
      const mayDecide = mayChangeRoles && withRole !== undefined && own >= Math.max(levelNeeded(levels), withRole)
      return {isOn, mayDecide: mayDecide && (isOn || everyoneMayWrite(roomId, levels))}
    },
    setForEveryone: (roomId, isOn) => changeLevels(engine, roomId, 'everyone may offer extensions now', ({events, users_default, state_default}) => {
      // The server's own words, so also without what's usual, or with numbers as text.
      const usual = Number(users_default ?? 0)
      const level = isOn ? usual : levelWithRole({users_default: usual, state_default: Number(state_default ?? LEVEL.moderator)})
      if (level === undefined) throw new Error('Everyone here is an admin, so this can’t be limited.')
      return {events: {...fields(events), [POINTER]: level}}
    }, async () => isForEveryone(await members.powerLevels({room_id: roomId})) === isOn),
    list: roomId => known.get(roomId)?.list ?? NONE,
    open: roomId => {
      onScreen = roomId
      const carried = carriedIn(roomId)
      if (carried.gapsSeen !== gaps) carried.behind = true
      refresh(roomId)
    },
    current,
    look,
    isLost: async (roomId, extension) => {
      const {code} = await messageOf(roomId, extension)
      return !!code.file && await engine.hasMedia(addressOf(code.file)) === false
    },
    load: async (roomId, extension, following) => {
      const {about, content, code} = await messageOf(roomId, extension)
      const source = code.file ? await files.load(code.file, following) : code.source
      if (code.file && readClaims(source).name !== code.name) throw new Error('The file isn’t what its message says, so achat doesn’t show it.')
      return {...about, source, isAsWritten: isAsWritten(content, source)}
    },
    put: async (roomId, {name, source}, replacing, seen, following = {}) => {
      const adding = JSON.stringify([roomId, source])
      const id = replacing ?? unfinished.get(adding) ?? crypto.randomUUID()
      const before = known.get(roomId)?.list.find(extension => extension.id === id)
      const isNew = !before
      const after = before && await look(roomId, before).then(({version}) => version, () => undefined) // deleted, or without its key
      const contentWith = (code: InMessage) => ({
        msgtype: 'm.notice', [FIELD]: {id, ...code, ...(after && {after, afterId: before!.eventId})},
        body: bodyOf(name, isNew),
      })
      const code = fitsInEvent(contentWith({source})) ? {source} : {file: await files.keep(source, mayBeEncrypted(core, roomId), following), name}
      goOut(following)
      const content = contentWith(code)
      if (!replacing) unfinished.set(adding, id)
      const sent = await messages.sendRawEvent({room_id: roomId, event_type: 'm.room.message', content})
      const isOvertaken = () => new Error('Somebody changed the extensions of this conversation at the same moment. So yours was sent as a message, but the conversation doesn’t have it. Look at theirs first.')
      if (seen && JSON.stringify(await current(roomId)) !== JSON.stringify(seen)) throw isOvertaken()
      await point(roomId, id, sent)
      if (!known.get(roomId)?.list.some(extension => extension.id === id && extension.eventId === sent)) throw isOvertaken()
      if (!replacing) unfinished.delete(adding)
      return {id, eventId: sent, addedBy: core.userId, version: await versionOf(id, code, after ?? null)}
    },
    remove: (roomId, id) => point(roomId, id, null),
  }
}
