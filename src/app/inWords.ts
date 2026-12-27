import type {Message} from '@/chat/api'
import {placeName} from '@/chat/places'
import {hasSpoiler, wordsOf} from './Undrawn'

const INSTEAD: Partial<Record<string, string>> = {
  deleted: 'A message that was deleted', undecryptable: 'A message that can’t be decrypted yet', unsupported: 'Something achat can’t show yet',
  'm.image': 'Photo', 'm.video': 'Video', 'm.audio': 'Sound', 'm.sticker': 'Sticker', gallery: 'Several files',
}

/** A message in a few words, where it isn't shown itself. What's only an end of one has less to tell it by. */
export const inWords = (message: Message | (Pick<Message, 'kind' | 'body' | 'caption'> & {voice: boolean})): string => {
  const {kind, body, caption} = message
  if ('content' in message && hasSpoiler(message)) return wordsOf(message).trim() || 'Hidden words'
  if (caption) return caption
  if ('content' in message ? message.attachment?.voice : message.voice) return 'Voice message'
  return INSTEAD[kind] ?? (kind === 'm.location' ? placeName(body) : body)
}
