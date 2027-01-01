import {useCallback, useEffect, useState} from 'react'
import {useWholeChat} from '@/app/context'
import type {ChatApi} from '@/chat/api'
import {inTime} from './inTime'

// Code that isn't added yet. `localStorage` holds a few million characters in all, and what the person decided about extensions is in there,
// too. So long code waits where photos do, and its note only says which one it is.

type Drafts = ChatApi['drafts']
const [NOTES, FILES] = ['extension', 'extension-code']
const MOST_IN_NOTE = 50_000
/** Storage can hang. */
const LOOK_MS = 10_000

interface Written {
  source: string
  from?: {original?: string}
}
/** The same code twice would take twice the room. */
const once = (value: Written) => (value.from?.original === value.source ? {...value, from: {...value.from, original: undefined}, isOriginal: true} : value)
const asWritten = ({isOriginal, ...value}: Written & {isOriginal?: boolean}): Written => (isOriginal ? {...value, from: {...value.from, original: value.source}} : value)
const isLong = ({source, from}: Written) => source.length + (from?.original?.length ?? 0) > MOST_IN_NOTE
/** Not the id of a conversation, or the list would say “Draft” there. */
const placeOf = (place: string) => `the code for ${place}`

interface Long {
  value: Written
  /** False if it's only in this page. */
  isKept: boolean
  isWriting: boolean
}

/** By the place where the code would go. Nothing of it runs or is sent. */
export const createUnsentCode = (drafts: Drafts) => {
  /** What's long and was written since achat started. `files.all` doesn't have that. */
  const written = new Map<string, Long>()
  const noteOf = (place: string) => drafts.saved(NOTES).get(place) as Written & {long?: number} | undefined
  const drop = (place: string, id: number | undefined) => { if (id !== undefined) void drafts.files.drop(FILES, placeOf(place), id) }
  /** Each time with what's there last, so that typing in long code doesn't pile up. */
  const write = async (place: string, long: Long, tell: () => void) => {
    if (long.isWriting) return
    long.isWriting = true
    for (let done: Written | null = null; done !== long.value;) {
      done = long.value
      const id = drafts.files.newId()
      const isKept = await drafts.files.keep(FILES, placeOf(place), id, once(done))
      if (written.get(place) !== long) return drop(place, id)
      if (isKept) { // only now, or nothing would be there if achat closes in between
        const before = noteOf(place)?.long
        drafts.save(NOTES, place, {source: '', long: id})
        drop(place, before)
      }
      long.isKept = isKept && drafts.texts.areKept()
      tell()
    }
    long.isWriting = false
  }
  return {
    /** Undefined if nothing waits there. `later` if it takes `fetch` to say what. */
    now: (place: string): unknown => {
      const note = noteOf(place)
      return written.get(place)?.value ?? (note?.long === undefined ? note : 'later')
    },
    /** What waited there when achat started. What belongs to nothing any more goes: achat can close before a note is written. */
    fetch: async (place: string): Promise<unknown> => {
      const all = (await drafts.files.all(FILES)).filter(file => file.place === placeOf(place))
      const note = noteOf(place)
      all.filter(({id}) => id !== note?.long).forEach(({id}) => drop(place, id))
      if (note?.long === undefined) return note
      const kept = all.find(({id}) => id === note.long)?.pieces[0] as Written | undefined
      const found = kept && asWritten(kept)
      if (found && !written.has(place)) written.set(place, {value: found, isKept: true, isWriting: false})
      return written.get(place)?.value
    },
    /** `tell` is called whenever `isKept` may be another. */
    save: <T extends Written>(place: string, value: T | null, tell: () => void = () => {}) => {
      if (value && isLong(value)) {
        const long = written.get(place) ?? {value, isKept: true, isWriting: false}
        long.value = value
        written.set(place, long)
        return void write(place, long, tell)
      }
      written.delete(place)
      const before = noteOf(place)?.long
      drafts.save(NOTES, place, value)
      drop(place, before)
    },
    isKept: (place: string) => written.get(place)?.isKept ?? true, // of short code, achat says it at the top
  }
}
const all = new WeakMap<Drafts, ReturnType<typeof createUnsentCode>>()
export const unsentCode = (drafts: Drafts) => {
  const code = all.get(drafts) ?? createUnsentCode(drafts)
  all.set(drafts, code)
  return code
}

/** Like `useKept`. `value` is undefined until it's known what waits there, and `isUnread` if the device doesn't say: then it can be asked `again`. `isKept` is false
 *  if it's lost once achat closes. */
export const useUnsentCode = <T extends Written>(place: string, isWorth: (value: Partial<T>) => boolean): {value: T | null | undefined; set: (value: T | null) => void; isKept: boolean; isUnread: boolean; again: () => void} => {
  const code = unsentCode(useWholeChat().drafts)
  const worth = (found: unknown) => (found && isWorth(found as Partial<T>) ? found as T : null)
  const [value, setValue] = useState<T | null | undefined>(() => {
    const now = code.now(place)
    return now === 'later' ? undefined : worth(now)
  })
  const [isKept, setKept] = useState(() => code.isKept(place))
  const [isUnread, setUnread] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let left = false
    inTime(code.fetch(place), LOOK_MS).then(found => left || setValue(now => (now === undefined ? worth(found) : now)), error => {
      console.warn('Code that waits can’t be read', error)
      if (!left) setUnread(true)
    })
    return () => { left = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, place, tries])
  return {
    value, isKept, isUnread,
    again: () => {
      setUnread(false)
      setTries(tries + 1)
    },
    set: useCallback((next: T | null) => {
      const tell = () => setKept(code.isKept(place))
      setValue(next)
      code.save(place, next && isWorth(next) ? next : null, tell)
      tell()
    }, [code, place, isWorth]),
  }
}
