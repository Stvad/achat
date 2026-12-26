import type {Message} from './api'

type FromOthers = Pick<Message, 'id' | 'replyTo' | 'seenBy'>

/** Adds to messages what depends on other messages. Gives back the same objects, and the same list,
 *  where nothing changed, so that nothing is drawn again for it. */
export const createAssembler = () => {
  let previous: readonly Message[] = []
  let known = new Map<string, {own: Message; others: string; message: Message}>()
  return (parts: readonly {own: Message; others: FromOthers}[]): readonly Message[] => {
    const next: typeof known = new Map()
    const messages = parts.map(({own, others: fromOthers}) => {
      const others = JSON.stringify(fromOthers)
      const before = known.get(fromOthers.id)
      const entry = before?.own === own && before.others === others ? before : {own, others, message: {...own, ...fromOthers}}
      next.set(fromOthers.id, entry)
      return entry.message
    })
    known = next
    if (messages.length !== previous.length || messages.some((message, i) => message !== previous[i])) previous = messages
    return previous
  }
}
