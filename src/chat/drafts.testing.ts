import type {Drafts, KeptFile} from './drafts'

/** Keeps things like the real one, on a device that lasts as long as the test. `reopen` is achat after it was closed. */
export const createDevice = () => {
  const texts = new Map<string, string>()
  const files = new Map<string, KeptFile & {part: string}>()
  let count = 0
  const reopen = (): Drafts => ({
    saved: part => new Map([...texts].flatMap(([key, value]) => {
      const [itsPart, place] = JSON.parse(key) as [string, string]
      return itsPart === part ? [[place, JSON.parse(value) as unknown]] : []
    })),
    save: (part, place, value) => {
      const key = JSON.stringify([part, place])
      if (value === null) texts.delete(key)
      else texts.set(key, JSON.stringify(value))
    },
    files: {
      all: async part => [...files.values()].filter(file => file.part === part && 0 in file.pieces),
      newId: () => ++count,
      keep: async (part, place, id, value, piece = 0) => {
        const key = JSON.stringify([part, place, id])
        const pieces = [...files.get(key)?.pieces ?? []]
        pieces[piece] = value
        files.set(key, {part, place, id, pieces})
      },
      drop: async (part, place, id) => { files.delete(JSON.stringify([part, place, id])) },
    },
  })
  return {reopen, isEmpty: () => texts.size === 0 && files.size === 0}
}
