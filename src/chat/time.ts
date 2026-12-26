/** The last moment a `Date` can hold. Showing a later one throws. */
const LAST = 8_640_000_000_000_000

/** When something was sent is whatever the sender's server says, which can be any number. */
export const possibleTime = (at: number): number => Math.min(at, LAST)
