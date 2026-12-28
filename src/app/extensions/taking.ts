import type {ChatApi, ExtensionCode, OwnExtension, RoomExtension} from '@/chat/api'
import {readClaims} from '../../../shared/extension'

/** What it takes to find out about a new version. */
export type Asked = Pick<ChatApi, 'roomExtensions' | 'identities'>
export type Takes = NonNullable<OwnExtension['takes']>

/** How many versions may have come since this device last looked. Each is read. */
const MOST_BETWEEN = 20

/** Whether it comes after the version that they have. The hashes say so, whoever wrote what's in between: the server can name an
 *  older version again, and any message for any id. */
const comesAfter = async (read: (eventId: string) => Promise<ExtensionCode>, now: ExtensionCode, version: string): Promise<boolean> => {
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
export const readTaken = async ({roomExtensions, identities}: Asked, roomId: string, extension: RoomExtension, {people, version}: Takes): Promise<ExtensionCode | null> => {
  const read = (eventId: string) => roomExtensions.load(roomId, {...extension, eventId})
  const code = await read(extension.eventId)
  const {source, writer, encrypted, trustIssue, addedBy, mayStillChange} = code
  if (readClaims(source).name === null || !encrypted || trustIssue || addedBy !== null || !mayStillChange || writer.mine || !people.includes(writer.id)) return null
  if ((await identities.look(writer.id)).trust !== 'verified') return null
  return await comesAfter(read, code, version) ? code : null
}
