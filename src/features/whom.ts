import {plainName} from '@/app/TrustSign'

/** They can't be seen, and could turn round the rest of a question or push it out of sight. */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu
const LONGEST_NAME = 60
/** No id should have one of these, but it's up to somebody else's server. As its code, or two ids could look the same. */
const ODD_IN_ID = /[\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu
const plainId = (id: string) => id.replace(ODD_IN_ID, sign => `[U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`)
const shortened = (name: string, most: number) => {
  const letters = [...name]
  return letters.length > most ? `${letters.slice(0, most).join('').trimEnd()}…` : name
}
/** A name that somebody else chose, for a question or a button. */
export const plainly = (name: string, most = LONGEST_NAME) => shortened(plainName(name.replace(INVISIBLE, '')), most)

/** Whom a question is about: what to call them, and the whole id for a line of its own (`Question.id`), because anyone can take any name.
 *  Without a name, the id is all there is. */
export const whom = ({name, id}: {name: string; id: string}): {name: string; id?: string} => {
  const own = name.endsWith(`(${id})`) ? name.slice(0, -id.length - 2) : name
  return own === id || !own.trim() ? {name: plainId(id)} : {name: plainly(own), id: plainId(id)}
}
