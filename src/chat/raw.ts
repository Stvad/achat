/** An event as it was sent. Everything in it may be anything. */
export type Raw = Partial<Record<string, unknown>>
export const fieldsOf = (value: unknown): Raw => (typeof value === 'object' && value !== null ? value as Raw : {})

export const isId = (value: unknown): value is string => typeof value === 'string' && value !== ''
export const isRedacted = ({unsigned}: Raw): boolean => !!fieldsOf(unsigned).redacted_because

/** Null if it isn't one. Whoever sent it, and the server, chose what's in there. */
export const reactionIn = ({event_id: id, type, sender, content}: Raw): {id: string; sender: string; eventId: string; key: string} | null => {
  const {rel_type: relation, event_id: eventId, key} = fieldsOf(fieldsOf(content)['m.relates_to'])
  return type === 'm.reaction' && relation === 'm.annotation' && isId(id) && isId(sender) && isId(eventId) && isId(key) ? {id, sender, eventId, key} : null
}

/** What an event deletes, by the server's ids. Which place has that depends on the version of the room. */
export const redactedBy = ({type, redacts, content}: Raw): string[] =>
  (type === 'm.room.redaction' ? [redacts, fieldsOf(content).redacts].filter(id => typeof id === 'string') : [])
