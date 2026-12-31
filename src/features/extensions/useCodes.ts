import {useEffect, useState} from 'react'
import {useChatData, useExtensions, useWholeChat} from '@/app/context'
import {inTime, SOON_MS} from './inTime'

/** Reads something about each of these, again when they're others, or for another `version`. Undefined until all of it is there, and null for what
 *  can't be read and never could. */
const useEach = <Read,>(wanted: readonly string[], read: (one: string) => Promise<Read | null>, version = 0): ReadonlyMap<string, Read | null> | undefined => {
  const [found, setFound] = useState<ReadonlyMap<string, Read | null>>(new Map())
  const all = JSON.stringify(wanted)
  useEffect(() => {
    const each = JSON.parse(all) as string[]
    if (!each.length) return
    let isOver = false
    void Promise.all(each.map(async one => [one, await inTime(read(one), SOON_MS).catch(() => null)] as const)).then(done => { if (!isOver) setFound(before => new Map(done.map(([one, now]) => [one, now ?? before.get(one) ?? null]))) })
    return () => { isOver = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, version])
  return wanted.every(one => found.has(one)) ? found : undefined
}

/** The person's own code by its hash, without what isn't on this device yet. */
export const useCodes = (hashes: readonly string[]) => {
  const {own} = useExtensions()
  return useEach(hashes.filter(own.hasCode), own.code)
}
/** The code that they agreed to of one that they have, to compare another version with. Null if there's none here. */
export const useAgreed = (id: string | undefined): string | null | undefined => {
  const {own} = useExtensions()
  const hash = id === undefined ? null : own.agreedHash(id)
  const codes = useCodes(hash === null ? [] : [hash])
  return codes && (hash === null ? null : codes.get(hash) ?? null)
}
/** Another one whenever something in the chat changes. A room can be there before the engine has its roles, and until then nobody may do anything. */
const useVersion = (roomId: string | null) => useChatData(chat => (roomId === null ? 0 : chat.version()), [roomId])
/** Whether they may change what this conversation has. Not knowing isn't a no: the server has the last word anyway. */
export const useMayChange = (roomId: string | null): boolean | undefined => {
  const chat = useWholeChat()
  const read = useEach(roomId === null ? [] : [roomId], chat.roomExtensions.mayChange, useVersion(roomId))
  return read && (roomId === null || (read.get(roomId) ?? true))
}
/** Whether everyone may, and whether this person may decide that. Null if it can't be read. */
export const useForEveryone = (roomId: string) => useEach([roomId], useWholeChat().roomExtensions.forEveryone, useVersion(roomId))?.get(roomId)
