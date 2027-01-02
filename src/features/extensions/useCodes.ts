import {useEffect, useRef, useState} from 'react'
import {useChatData, useExtensions, useWholeChat} from '@/app/context'
import type {OwnExtension} from '@/chat/api'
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
  return wanted.every(one => found.has(one)) ? found : undefined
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
/** Has the server asked what these conversations have by now, where that isn't known. Again when others are on there, such as once another device's list came. */
export const useKnownRooms = (on: readonly NonNullable<OwnExtension['carried']>[]) => {
  const {own} = useExtensions()
  const all = JSON.stringify(on.map(({roomId, eventId}) => [roomId, eventId]))
  useEffect(() => void own.ofRooms.look((JSON.parse(all) as [string, string][]).map(([roomId]) => roomId)), [own, all])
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
