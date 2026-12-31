import {composersOf, type Composers} from '@/app/context'
import type {TextBox} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import {CAPTION, stagingOf} from './staging'

/** Adds files that someone picked for this chat. What they typed already goes along as the caption, unless it's a change to a message. */
export const addHere = (chat: ChatApi, roomId: string, files: readonly File[]): void => {
  const composers = composersOf(chat)
  const {text, mentions, mode} = composers.read(roomId)
  const isDraft = mode?.text === undefined && !!text.trim()
  void stagingOf(chat).add(roomId, files, isDraft ? {body: text, mentions} : undefined)
  if (isDraft) composers.clear(roomId) // only now, or it could be on neither side if achat closes
}

/** Once no files are left, because they were sent, taken out or given up: what was typed for them goes back to the text box,
 *  or to the one in the room where the chat goes on. */
export const takeBack = (chat: ChatApi, roomId: string, composers: Composers = composersOf(chat), to = roomId): void => {
  const staging = stagingOf(chat)
  const {items, caption, mentions} = staging.of(roomId)
  if (items.length > 0 || !caption) return
  composers.restore(to, {body: caption, mentions}, null)
  staging.setCaption(roomId, '')
}

/** At the start, for words whose files weren't kept: only the text box and the drafts show them, and in a room that was closed
 *  there's no text box to take them back. */
export const takeAllBack = (chat: ChatApi): () => void => {
  let ended = false
  const places = [...chat.drafts.saved(CAPTION).keys()]
  const staging = stagingOf(chat)
  if (places.length) void staging.loaded.then(() => places.filter(place => !staging.of(place).items.length).forEach(async place => {
    const [roomId, threadId] = place.split(' ') // a thread's has a second part
    const [where, composers] = threadId ? [chat.threads.in(roomId, threadId), composersOf(chat).in(threadId)] : [chat, composersOf(chat)]
    await stagingOf(where).loaded
    if (!ended) takeBack(where, roomId, composers)
  }))
  return () => { ended = true }
}

/** Those that are on their way there. */
const carried = new Set<number>()
/** Takes the files that wait at one text box to another, with what's written under them. Here they stay until they're kept
 *  there, so that nothing is lost if achat closes meanwhile. */
export const carryFiles = async (from: TextBox, to: TextBox): Promise<void> => {
  const here = stagingOf(from.chat)
  await here.loaded
  here.stop(from.roomId) // a video can take minutes, and would go to where nobody reads any more
  const {items, caption, mentions, sending, size, photoSize} = here.of(from.roomId)
  const files = items.filter(({id}) => !carried.has(id))
  if (sending || !files.length) return takeBack(from.chat, from.roomId, composersOf(to.chat), to.roomId)
  files.forEach(({id}) => carried.add(id))
  const there = stagingOf(to.chat)
  const isFirst = !there.of(to.roomId).items.length
  const kept = there.add(to.roomId, files.map(({file}) => file), {body: caption, mentions})
  if (isFirst) {
    there.setSize(to.roomId, size)
    there.setPhotoSize(to.roomId, photoSize)
  }
  here.setCaption(from.roomId, '')
  await kept
  files.forEach(({id}) => {
    here.remove(from.roomId, id)
    carried.delete(id)
  })
}
