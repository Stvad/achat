/** An event as it was sent. Everything in it may be anything. */
export type Raw = Partial<Record<string, unknown>>
export const fieldsOf = (value: unknown): Raw => (typeof value === 'object' && value !== null ? value as Raw : {})

/** What an event deletes, by the server's ids. Which place has that depends on the version of the room. */
export const redactedBy = ({type, redacts, content}: Raw): string[] =>
  (type === 'm.room.redaction' ? [redacts, fieldsOf(content).redacts].filter(id => typeof id === 'string') : [])
