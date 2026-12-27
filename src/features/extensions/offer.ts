import type {ChatApi} from '@/chat/api'
import {readClaims} from '../../../shared/extension'

/** Those of the conversation with this name. One whose code can't be read isn't among them. */
const withName = async ({roomExtensions}: Pick<ChatApi, 'roomExtensions'>, roomId: string, name: string) => {
  const all = await Promise.all((await roomExtensions.current(roomId)).map(async extension => {
    const source = await roomExtensions.load(roomId, extension).then(code => code.source, () => null)
    return {id: extension.id, source}
  }))
  return all.filter((each): each is {id: string; source: string} => each.source !== null && readClaims(each.source).name === name)
}

/** Sends an extension of one's own to a conversation, in the place of the one that it has with this name. Which one is meant, nobody can
 *  tell if there are several. `ask` is asked right before it's sent. */
export const offer = async (chat: Pick<ChatApi, 'roomExtensions' | 'roomSettings'>, room: {id: string; name: string}, {name, source}: {name: string; source: string}, ask: (question: string) => boolean): Promise<void> => {
  if (!(await chat.roomSettings.allowed(room.id)).change) throw new Error(`Only someone who may change “${room.name}” for everyone can offer it there.`)
  const sameName = await withName(chat, room.id, name)
  if (sameName.some(each => each.source.trim() === source.trim())) throw new Error(`“${room.name}” has exactly this one already.`)
  const [before] = sameName.length === 1 ? sameName : []
  if (!ask(`Send the code of “${name}” to “${room.name}”? ${before ? 'It takes the place of the one with this name that’s there. Everyone who turned that on is asked again.' : 'Everyone there can look at it and turn it on for themselves.'}`)) return
  await chat.roomExtensions.put(room.id, {name, source}, before?.id)
}
