import {readRoute} from '@/app/route'
import type {ChatApi} from '@/chat/api'

/** The conversations looked at since achat started, the last one first. */
const visited = new WeakMap<ChatApi, string[]>()
export const visitedIn = (chat: ChatApi): readonly string[] => visited.get(chat) ?? []

export const noteVisits = (chat: ChatApi) => {
  const note = () => {
    const {roomId} = readRoute(location.hash)
    if (roomId) visited.set(chat, [roomId, ...visitedIn(chat).filter(id => id !== roomId)])
  }
  note()
  addEventListener('hashchange', note)
  return () => removeEventListener('hashchange', note)
}
