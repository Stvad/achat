import {roomHref} from '@/app/route'

/** Where a search result leads. `messageId` is unused until the conversation can open at a message. */
export const openMessageHref = (roomId: string, messageId: string): string => (void messageId, roomHref(roomId))
