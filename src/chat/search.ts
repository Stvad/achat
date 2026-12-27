import type {SearchCoverageState, SearchCoverageView, SearchFilter, SearchOrder} from '@/engine/generated/protocol'
import type {ChatApi, SearchPage, SearchReach} from './api'
import type {ChatCore} from './core'
import {tellApart} from './lookalike'
import {personIn} from './rooms'
import {possibleTime} from './time'

const PAGE = 30
const REACH: Record<SearchCoverageState, SearchReach> = {complete: 'everything', indexing: 'still-reading', partial: 'some-unreadable', stopped: 'full'}

const EVERYWHERE: SearchFilter = {
  rooms: [], senders: [], mentions: [], has: [], not_rooms: [], not_senders: [], not_mentions: [], not_has: [], after_ts: null, before_ts: null,
  phrases: [], exclude: [], pinned: null, in_thread: null, file_types: [], not_file_types: [], pattern: null, state_events: null,
}

/** Chinese, Japanese and Thai are written without spaces, so the browser has to say where words end. */
const wordsOf = (text: string): string[] =>
  [...new Intl.Segmenter(undefined, {granularity: 'word'}).segment(text)].flatMap(({segment, isWordLike}) => (isWordLike ? segment : []))

export const createSearch = ({engine, userId, changed, onDispose, rooms}: ChatCore): ChatApi['search'] => {
  const {rpc} = engine
  let index: ReturnType<ChatApi['search']['index']> = null
  let asked = false
  const learn = ({state, documents}: SearchCoverageView) => {
    index = {reach: REACH[state], messages: documents}
    changed()
  }
  onDispose(engine.onEvent(event => event.type === 'search_coverage' && learn(event.coverage)))
  /** What to call each sender. Those who left are missing, and go by their ids. */
  const namesIn = async (roomId: string) => {
    const members = await rpc.members.list({room_id: roomId}).catch(() => [])
    return tellApart(members.map(({user_id: id, display_name: name}) => ({id, name})))
  }
  return {
    messages: async (text, {roomId} = {}) => {
      const words = wordsOf(text)
      const last = words.at(-1) ?? text
      // Of the words in `query` the engine wants any, of `phrases` all. Only the last can be half typed.
      const earlier = words.slice(0, -1)
      const read = async (order: SearchOrder, offset: number): Promise<SearchPage> => {
        const {hits} = await rpc.search.messages({
          query: last, words: [last], filter: {...EVERYWHERE, rooms: roomId ? [roomId] : [], phrases: earlier}, order, limit: PAGE, offset,
        })
        const roomsById = new Map(rooms().map(room => [room.room_id, room]))
        const senders = new Map(await Promise.all([...new Set(hits.map(hit => hit.room_id))].map(async id => [id, await namesIn(id)] as const)))
        return {
          found: hits.map(hit => {
            const room = roomsById.get(hit.room_id)
            const senderName = senders.get(hit.room_id)?.get(hit.sender) ?? hit.sender
            return {
              id: hit.event_id, roomId: hit.room_id, roomName: room?.display_name ?? '',
              from: hit.sender === userId ? 'You' : room && hit.sender === personIn(room) && senderName === room.display_name ? null : senderName,
              body: hit.body, sentAt: possibleTime(hit.origin_server_ts), matched: [...earlier, ...hit.matched],
            }
          }),
          more: hits.length === PAGE ? () => read(order, offset + PAGE) : null,
        }
      }
      const newest = await read('recent', 0)
      // By relevance the engine also takes the start of a word, and words that are spelled almost like it.
      return newest.found.length ? newest : read('rank', 0)
    },
    index: () => {
      if (!asked) {
        asked = true
        // An event that arrives first is newer than this answer.
        void rpc.search.coverage().then(coverage => index ?? learn(coverage), () => (asked = false))
      }
      return index
    },
  }
}
