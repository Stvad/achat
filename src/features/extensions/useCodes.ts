import {useEffect, useMemo, useRef, useState} from 'react'
import {useChatData, useExtensions, useWholeChat} from '@/app/context'
import type {OwnExtension, RoomExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {isSameCode, isSameName} from '../../../shared/extension'
import {codeIdOf} from './codeId'
import {inTime, SOON_MS} from './inTime'

/** Reads something about each of these, again when they're others, or for another `version`. Undefined until all of it is there, and null for what
 *  can't be read and never could. */
const useEach = <Read,>(wanted: readonly string[], read: (one: string) => Promise<Read | null>, version = 0): ReadonlyMap<string, Read | null> | undefined => {
  const [found, setFound] = useState<ReadonlyMap<string, Read | null>>(new Map())
  /** How often it asked, and which of those the newest answer is for. Any newer one counts, or none would while things change all the time. */
  const [asked, answered] = [useRef(0), useRef(0)]
  const all = JSON.stringify(wanted)
  useEffect(() => {
    const each = JSON.parse(all) as string[]
    if (!each.length) return
    const mine = ++asked.current
    void Promise.all(each.map(async one => [one, await inTime(read(one), SOON_MS).catch(() => null)] as const)).then(done => {
      if (mine < answered.current) return
      answered.current = mine
      setFound(before => new Map(done.map(([one, now]) => [one, now ?? before.get(one) ?? null])))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, version])
  return useMemo(() => {
    const each = JSON.parse(all) as string[]
    return each.every(one => found.has(one)) ? new Map(each.map(one => [one, found.get(one)!])) : undefined // without those of before
  }, [found, all])
}

/** The person's own code by its hash, without what isn't on this device yet. */
export const useCodes = (hashes: readonly string[]) => {
  const {own} = useExtensions()
  return useEach(hashes.filter(own.hasCode), own.code)
}
/** By hash, because long code takes a while to read and count. */
const codeIds = new Map<string, string>()
/** The code IDs of the person's own code, by its hash. */
export const useCodeIds = (hashes: readonly string[]) => {
  const {own} = useExtensions()
  return useEach(hashes.filter(own.hasCode), async hash => {
    const source = codeIds.has(hash) ? null : await own.code(hash)
    if (source !== null) codeIds.set(hash, await codeIdOf(source))
    return codeIds.get(hash) ?? null
  })
}
/** The code that they agreed to of one that they have, to compare another version with. Null if there's none here. */
export const useAgreed = (id: string | undefined): string | null | undefined => {
  const {own} = useExtensions()
  const hash = id === undefined ? null : own.agreedHash(id)
  const codes = useCodes(hash === null ? [] : [hash])
  return codes && (hash === null ? null : codes.get(hash) ?? null)
}
/** What a yes to this code does where they have one with its name besides the one that it's said about (`id`): `updated` if that's another version somewhere. Null
 *  if they have none. */
export const useElsewhere = (name: string | null, source: string, id?: string): 'updated' | 'stays' | null => {
  const {own} = useExtensions()
  const others = own.placesOf(name).filter(({id: its, carried, isOn}) => its !== id && (!carried || isOn))
  const codes = useCodes(others.map(({hash}) => hash))
  const isHere = others.every(({hash}) => own.hasCode(hash))
  /** Of this code, where that's all there is to compare: one that another device added can come without its code. */
  const [hashed, setHashed] = useState<{source: string; hash: string} | null>(null)
  useEffect(() => {
    let left = false
    if (!isHere) void hashOf(source).then(hash => left || setHashed({source, hash}))
    return () => { left = true }
  }, [isHere, source])
  if (!others.length || !codes || (!isHere && hashed?.source !== source)) return null
  return others.every(({hash}) => isSameCode(codes.get(hash) ?? '', source) || (!isHere && hash === hashed!.hash)) ? 'stays' : 'updated'
}
/** Which of these chats, by their ids, surely have other code by now than what the person has there (`hash`). */
export const useHavingOther = (all: readonly {carried: NonNullable<OwnExtension['carried']>; hash: string}[]): readonly string[] => {
  const {own} = useExtensions()
  const {roomExtensions} = useWholeChat()
  const asked = all.map(({carried, hash}) => ({roomId: carried.roomId, hash, about: JSON.stringify([carried.roomId, own.ofRooms.now(carried)])}))
  const found = useEach(asked.map(({about}) => about), async about => (await roomExtensions.look(...JSON.parse(about) as [string, RoomExtension])).hash)
  return asked.flatMap(({roomId, hash, about}) => {
    const its = found?.get(about)
    return its && !own.isSameVersion(its, hash) ? [roomId] : []
  })
}
/** When these versions of a chat's extension were sent, by the messages that have them. Undefined until that's known, and null for what can't be read. */
export const useSentAt = (roomId: string, extension: RoomExtension, eventIds: readonly string[]): ReadonlyMap<string, number | null> | undefined => {
  const {roomExtensions} = useWholeChat()
  return useEach(eventIds, async eventId => (await roomExtensions.look(roomId, {...extension, eventId})).sentAt ?? null)
}
/** What a chat's extensions call themselves, as far as they can be read. Undefined until that's known. */
export const useNamesIn = (roomId: string, carried: readonly RoomExtension[]): readonly string[] | undefined => {
  const {roomExtensions} = useWholeChat()
  const found = useEach(carried.map(each => JSON.stringify(each)), async each => roomExtensions.look(roomId, JSON.parse(each) as RoomExtension))
  return found && [...found.values()].flatMap(about => about?.name ?? [])
}
/** What these extensions of chats call themselves, and who shared each, as far as they can be read. `by` is null for oneself. Undefined until that's known. */
const useNamed = (all: readonly (readonly [roomId: string, RoomExtension])[]) => {
  const {roomExtensions} = useWholeChat()
  const wanted = all.map(each => JSON.stringify(each))
  const found = useEach(wanted, async one => {
    const [roomId, extension] = JSON.parse(one) as [string, RoomExtension]
    const {name, writer, writtenBy} = await roomExtensions.look(roomId, extension)
    return name === null ? null : {roomId, name, by: writer.mine ? null : writtenBy}
  })
  return found && wanted.flatMap(one => found.get(one) ?? [])
}
/** Ids of the chats that were opened and have one with this name. Undefined until that's known, and none without a name. */
export const useOpenedWith = (name: string | null): readonly string[] | undefined => {
  const {own} = useExtensions()
  const found = useNamed(name === null ? [] : [...own.ofRooms.opened()].flatMap(([roomId, carried]) => carried.map(each => [roomId, each] as const)))
  return found && [...new Set(found.filter(each => isSameName(each.name, name)).map(({roomId}) => roomId))]
}
/** Has the server asked what these conversations have by now, where that isn't known. Again when others are on there, such as once another device's list came. */
export const useKnownRooms = (on: readonly NonNullable<OwnExtension['carried']>[]) => {
  const {own} = useExtensions()
  const all = JSON.stringify(on.map(({roomId, eventId}) => [roomId, eventId]))
  useEffect(() => void own.ofRooms.look((JSON.parse(all) as [string, string][]).map(([roomId]) => roomId)), [own, all])
}
/** Names that several of a chat's extensions have, with who shared each. `by` is null for oneself. Two people can add the same one at the same moment. */
export const useTwice = (roomId: string, carried: readonly RoomExtension[]): readonly {name: string; by: readonly (string | null)[]}[] => {
  const all = useNamed(carried.length > 1 ? carried.map(each => [roomId, each] as const) : []) ?? []
  return all.filter((each, i) => all.findIndex(({name}) => isSameName(name, each.name)) === i).map(({name}) => ({name, by: all.filter(each => isSameName(each.name, name)).map(({by}) => by)})).filter(({by}) => by.length > 1)
}
/** Whether a chat has one with a name, also if only what the person has from there says so. Undefined until that's known. */
export const useIsIn = (roomId: string, carried: readonly RoomExtension[]): ((name: string) => boolean) | undefined => {
  const {own} = useExtensions()
  const found = useNamed(carried.map(each => [roomId, each] as const))
  return found && (name => found.some(each => isSameName(each.name, name)) || own.placesOf(name).some(({carried: its}) => its?.roomId === roomId && own.ofRooms.has(roomId, its)))
}
/** Goes up whenever something in the chat changes, to ask again then: a room can be there before the engine has its roles, and until then nobody may do anything. */
const useVersion = (roomId: string | null) => useChatData(chat => (roomId === null ? 0 : chat.version()), [roomId])
/** Whether they may change what this conversation has. Not knowing isn't a no: the server has the last word anyway. */
export const useMayChange = (roomId: string | null): boolean | undefined => {
  const chat = useWholeChat()
  const read = useEach(roomId === null ? [] : [roomId], chat.roomExtensions.mayChange, useVersion(roomId))
  return read && (roomId === null || (read.get(roomId) ?? true))
}
/** Whether everyone may, and whether this person may decide that. Null if it can't be read. */
export const useForEveryone = (roomId: string) => useEach([roomId], useWholeChat().roomExtensions.forEveryone, useVersion(roomId))?.get(roomId)
