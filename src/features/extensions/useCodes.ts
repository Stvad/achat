import {useEffect, useState} from 'react'
import {useExtensions, useWholeChat} from '@/app/context'
import {inTime, SOON_MS} from './inTime'

/** Reads something about each of these, again when they're others. Undefined until all of it is there, and null for what can't be read. */
const useEach = <Read,>(wanted: readonly string[], read: (one: string) => Promise<Read | null>): ReadonlyMap<string, Read | null> | undefined => {
  const [found, setFound] = useState<ReadonlyMap<string, Read | null>>(new Map())
  const all = JSON.stringify(wanted)
  useEffect(() => {
    const each = JSON.parse(all) as string[]
    if (!each.length) return
    let isOver = false
    void Promise.all(each.map(async one => [one, await inTime(read(one), SOON_MS).catch(() => null)] as const)).then(done => { if (!isOver) setFound(new Map(done)) })
    return () => { isOver = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all])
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
/** Whether they may change what this conversation has. Not knowing isn't a no: the server has the last word anyway. */
export const useMayChange = (roomId: string | null): boolean | undefined => {
  const chat = useWholeChat()
  const read = useEach(roomId === null ? [] : [roomId], chat.roomExtensions.mayChange)
  return read && (roomId === null || (read.get(roomId) ?? true))
}
/** Whether everyone may, and whether this person may decide that. Null if it can't be read. */
export const useForEveryone = (roomId: string) => useEach([roomId], useWholeChat().roomExtensions.forEveryone)?.get(roomId)
