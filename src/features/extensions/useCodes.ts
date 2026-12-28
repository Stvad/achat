import {useEffect, useState} from 'react'
import {useExtensions, useWholeChat} from '@/app/context'

/** Reads something about each of these, again when one of them is another. Undefined until all of it is there. */
const useEach = <Read,>(wanted: readonly string[], read: (one: string) => Promise<Read | null>): ReadonlyMap<string, Read | null> | undefined => {
  const [found, setFound] = useState<ReadonlyMap<string, Read | null>>(new Map())
  const all = JSON.stringify(wanted)
  useEffect(() => {
    let isOver = false
    void Promise.all((JSON.parse(all) as string[]).map(async one => [one, await read(one).catch(() => null)] as const)).then(each => { if (!isOver) setFound(new Map(each)) })
    return () => { isOver = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all])
  return wanted.every(one => found.has(one)) ? found : undefined
}

/** The person's own code by its hash, with null for what isn't on this device. */
export const useCodes = (hashes: readonly string[]) => {
  const {own} = useExtensions()
  return useEach(hashes, own.code)
}
/** The code that they agreed to of one of their own, to compare another version with. Null if there's none here. */
export const useAgreed = (extension: {id: string; hash: string} | undefined): string | null | undefined => {
  const {own} = useExtensions()
  const isWaiting = extension && own.state(extension.id).kind === 'new'
  const key = extension && JSON.stringify([extension.id, extension.hash, isWaiting])
  const read = useEach(key === undefined ? [] : [key], one => own.agreedCode((JSON.parse(one) as [string])[0]))
  return read && (key === undefined ? null : read.get(key))
}
/** Whether they may change what this conversation has. Not knowing isn't a no: the server has the last word anyway. */
export const useMayChange = (roomId: string | null): boolean | undefined => {
  const chat = useWholeChat()
  const read = useEach(roomId === null ? [] : [roomId], chat.roomExtensions.mayChange)
  return read && (roomId === null || (read.get(roomId) ?? true))
}
