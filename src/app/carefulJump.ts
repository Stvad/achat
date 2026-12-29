import {useCallback} from 'react'
import {useJump, useWholeChat} from './context'
import type {ChatApi} from '@/chat/api'

const ANSWER_MS = 3000

/** Whether something before a message is still unread, in the room or in the thread that it's in. Also true while nobody knows. */
export const hasUnreadBefore = async (chat: ChatApi, roomId: string, eventId: string): Promise<boolean> => {
  const threadId = await chat.threads.of(roomId, eventId) ?? null
  const place = threadId === null ? chat : chat.threads.in(roomId, threadId)
  const unread = await place.reading.firstUnread(roomId)
  if (unread === null) return false
  const messages = place.messages(roomId)
  const first = messages.findIndex(message => message.eventId === unread)
  // One that isn't loaded is older than all that are.
  return first < 0 || messages.findIndex(message => message.eventId === eventId) > first
}

/** Goes to a message of the room, unless something before it is unread: `Timeline` counts all of that as read once the view is there,
 *  though nobody has seen it. Says whether it could. */
export const useCarefulJump = (roomId: string) => {
  const chat = useWholeChat()
  const jump = useJump()
  return useCallback(async (eventId: string): Promise<boolean> => {
    const from = location.hash
    const tooLong = new Promise<true>(resolve => { setTimeout(resolve, ANSWER_MS, true) })
    const isTooFar = await Promise.race([hasUnreadBefore(chat, roomId, eventId).catch(() => true), tooLong])
    if (location.hash !== from) return true // gone elsewhere meanwhile
    if (!isTooFar) void jump(roomId, eventId)
    return !isTooFar
  }, [chat, jump, roomId])
}
