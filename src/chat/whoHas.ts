import type {ChatApi} from './api'

/** What each person's achat says of them in `dev.achat.value`, beside what extensions share (`values.ts`, which lets no extension near this name). */
const NAME = 'dev.achat.extensions'
const NOTHING: ReadonlyMap<string, string> = new Map()

const isPair = (id: string | undefined, eventId: string | undefined): eventId is string => !!id && /^[\w-]{1,64}$/.test(id) && !!eventId && /^\$\S{1,254}$/.test(eventId)
/** Each extension that's on, and the message with the version that they have. An event can have only so much, so it's in few characters. */
export const toWords = (on: ReadonlyMap<string, string>): string => [...on].sort(([one], [other]) => (one < other ? -1 : 1)).map(pair => pair.join(' ')).join(' ')
/** Everything in it may be anything. */
export const fromWords = (words: unknown): ReadonlyMap<string, string> | null => {
  if (typeof words !== 'string') return null
  if (words === '') return NOTHING
  const parts = words.split(' ')
  const pairs = parts.flatMap((id, i) => (i % 2 ? [] : [[id, parts[i + 1]] as const]))
  return new Map(pairs.filter((pair): pair is [string, string] => isPair(...pair)))
}

/** Who has which of a conversation's extensions on, as far as their achat has said so. When it does is up to `telling.ts`. */
export const createWhoHas = ({of, put}: ChatApi['values']): ChatApi['whoHas'] => {
  const read = new WeakMap<object, ReturnType<ChatApi['whoHas']['in']>>()
  return {
    in: roomId => {
      const all = of(roomId, NAME)
      if (!all) return null
      const known = read.get(all) ?? new Map(all.flatMap(({personId, value}) => {
        const on = fromWords(value)
        return on ? [[personId, on] as const] : []
      }))
      read.set(all, known)
      return known
    },
    tell: (roomId, on) => put(roomId, NAME, toWords(on)),
  }
}
