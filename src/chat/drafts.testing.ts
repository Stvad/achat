import type {Drafts, KeptFile} from './drafts'

/** Keeps things like the real one, on a device that lasts as long as the test. `reopen` is achat after it was closed. */
export const createDevice = () => {
  const texts = new Map<string, string>()
  const files = new Map<string, KeptFile & {part: string}>()
  const dropped = new Set<string>()
  /** The places of those that are too large to keep. */
  const held = new Map<string, string>()
  let [count, isFull, whileFailing] = [0, false, () => {}]
  let places: ReadonlySet<string> = new Set()
  const listeners = new Set<() => void>()
  const changed = () => {
    places = new Set([...[...files.values()].map(({place}) => place), ...held.values()])
    listeners.forEach(listener => listener())
  }
  const reopen = (): Drafts => {
    const made = new Set<number>()
    held.clear()
    return {
      saved: part => new Map([...texts].flatMap(([key, value]) => {
        const [itsPart, place] = JSON.parse(key) as [string, string]
        return itsPart === part ? [[place, JSON.parse(value) as unknown]] : []
      })),
      save: (part, place, value) => {
        const key = JSON.stringify([part, place])
        if (value === null) texts.delete(key)
        else texts.set(key, JSON.stringify(value))
      },
      texts: {areKept: () => true, subscribe: () => () => {}},
      files: {
        all: async part => [...files.values()].filter(file => file.part === part && 0 in file.pieces && !made.has(file.id)),
        newId: () => {
          made.add(++count)
          return count
        },
        keep: async (part, place, id, value, piece = 0) => {
          const key = JSON.stringify([part, place, id])
          if (dropped.has(key)) return false
          if (isFull) {
            whileFailing()
            return false
          }
          const pieces = [...files.get(key)?.pieces ?? []]
          pieces[piece] = value
          files.set(key, {part, place, id, pieces})
          changed()
          return true
        },
        hold: (part, place, id) => {
          held.set(JSON.stringify([part, place, id]), place)
          changed()
        },
        drop: async (part, place, id) => {
          const key = JSON.stringify([part, place, id])
          dropped.add(key)
          held.delete(key)
          files.delete(key)
          changed()
        },
        places: () => places,
        subscribe: listener => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
    }
  }
  /** `meanwhile` happens while something can't be written. */
  const fill = (full = true, meanwhile = () => {}) => { [isFull, whileFailing] = [full, meanwhile] }
  return {reopen, fill, isEmpty: () => texts.size === 0 && files.size === 0}
}
