import {hashOf} from '@/chat/hash'
import {asBeforeSending} from '../../../shared/extension'

/** The same for the same code (`isSameCode`), whether or not it was sent. It isn't the `hash` of an extension, which is of every character. */
export const codeIdOf = (source: string): Promise<string> => hashOf(asBeforeSending(source))

const SHORT = 8
const inFours = (id: string) => id.toUpperCase().replace(/.{4}(?=.)/g, '$& ')
/** To read out to somebody. If two of these differ, so does the code. If they're the same, that says nothing for sure: only all of it does. */
export const shortOf = (id: string): string => inFours(id.slice(0, SHORT))
export const allOf = inFours
