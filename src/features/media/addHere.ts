import {composersOf} from '@/app/context'
import type {ChatApi} from '@/chat/api'
import {stagingOf} from './staging'

/** Adds files that someone picked for this chat. What they typed already goes along as the caption, unless it's a change to a message. */
export const addHere = (chat: ChatApi, roomId: string, files: readonly File[]): void => {
  const composers = composersOf(chat)
  const {text, mentions, mode} = composers.read(roomId)
  const isDraft = mode?.text === undefined && !!text.trim()
  void stagingOf(chat).add(roomId, files, isDraft ? {body: text, mentions} : undefined)
  if (isDraft) composers.setText(roomId, '') // only now, or it could be on neither side if achat closes
}
