import {roomWordsFacet} from '@/app/extensionPoints'
import {lastWords} from '@/app/sentMark'
import {reactionInWords} from './newReactions/words'

export const roomWordsFeature = [
  roomWordsFacet.of({id: 'newest-message', words: ({room}) => lastWords(room)}),
  roomWordsFacet.of({id: 'new-reaction', words: ({room: {newReaction, lastActivity}}) => (newReaction && newReaction.at > lastActivity ? {text: reactionInWords(newReaction)} : null)}),
  roomWordsFacet.of({id: 'closed', words: ({room}) => (room.replaced ? {text: 'This chat is closed'} : null)}),
  roomWordsFacet.of({id: 'sent-too-late', words: ({room}) => (room.sentTooLate ? {text: 'You wrote here after it was closed'} : null)}),
  roomWordsFacet.of({id: 'new-in-threads', words: ({room: {newOnlyInThreads: count, newInThreadsMayBeFewer: mayBeFewer}}) => (count > 0 ? {text: mayBeFewer ? 'New in threads' : `${count} new in threads`} : null)}),
]
