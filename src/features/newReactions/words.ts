import type {RoomSummary} from '@/chat/api'

/** One that its font draws, not a red emoji. */
export const HEART = '♥\uFE0E'

export const reactionInWords = ({who, key, text}: NonNullable<RoomSummary['newReaction']>): string =>
  [who, 'reacted', key, text ? `to “${text}”` : 'to your message'].filter(Boolean).join(' ')
