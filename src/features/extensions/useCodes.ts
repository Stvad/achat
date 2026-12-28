import {useEffect, useState} from 'react'
import {useExtensions} from '@/app/context'

/** The person's own code by its hash, with null for what isn't on this device. Undefined until all of it is read. */
export const useCodes = (hashes: readonly string[]): ReadonlyMap<string, string | null> | undefined => {
  const {own} = useExtensions()
  const [read, setRead] = useState<ReadonlyMap<string, string | null>>(new Map())
  const wanted = hashes.join(' ')
  useEffect(() => {
    let isOver = false
    const all = wanted ? wanted.split(' ') : []
    void Promise.all(all.map(async hash => [hash, await own.code(hash).catch(() => null)] as const)).then(codes => { if (!isOver) setRead(new Map(codes)) })
    return () => { isOver = true }
  }, [own, wanted])
  return hashes.every(hash => read.has(hash)) ? read : undefined
}
