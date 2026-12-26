import type {Message} from '@/chat/api'

const INSTEAD: Partial<Record<string, string>> = {
  deleted: 'A message that was deleted', undecryptable: 'A message that can’t be decrypted yet', unsupported: 'Something achat can’t show yet',
  'm.image': 'Photo', 'm.video': 'Video', 'm.audio': 'Sound', 'm.sticker': 'Sticker',
}

/** A message in a few words, where it isn't shown itself. */
export const wordsOf = ({kind, body, caption, voice}: Pick<Message, 'kind' | 'body' | 'caption'> & {voice?: boolean}): string =>
  caption || (voice ? 'Voice message' : INSTEAD[kind] ?? body)
