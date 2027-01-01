import type {TimelineItemView} from '@/engine/generated/protocol'

/** Gives what the engine hides no content to go by. Of other state it hides what it has no words for. */
export const asListed = (item: TimelineItemView): TimelineItemView => {
  const {visibility, content} = item
  const hasWords = content.kind === 'membership' || content.kind === 'profile_change' || (content.kind === 'state_event' && content.change !== null)
  if (visibility !== 'hidden' || !hasWords) return item
  return {...item, content: {kind: 'hidden_event', event_type: content.kind === 'state_event' ? content.event_type : 'm.room.member', content: null, redacts: null}}
}
