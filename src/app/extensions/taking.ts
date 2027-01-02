import type {ChatApi, ExtensionAbout, ExtensionCode, RoomExtension} from '@/chat/api'
import {LARGE} from '../../../shared/codeFile'
import {readClaims} from '../../../shared/extension'

/** What it takes to find out about a new version. */
export type Asked = Pick<ChatApi, 'roomExtensions' | 'identities'>

/** How many versions may have come since this device last looked. Each is read. */
const MOST_BETWEEN = 20

/** The version that this one took the place of. The hashes say so: the server can name an older version again, and any message for any id. Null if there's
 *  none, or if it's surely another one that the message has now. */
export const versionBefore = async <About extends ExtensionAbout>(read: (eventId: string) => Promise<About>, {after, afterId}: Pick<ExtensionAbout, 'after' | 'afterId'>): Promise<About | null> => {
  if (after === null || afterId === null) return null
  const before = await read(afterId)
  return before.version === after ? before : null
}

/** Whether it comes after the version that they have, whoever wrote what's in between. */
const comesAfter = async (read: (eventId: string) => Promise<ExtensionAbout>, now: ExtensionAbout, version: string): Promise<boolean> => {
  let one: ExtensionAbout | null = now
  for (let n = 0; n <= MOST_BETWEEN && one; n++) {
    if (one.after === version) return true
    one = await versionBefore(read, one)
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
