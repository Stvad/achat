import type {ChatApi, ExtensionAbout, ExtensionCode, RoomExtension} from '@/chat/api'
import {LARGE} from '../../../shared/codeFile'
import {readClaims} from '../../../shared/extension'

/** What it takes to find out about a new version. */
export type Asked = Pick<ChatApi, 'roomExtensions' | 'identities'>

/** How many versions may have come since this device last looked. Each is read. */
const MOST_BETWEEN = 20

/** Whether it comes after the version that they have. The hashes say so, whoever wrote what's in between: the server can name an
 *  older version again, and any message for any id. */
const comesAfter = async (read: (eventId: string) => Promise<ExtensionAbout>, now: ExtensionAbout, version: string): Promise<boolean> => {
  let one = now
  for (let n = 0; n <= MOST_BETWEEN && one.after !== null; n++) {
    if (one.after === version) return true
    if (one.afterId === null) return false
    const before = await read(one.afterId)
    if (before.version !== one.after) return false
    one = before
  }
  return false
}

/**
 * The new version of a conversation's extension, if the person said that it needn't ask, and it's surely by somebody they were told
 * about. Null if any of that isn't certain, so that it asks as always. Rejects if it couldn't be found out.
 */
export const readTaken = async ({roomExtensions, identities}: Asked, roomId: string, extension: RoomExtension, {people, version}: {people: readonly string[]; version: string}): Promise<ExtensionCode | null> => {
  const isTheirs = ({writer, encrypted, trustIssue, addedBy, mayStillChange}: ExtensionAbout) => encrypted && !trustIssue && addedBy === null && mayStillChange && !writer.mine && people.includes(writer.id)
  // Nobody else can make this device fetch anything, and what's large is fetched only if the person wants it.
  const about = await roomExtensions.look(roomId, extension)
  if (!isTheirs(about) || about.size > LARGE) return null
  const code = await roomExtensions.load(roomId, extension, {most: LARGE})
  const {source, writer, isAsWritten} = code
  if (readClaims(source).name === null || !isAsWritten || !isTheirs(code)) return null // the server can answer differently each time
  if ((await identities.look(writer.id)).trust !== 'verified') return null
  return await comesAfter(eventId => roomExtensions.look(roomId, {...extension, eventId}), code, version) ? code : null
}
