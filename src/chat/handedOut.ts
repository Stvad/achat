// What the chat gives to the interface, and so to extensions. Nobody may change it there: it's what achat goes by itself.

const all = new WeakSet<object>()
const pictures = new Set<string>()
const isPlain = (value: object) => Array.isArray(value) || [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null)

/** Freezes it with all that's in it, and notes that it's from here. What's in there twice, or was handed out before, takes no time. */
export const handOut = <Value>(value: Value): Value => {
  if (typeof value !== 'object' || value === null || all.has(value) || !isPlain(value)) return value
  all.add(value)
  for (const [name, part] of Object.entries(value)) {
    if (['picture', 'senderPicture'].includes(name) && typeof part === 'string') pictures.add(part)
    handOut(part)
  }
  return Object.freeze(value)
}

/** Whether exactly this object came from the chat. A copy with another address in it didn't. */
export const isHandedOut = (value: unknown): boolean => typeof value === 'object' && value !== null && all.has(value)
/** Whether a room, a space or a person has this picture. */
export const isKnownPicture = (picture: unknown): boolean => typeof picture === 'string' && pictures.has(picture)
