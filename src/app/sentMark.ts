import type {RoomSummary} from '@/chat/api'
import type {Mark, RoomWords} from './extensionPoints'

/** One is thin and the other heavy, so that they differ in more than their colour. */
const ONE = 'M4.3 13.5 9.6 18.9 19.7 7.7 18.3 6.3 9.6 15.9 5.7 12.1z'
const TWO = 'M.4 13.6 5.8 19.1 16.1 7.8 14.3 6.2 5.8 15.7 2 12zM10.4 17 12.4 19.1 22.9 7.6 21.1 6 12.4 15.7 12 15.4z'
const CLOCK = 'M12 4a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zm0 1.9a6.6 6.6 0 1 1 0 13.2 6.6 6.6 0 0 1 0-13.2zm-.9 2.6v4.5l3.4 2.2 1-1.5-2.5-1.6V8.5z'

/** What a check mark says of a message of one's own: ✓ the server has it, ✓✓ the other one has read it. */
export const sentMark = (isRead: boolean): Mark => (isRead ? {icon: {path: TWO}, label: 'Read', isStrong: true} : {icon: {path: ONE}, label: 'Sent'})
const SENDING: Mark = {icon: {path: CLOCK}, label: 'Yours, being sent'}

/** What was said last in a room, with how far it got. */
export const lastWords = ({preview: text, previewRead, unsent}: RoomSummary): RoomWords => {
  if (unsent === 'waits') return {mark: SENDING, text}
  if (previewRead === null) return {text}
  // In the list, “Read” alone could mean that this person has read the chat.
  return {mark: {...sentMark(previewRead), label: previewRead ? 'Yours, read' : 'Yours, sent'}, text}
}
