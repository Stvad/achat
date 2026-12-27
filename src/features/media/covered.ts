import {useSyncExternalStore, type MouseEvent} from 'react'
import {routeNow} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import type {FileOf} from '@/chat/api'
import {isMarked} from '@/chat/words'

/** The photos and videos that someone chose to see although their senders hid them, by `pictureId`. The chat, the large picture
 *  and the page with all photos go by the same ones. */
let uncovered: ReadonlySet<string> = new Set()
/** The chat they're in. */
let where: string | null = null
const listeners = new Set<() => void>()
const change = (next: ReadonlySet<string>) => {
  uncovered = next
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
// Like hidden words. Someone else may be looking when they come back.
addEventListener('hashchange', () => { if (uncovered.size && routeNow().roomId !== where) change(new Set()) })

export const uncover = (id: string): void => {
  where = routeNow().roomId
  change(new Set([...uncovered, id]))
}

/** One of your own can have been uncovered while it was on its way, when it had only its `transactionId`. */
type Hidden = Pick<FileOf, 'attachment'> & {transactionId?: string | null}
/** Whether it may only be shown after a tap. Until then nothing may load it, and its name isn't said either. */
export const isCovered = (file: Hidden, id: string): boolean => isMarked(file) && !uncovered.has(id) && !uncovered.has(file.transactionId ?? '')
export const useCovered = (file: Hidden | undefined, id: string): boolean => useSyncExternalStore(subscribe, () => !!file && isCovered(file, id))

export const nameOf = ({kind}: Pick<FileOf, 'kind'>) => (kind === 'm.video' ? 'video' : 'photo')
export const withReason = (words: string, {attachment}: FileOf) => (attachment?.spoiler ? `${words}: ${attachment.spoiler}` : words)

/** For the button that's covered. It shows it, and nothing more: opening or playing it is for the next tap. */
export const uncovering = (file: FileOf, id: string) => ({
  'aria-label': withReason(`Show the hidden ${nameOf(file)}`, file),
  onClick: (event: MouseEvent) => {
    dropSecondTap(event)
    uncover(id)
  },
})
