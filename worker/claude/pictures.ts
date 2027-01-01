// Pictures and other files that come with what somebody writes. Only pictures and extensions can be passed on.
import {threadOf, type Desk} from './desk'
import {fields, type MatrixEvent} from './matrix'
import {answeredBy, extensionOf, pictureOf, textOf, type Passed, type Request} from './request'

/** From the first of several to the words. A large one takes a while on a slow phone. */
const APART = 5 * 60 * 1000
const FILES: Record<string, string> = {'m.image': 'picture', 'm.file': 'file', 'm.video': 'video'}

const kindOf = ({type, content}: MatrixEvent): string | undefined => (type === 'm.room.message' && typeof content.msgtype === 'string' && Object.hasOwn(FILES, content.msgtype) ? FILES[content.msgtype] : undefined)
export const hasFile = (event: MatrixEvent): boolean => kindOf(event) !== undefined

/** The thread's first message, or null outside of threads. */
const placeOf = (event: MatrixEvent) => (threadOf(event) === event.id ? null : threadOf(event))

/** The files that somebody sent right before this one, in order. achat sends several one by one: the first
 *  carries what they answer, and the last the words. */
const sentWith = async ({matrix, runs}: Desk, event: MatrixEvent): Promise<MatrixEvent[]> => {
  const others: MatrixEvent[] = []
  for (const other of answeredBy(event.content) === null ? await matrix.before(event.id) : []) {
    const isEditOrDeleted = fields(other.content['m.relates_to']).rel_type === 'm.replace' || other.content.msgtype === undefined
    if (other.sender !== event.sender || isEditOrDeleted || placeOf(other) !== placeOf(event)) continue
    if (!hasFile(other) || textOf(other.content) || event.sentAt - other.sentAt > APART) break
    others.unshift(other)
    if (answeredBy(other.content) !== null) break
  }
  const passedOn = others.length ? await runs.followUpsAmong(others.map(({id}) => id)) : []
  return others.filter(({id}) => !passedOn.includes(id)) // a session in the thread has had those
}

/** A request with the files that were sent together with it, and with what the first of them answers. */
export const withOthers = async (desk: Desk, event: MatrixEvent, request: Request): Promise<{request: Request; others: MatrixEvent[]}> => {
  const others = request.addressed && hasFile(event) ? await sentWith(desk, event) : []
  const answers = others.length ? answeredBy(others[0].content) : null
  return {others, request: answers === null ? request : {...request, answers, refersTo: [...new Set([...request.refersTo, answers])]}}
}

/** Where the pictures among these files are, and what whoever sent them has to know. `others`: how many of
 *  the files came without the words, so that nobody can see that they belong to them. */
export const readFiles = (files: MatrixEvent[], others: number): {pictures: string[]; extensions: Passed[]; note: string} => {
  const extensions = files.flatMap(({content}) => extensionOf(content) ?? [])
  const found = files.filter(({content}) => extensionOf(content) === null).map(({content}) => pictureOf(content))
  const pictures = [...new Set(found.filter(url => url !== null))]
  const named = (count: number, what: string) => (!count ? [] : [count === 1 ? `One ${what}` : `${count} ${what}s`])
  const brought = [...named(pictures.length, 'picture'), ...named(extensions.length, 'extension')].map((one, i) => (i ? one.replace('One', 'one') : one))
  const left = found.filter(url => url === null).length
  return {pictures, extensions, note: [
    others && brought.length ? `${brought.join(' and ')} ${pictures.length + extensions.length === 1 ? 'goes' : 'go'} along, counting those that you sent right before this. If one is missing, send it in this thread.` : '',
    !left ? '' : files.length === 1 ? `I can’t open the ${kindOf(files[0])}, so whoever builds this only sees your words.`
      : `I can’t open ${left} of the ${files.length} files, so whoever builds this doesn’t see ${left === 1 ? 'that one' : 'those'}.`,
  ].filter(Boolean).join(' ')}
}

// A session would take the words for all there was. So these go along with them.
/** It gets the numbers of the pictures as well, but not from an old hook. */
export const picturesIn = (count: number): string => (!count ? '' : count === 1 ? '(a picture)' : `(${count} pictures)`)
/** The same for extensions, with their numbers, so that it's known whose message brought which. Who wrote their code isn't, whoever sent them. */
export const codeIn = (numbers: readonly number[]): string =>
  (!numbers.length ? '' : numbers.length === 1 ? `(an extension, as a file: number ${numbers[0]})` : `(extensions, as files: numbers ${numbers.join(', ')})`)
export const missingIn = (files: MatrixEvent[]): string => {
  const missing = files.filter(({content}) => pictureOf(content) === null && extensionOf(content) === null)
  return !missing.length ? '' : `(${missing.length === 1 ? `a ${kindOf(missing[0])}` : `${missing.length} files`} that achat couldn’t pass on)`
}
