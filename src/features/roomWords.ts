import {roomWordsFacet} from '@/app/extensionPoints'

export const roomWordsFeature = [
  roomWordsFacet.of({id: 'newest-message', words: ({room}) => ({text: room.preview})}),
  roomWordsFacet.of({id: 'closed', words: ({room}) => (room.sentTooLate ? {label: 'Sent too late', text: room.preview} : room.replaced ? {text: 'This chat is closed'} : null)}),
  roomWordsFacet.of({id: 'new-in-threads', words: ({room: {newOnlyInThreads: count, newInThreadsMayBeFewer: mayBeFewer}}) => (count > 0 ? {text: mayBeFewer ? 'New in threads' : `${count} new in threads`} : null)}),
]
