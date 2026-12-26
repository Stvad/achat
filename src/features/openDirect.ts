import {roomHref} from '@/app/route'
import type {ChatApi} from '@/chat/api'

/** Goes to the chat with only this person, unless someone has gone elsewhere while it was looked for or made. */
export const openDirect = async (chat: ChatApi, personId: string): Promise<void> => {
  const here = location.hash
  const roomId = await chat.joining.direct(personId)
  if (location.hash === here) location.hash = roomHref(roomId)
}
