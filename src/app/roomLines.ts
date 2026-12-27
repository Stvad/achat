import type {RoomSummary} from '@/chat/api'

/** What a row in the list of chats knows. */
export interface RowAt {
  room: RoomSummary
  /** What's half written there. */
  draft: string
  /** So do files, picked and not sent. */
  filesWait: boolean
  /** The same in one of its threads. It can have no words. */
  draftInThread: string | undefined
  /** The words of what didn't send. */
  failed: string | undefined
  /** The newest message is yours, and is taking a while. */
  waits: boolean
  /** It's the conversation on the screen. */
  selected: boolean
}
interface Line {
  /** Stands out, before the text. */
  mark?: string
  text: string
}

/** What a row can say under the name. The first that has something to say does. */
const LINES: readonly {id: string; line: (at: RowAt) => Line | null}[] = [
  {id: 'invited', line: ({room}) => (room.invited ? {text: 'You’re invited'} : null)},
  {id: 'not-sent', line: ({failed}) => (failed !== undefined ? {mark: 'Not sent', text: failed} : null)},
  {id: 'draft', line: ({draft, filesWait, selected}) => ((draft || filesWait) && !selected ? {mark: 'Draft', text: draft} : null)},
  {id: 'draft-in-thread', line: ({draftInThread, selected}) => (draftInThread !== undefined && !selected ? {mark: 'Draft in a thread', text: draftInThread} : null)},
  {id: 'not-sent-yet', line: ({room, waits}) => (waits ? {mark: 'Not sent yet', text: room.preview} : null)},
  {id: 'new-in-threads', line: ({room}) => (room.newInThreads > 0 && !room.previewIsNew ? {text: `${room.newInThreads} new in threads`} : null)},
]

export const lineOf = (at: RowAt): Line => {
  for (const {line} of LINES) {
    const found = line(at)
    if (found) return found
  }
  return {text: at.room.preview}
}
