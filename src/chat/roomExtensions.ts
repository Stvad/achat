import type {CoreEvent, RoomListItemView} from '@/engine/generated/protocol'
import {sizeOf} from '../../shared/codeFile'
import {readClaims} from '../../shared/extension'
import type {ChatApi, ExtensionAbout, RoomExtension} from './api'
import {addressOf, createCodeFiles, fitsInEvent, goOut, parseCodeFile, type CodeFile} from './codeFiles'
import {contentOf, fields, isClosed, mayBeEncrypted, type ChatCore} from './core'
import {inDiffs} from './diffs'
import {parsePictures, withPictures} from './extensionPictures'
import {fewAtOnce} from './fewAtOnce'
import {hashOf} from './hash'
import {changeLevels, levelFor} from './levels'
import {isOfState} from './ofState'
import {createPeople, LEVEL} from './people'
import {trustIssueIn} from './trust'
import {within} from './until'

/** One state event for each extension, with its id as the key. State is never encrypted, so it only names a message. */
const POINTER = 'dev.achat.room.extension'
/** In the message that has the code. Other apps show the message's text, which says what it is. */
const FIELD = 'dev.achat.extension'
const TRY_AGAIN_MS = 30_000
/** The server gives all of a room's state, so not for each message there. */
const NOW_AND_THEN_MS = 60_000
/** Two looks at the server: all of a room's state can be megabytes. Each time twice as long while changes go on, up to the longest. */
const [APART_MS, LONGEST_APART_MS] = [1000, 30_000]
const ANSWERED_WITHIN_MS = 30_000
/** How many times the wait doubles while answers take longer than that. */
const MOST_DOUBLINGS = 4
/** Each message that achat wrote about an extension is looked up once it's on the screen, which can have many. */
const LOOKED_UP_AT_ONCE = 3
/** Goes on evenly, also when somebody sets the clock. */
const now = () => performance.now()

const LATE = 'The server doesn’t answer.'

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

/** What other apps show of the message. An achat that doesn't know these words asks about the version (`isAsWritten`), also where it needn't. */
const bodyOf = (name: string, isNew: boolean) => (isNew ? `Shared the extension “${name}” with this chat. In achat, everyone can look at it and decide whether to turn it on.`
  : `Shared a new version of the extension “${name}” with this chat. In achat, everyone can look at it and decide whether to update.`)
/** What's in older messages, which go on counting. */
const formerBodyOf = (name: string, isNew: boolean) => `${isNew ? 'Added' : 'Changed'} the extension “${name}” of this conversation. Everyone who uses achat can look at its code and turn it on for themselves.`
const WORDS = [bodyOf, formerBodyOf]
const isBodyFor = (name: string | null, body: unknown, {isNew}: {isNew: boolean}) => name !== null && WORDS.some(words => body === words(name, isNew))
/** Whether it's one of these, whatever the name in it. */
const isBody = (body: string) => WORDS.some(words => [true, false].some(isNew => {
  const [before, after] = words('\n', isNew).split('\n')
  return body.startsWith(before) && body.endsWith(after)
}))
const isAsWritten = ({'m.mentions': mentions = {}, ...content}: Record<string, unknown>, source: string): boolean => {
  const {name} = readClaims(source)
  const mentionsNobody = JSON.stringify(mentions) === '{}' // the engine puts that into every message
  return mentionsNobody && Object.keys(content).every(key => ['msgtype', 'body', FIELD].includes(key)) && content.msgtype === 'm.notice' && [true, false].some(isNew => isBodyFor(name, content.body, {isNew}))
}

interface Carried {
  /** What was last said, by the server or the engine. */
  list: readonly RoomExtension[]
  /** Without those of which something else was told since. */
  shown: readonly RoomExtension[]
  /** The ids of those for which that is another version, and not that it's gone. */
  replaced: readonly string[]
  /** The message that an extension points to by what the conversation told as its `nth` news, and how many questions there had been by then. Until the server has
   *  answered a later one, no other version is shown. */
  told: Map<string, {event: string | null; asked: number; nth: number}>
  /** Only the server is asked about this room. The engine's copy can be from before a gap in syncing, or from before a change. */
  behind: boolean
  /** The number of gaps there had been when the list was last read. */
  gapsSeen: number
  /** Counts questions. */
  asked: number
  /** The last of them that was answered. Older answers don't count after that. */
  answered: number
  /** The last one that the server answered, and the one that it has to, or a later one, before no look is needed. */
  settled: number
  needed: number
  /** How many questions there had been when something last said that the list can be old. Only the server's answer to a later one settles that. */
  doubted: number
  /** How many times in a row the server took too long. */
  late: number
  /** When a look last asked the server, and how long after that the next one may. */
  lookedAt: number
  apart: number
  /** Whom a look is asking. */
  looking: 'engine' | 'server' | null
  /** Something was told meanwhile. */
  again: boolean
  /** This person was in the room, and isn't now. */
  isOut: boolean
}
const nothingYet = (): Carried => ({
  list: NONE, shown: NONE, replaced: [], told: new Map(), behind: false, gapsSeen: 0, asked: 0, answered: 0, settled: 0, needed: 0, doubted: -1, late: 0, lookedAt: -Infinity, apart: APART_MS, looking: null, again: false, isOut: false,
})

const isSettled = ({answered, settled, doubted, told}: Carried) => answered > 0 && settled > doubted && !told.size

export const createRoomExtensions = (core: ChatCore): ChatApi['roomExtensions'] => {
  const {engine, changed, rooms, onDispose} = core
  const {room_state, members, messages, timeline} = engine.rpc
  const people = createPeople(core)
  const known = new Map<string, Carried>()
  let onScreen: string | null = null
  let gaps = 0
  const planned = new Map<string, {at: number; timer: ReturnType<typeof setTimeout>}>()
  let isOver = false
  onDispose(() => {
    isOver = true
    planned.forEach(({timer}) => clearTimeout(timer))
  })

  const carriedIn = (roomId: string) => {
    const carried = known.get(roomId) ?? nothingYet()
    known.set(roomId, carried)
    return carried
  }
  const isIn = (roomId: string) => rooms().some(({room_id: id, state}) => id === roomId && state === 'joined')
  /** Whether that told of a change. */
  const show = async (carried: Carried): Promise<boolean> => {
    const shown = carried.list.filter(({id, eventId}) => !carried.told.has(id) || carried.told.get(id)!.event === eventId)
    const replaced = carried.list.filter(one => !shown.includes(one) && carried.told.get(one.id)!.event !== null).map(({id}) => id)
    if (JSON.stringify([shown, replaced]) === JSON.stringify([carried.shown, carried.replaced])) return false
    Object.assign(carried, {shown, replaced})
    await changed()
    return true
  }
  let news = 0
  const hearOf = (carried: Carried, id: string, event: string | null, asked = carried.asked, nth = ++news) => {
    if (carried.answered > asked || (carried.told.get(id)?.nth ?? 0) > nth || (carried.asked === carried.answered && !carried.list.some(one => one.id === id))) return
    carried.told.set(id, {event, asked, nth})
    void show(carried)
  }
  /** An answer that comes too late for whoever waits for it counts all the same. */
  const read = (roomId: string): Promise<void> => {
    const carried = carriedIn(roomId)
    const [nth, gapsNow, isOfServer] = [++carried.asked, gaps, carried.behind]
    const answer = (isOfServer ? room_state.fullState({room_id: roomId}) : room_state.eventsRaw({room_id: roomId, event_type: POINTER})) as Promise<readonly unknown[]>
    return within(ANSWERED_WITHIN_MS, answer.then(async state => {
      if (nth < carried.answered) return
      const found = toExtensions(state)
      const wasSettled = isSettled(carried)
      Object.assign(carried, {list: found, answered: nth, gapsSeen: gapsNow})
      if (isOfServer) {
        carried.settled = nth
        carried.told.forEach(({asked}, id) => { if (nth > asked) carried.told.delete(id) })
      } else if (found.length) plan(roomId, NOW_AND_THEN_MS)
      if (!await show(carried) && !wasSettled && isSettled(carried)) await changed()
    }), LATE)
  }
  /** One that carries something goes on running it, also when it isn't on the screen. The others are read when they open. */
  const matters = (roomId: string) => roomId === onScreen || carriedIn(roomId).list.length > 0
  /** One at a time, and always one more after the last news. */
  const refresh = (roomId: string) => {
    const carried = carriedIn(roomId)
    if (carried.looking === 'server' || (carried.looking === 'engine' && !carried.behind)) {
      carried.again = true
      return
    }
    const asking = carried.behind ? 'server' : 'engine'
    if (asking === 'server') {
      const since = now() - carried.lookedAt
      if (since < carried.apart) return plan(roomId, carried.apart - since)
      carried.apart = since < 2 * carried.apart ? Math.min(2 * carried.apart, LONGEST_APART_MS) : APART_MS
      carried.lookedAt = now()
      unplan(roomId)
    }
    Object.assign(carried, {looking: asking, again: false})
    const looked = read(roomId)
    const nth = carried.asked
    void looked.then(() => { carried.late = 0 }, (error: unknown) => {
      console.warn('A room’s extensions couldn’t be read', error)
      if (!isIn(roomId)) return
      // That answer may still be on its way.
      const isLate = asking === 'server' && (error as Error).message === LATE
      plan(roomId, TRY_AGAIN_MS * 2 ** (isLate ? carried.late : 0), isLate ? nth : undefined)
      if (isLate) carried.late = Math.min(carried.late + 1, MOST_DOUBLINGS)
    }).finally(() => {
      if (carried.looking !== asking) return
      carried.looking = null
      if (carried.again) refresh(roomId)
    })
  }
  const unplan = (roomId: string) => {
    clearTimeout(planned.get(roomId)?.timer)
    planned.delete(roomId)
  }
  /** The sooner one counts. It isn't needed any more if the server has answered question `nth` by then, or a later one. */
  const plan = (roomId: string, ms: number, nth = carriedIn(roomId).asked + 1) => {
    const carried = carriedIn(roomId)
    carried.needed = Math.max(carried.needed, nth)
    const [before, at] = [planned.get(roomId), now() + ms]
    if (isOver || (before && before.at <= at)) return
    unplan(roomId)
    planned.set(roomId, {at, timer: setTimeout(() => {
      unplan(roomId)
      if (carried.settled < carried.needed) askAgain(roomId)
    }, ms)})
  }
  const askServer = (roomId: string) => {
    carriedIn(roomId).behind = true
    return read(roomId)
  }
  const askAgain = (roomId: string) => {
    carriedIn(roomId).behind = true
    if (matters(roomId)) refresh(roomId)
  }
  const doubt = (carried: Carried) => Object.assign(carried, {behind: true, doubted: carried.asked})
  const catchUp = (roomId: string) => {
    doubt(carriedIn(roomId))
    askAgain(roomId)
  }

  core.onState((roomId, changes, isNewest) => {
    const carried = known.get(roomId)
    const mine = changes.filter(({event_type: type}) => type === POINTER)
    if (!carried || !mine.length) return
    const {asked} = carried
    for (const {state_key: id, content, event_id} of isNewest ? mine : []) {
      const [one] = toExtensions([{type: POINTER, state_key: id, sender: '-', content}])
      const nth = ++news
      void within(ANSWERED_WITHIN_MS, isOfState(engine, roomId, event_id!, POINTER), LATE).catch(() => true)
        .then(counts => { if (counts) hearOf(carried, id, one?.eventId ?? null, asked, nth) })
    }
    catchUp(roomId)
  })
  /** What a room had isn't known any more once this person was out of it. */
  const whereIn = () => known.forEach(({isOut}, roomId) => {
    if (isOut !== isIn(roomId)) return
    if (isOut) {
      carriedIn(roomId).isOut = false
      return refresh(roomId)
    }
    unplan(roomId)
    known.set(roomId, {...nothingYet(), behind: true, isOut: true})
  })
  /** The list of rooms tells that something happened, also where no conversation is open to tell what. That's with every message, too often for asking
   *  the server each time. */
  const hear = (event: CoreEvent) => {
    if (event.type !== 'room_list_diff') return
    queueMicrotask(whereIn) // once `rooms` has it
    for (const roomId of new Set(inDiffs<RoomListItemView>(event.diffs).map(({room_id}) => room_id))) {
      const carried = known.get(roomId)
      if (!carried) continue
      if (!carried.behind) refresh(roomId)
      else if (carried.list.length) plan(roomId, NOW_AND_THEN_MS)
    }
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
  /** What was sent, but the chat wasn't told that it has it. Trying again tells it, and sends no second message. */
  const untold = new Map<string, {eventId: string; code: InMessage; after: string | null}>()

  const point = async (roomId: string, id: string, event: string | null) => {
    await room_state.sendEvent({room_id: roomId, event_type: POINTER, state_key: id, content: event ? {event} : {}})
    hearOf(carriedIn(roomId), id, event)
    // The engine hears of it only later, and until then the old version would still be offered here.
    await askServer(roomId).catch(() => {
      plan(roomId, TRY_AGAIN_MS)
      throw new Error('That’s done, but achat can’t show it yet. Open this page again in a moment.')
    })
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
    const {sender, origin_server_ts: at, content} = JSON.parse(found.source) as {sender?: unknown; origin_server_ts?: unknown; content?: Record<string, {id?: unknown; source?: unknown; file?: unknown; name?: unknown; after?: unknown; afterId?: unknown; pictures?: unknown} | undefined>}
    const {id: itsId, source, file: given, name, after: before, afterId, pictures: shown} = content?.[FIELD] ?? {}
    const file = parseCodeFile(given)
    const code = isText(source) ? {source} : file && isText(name) ? {file, name} : null
    if (!isText(sender) || !code) throw new Error('achat can’t read its code. It was deleted, or this device doesn’t have the key to that message.')
    const [id, after] = [itsId, before].map(value => (isText(value) ? value : null))
    const [there, levels] = await Promise.all([people.inRoom(roomId), members.powerLevels({room_id: roomId})])
    const find = (id: string) => there.find(person => person.id === id)
    const nameOf = (id: string) => find(id)?.name ?? id
    const isEncrypted = rooms().find(({room_id}) => room_id === roomId)?.encrypted
    const pictures = parsePictures(shown)
    const itsName = code.file ? code.name : readClaims(code.source).name
    const isFirst = id === asked && after === null && isBodyFor(itsName, content!.body, {isNew: true})
    const about = {
      name: itsName, hash: code.file ? code.file.hash : await hashOf(code.source), size: code.file ? code.file.size : sizeOf(code.source), version: await versionOf(id, code, after), after: id === asked ? after : null, afterId: isText(afterId) ? afterId : null, writtenBy: nameOf(sender), writer: {id: sender, mine: sender === core.userId}, addedBy: addedBy === sender ? null : nameOf(addedBy),
      mayStillChange: [sender, addedBy].every(id => (find(id)?.level ?? -Infinity) >= levelNeeded(levels)),
      encrypted: isEncrypted === true,
      trustIssue: trustIssueIn(core, roomId, found, {strict: true}), ...(pictures.length && {pictures}),
      ...(code.source !== undefined && {source: code.source}), ...(isFirst && {isFirst}), ...(typeof at === 'number' && {sentAt: at}),
    }
    return {about, content: content!, code}
  }
  /** By message. */
  const idsPut = new Map<string, Promise<string | null>>()
  const inTurn = fewAtOnce(LOOKED_UP_AT_ONCE, ANSWERED_WITHIN_MS)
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
    setForEveryone: (roomId, isOn) => changeLevels(engine, roomId, 'everyone can share and change extensions now', ({events, users_default, state_default}) => {
      // The server's own words, so also without what's usual, or with numbers as text.
      const usual = Number(users_default ?? 0)
      const level = isOn ? usual : levelWithRole({users_default: usual, state_default: Number(state_default ?? LEVEL.moderator)})
      if (level === undefined) throw new Error('Everyone here is an admin, so this can’t be limited.')
      return {events: {...fields(events), [POINTER]: level}}
    }, async () => isForEveryone(await members.powerLevels({room_id: roomId})) === isOn),
    list: roomId => (isIn(roomId) && known.get(roomId)?.shown) || NONE,
    isSettled: roomId => isIn(roomId) && known.has(roomId) && isSettled(known.get(roomId)!),
    replaced: roomId => (isIn(roomId) && known.get(roomId)?.replaced) || [],
    open: roomId => {
      onScreen = roomId
      const carried = carriedIn(roomId)
      if (carried.gapsSeen !== gaps) doubt(carried)
      refresh(roomId)
    },
    current,
    ask: async roomId => toExtensions(await room_state.fullState({room_id: roomId}) as readonly unknown[]),
    look,
    putBy: ({kind, roomId, eventId, body}) => {
      if (kind !== 'm.notice' || eventId === null || !isBody(body)) return Promise.resolve(null)
      const found = idsPut.get(eventId) ?? inTurn(() => contentOf(engine, roomId, eventId)).then(content => {
        const {id} = fields(content[FIELD])
        return isId(id) ? id : null
      })
      idsPut.set(eventId, found)
      found.catch(() => idsPut.delete(eventId))
      return found
    },
    isLost: async (roomId, extension) => {
      const {code} = await messageOf(roomId, extension)
      return !!code.file && await engine.hasMedia(addressOf(code.file)) === false
    },
    load: async (roomId, extension, following) => {
      const {about, content, code} = await messageOf(roomId, extension)
      const source = code.file ? await files.load(code.file, following) : code.source
      if (code.file && readClaims(source).name !== code.name) throw new Error('The file doesn’t match its message, so achat won’t show it.')
      return {...about, source, isAsWritten: isAsWritten(content, source)}
    },
    put: async (roomId, {name, source, pictures}, replacing, seen, following = {}) => {
      const adding = JSON.stringify([roomId, source])
      const id = replacing ?? unfinished.get(adding) ?? crypto.randomUUID()
      const before = known.get(roomId)?.list.find(extension => extension.id === id)
      const isNew = !before
      const after = before && await look(roomId, before).then(({version}) => version, () => undefined) // deleted, or without its key
      const which = JSON.stringify([roomId, id, before?.eventId, source, !!pictures?.length])
      const sentBefore = untold.get(which)
      // It can have been deleted since.
      if (!sentBefore || !(await contentOf(engine, roomId, sentBefore.eventId))[FIELD]) {
        const contentWith = (code: InMessage) => ({
          msgtype: 'm.notice', [FIELD]: {id, ...code, ...(after && {after, afterId: before!.eventId})},
          body: bodyOf(name, isNew),
        })
        // The version doesn't count them, so they're the first thing to go if it gets too long.
        const code = fitsInEvent(contentWith({source})) ? {source} : {file: await files.keep(source, mayBeEncrypted(core, roomId), following), name}
        goOut(following)
        const content = withPictures(contentWith(code), pictures, pictures => ({[FIELD]: {...contentWith(code)[FIELD], pictures}}), following)
        if (!replacing) unfinished.set(adding, id)
        untold.set(which, {eventId: await messages.sendRawEvent({room_id: roomId, event_type: 'm.room.message', content}), code, after: after ?? null})
      } else goOut(following)
      const {eventId: sent, code, after: named} = untold.get(which)!
      const isOvertaken = () => new Error('Someone else changed this chat’s extensions at the same moment. Yours was sent as a message, but the chat isn’t using it. Look at theirs first.')
      if (seen && JSON.stringify(await current(roomId)) !== JSON.stringify(seen)) throw isOvertaken()
      await point(roomId, id, sent)
      if (!known.get(roomId)?.list.some(extension => extension.id === id && extension.eventId === sent)) throw isOvertaken()
      if (!replacing) unfinished.delete(adding)
      untold.delete(which)
      return {id, eventId: sent, addedBy: core.userId, version: await versionOf(id, code, named)}
    },
    remove: (roomId, id) => point(roomId, id, null),
  }
}
