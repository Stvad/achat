import {useSyncExternalStore} from 'react'
import {routeNow} from '@/app/route'
import type {FileOf} from '@/chat/api'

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

/** Whether it may only be shown after a tap. Until then nothing may load it, and its name isn't said either. */
export const isCovered = ({attachment}: Pick<FileOf, 'attachment'>, id: string): boolean => typeof attachment?.spoiler === 'string' && !uncovered.has(id)
export const useCovered = (file: Pick<FileOf, 'attachment'> | undefined, id: string): boolean => useSyncExternalStore(subscribe, () => !!file && isCovered(file, id))

const nameOf = ({kind}: Pick<FileOf, 'kind'>) => (kind === 'm.video' ? 'video' : 'photo')
const withReason = (words: string, {attachment}: FileOf) => (attachment?.spoiler ? `${words}: ${attachment.spoiler}` : words)
export const showLabel = (file: FileOf): string => withReason(`Show the hidden ${nameOf(file)}`, file)
export const hiddenWords = (file: FileOf): string => withReason('Hidden', file)
export const showWords = (file: FileOf): string => `Show ${nameOf(file)}`
