import {roomWordsFacet} from '@/app/extensionPoints'

export const roomWordsFeature = [
  roomWordsFacet.of({id: 'newest-message', words: ({room}) => ({text: room.preview})}),
  roomWordsFacet.of({id: 'closed', words: ({room}) => (room.replaced ? {text: 'This chat is closed'} : null)}),
  roomWordsFacet.of({id: 'new-in-threads', words: ({room: {newOnlyInThreads: count}}) => (count > 0 ? {text: `${count} new in threads`} : null)}),
]
