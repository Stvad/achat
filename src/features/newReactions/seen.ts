import {useEffect, type RefObject} from 'react'
import {isSomebodyThere} from '@/app/attendance'
import {useChat, useChatData} from '@/app/context'
import type {Message} from '@/chat/api'

const LOOK_AGAIN_MS = 500

/** The emoji under a message that somebody gave since this person last saw it. */
export const useUnseen = ({roomId, eventId}: Message): readonly string[] =>
  JSON.parse(useChatData(chat => JSON.stringify(chat.newReactions.unseen(roomId).filter(one => one.eventId === eventId).map(({key}) => key)), [roomId, eventId])) as string[]

/** Whether somebody can see any of what's in there, and nothing lies over it, such as a thread. */
const isInSight = (element: Element): boolean => isSomebodyThere() && [...element.children].some(child => {
  const {left, top, width, height} = child.getBoundingClientRect()
  const there = document.elementFromPoint(left + width / 2, top + height / 2)
  return there !== null && child.contains(there)
})

/** Counts a message's reactions as seen once they're on the screen. */
export const useSeenOnScreen = (element: RefObject<Element | null>, {roomId, eventId}: Message, isWanted: boolean) => {
  const chat = useChat()
  useEffect(() => {
    if (!isWanted || eventId === null) return
    let timer: ReturnType<typeof setInterval> | undefined
    const look = () => { if (isInSight(element.current!)) chat.newReactions.seen(roomId, eventId) }
    const observer = new IntersectionObserver(entries => {
      clearInterval(timer)
      if (!entries.at(-1)!.isIntersecting) return
      look()
      timer = setInterval(look, LOOK_AGAIN_MS)
    })
    observer.observe(element.current!)
    return () => {
      clearInterval(timer)
      observer.disconnect()
    }
  }, [chat, element, roomId, eventId, isWanted])
}
