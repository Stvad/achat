import type {SearchCoverageState, SearchFilter} from '@/engine/generated/protocol'
import type {ChatApi, SearchReach} from './api'
import type {ChatCore} from './core'

const PAGE = 30
const REACH: Record<SearchCoverageState, SearchReach> = {complete: 'everything', indexing: 'still-reading', partial: 'some-unreadable', stopped: 'full'}

const EVERYWHERE: SearchFilter = {
  rooms: [], senders: [], mentions: [], has: [], not_rooms: [], not_senders: [], not_mentions: [], not_has: [], after_ts: null, before_ts: null,
  phrases: [], exclude: [], pinned: null, in_thread: null, file_types: [], not_file_types: [], pattern: null, state_events: null,
}

/** Chinese, Japanese and Thai are written without spaces, so the browser has to say where words end. */
export const wordsOf = (text: string): string[] =>
  [...new Intl.Segmenter(undefined, {granularity: 'word'}).segment(text)].flatMap(({segment, isWordLike}) => (isWordLike ? segment : []))

export const createSearch = ({engine, changed, onDispose, rooms}: ChatCore): ChatApi['search'] => {
  const {rpc} = engine
  let reach: SearchReach | null = null
  let asked = false
  const learn = (state: SearchCoverageState) => {
    if (reach === REACH[state]) return
    reach = REACH[state]
    changed()
  }
  onDispose(engine.onEvent(event => event.type === 'search_coverage' && learn(event.coverage.state)))
  const names = new Map<string, Promise<string>>()
  const nameOf = (roomId: string, personId: string) => {
    const key = `${roomId} ${personId}`
    const name = names.get(key) ?? rpc.members.member({room_id: roomId, user_id: personId}).then(member => member?.display_name || personId, () => personId)
    names.set(key, name)
    return name
  }
  return {
    messages: async (text, {roomId, skip = 0} = {}) => {
      const {hits} = await rpc.search.messages({
        query: text, words: wordsOf(text), filter: {...EVERYWHERE, rooms: roomId ? [roomId] : []}, order: 'recent', limit: PAGE, offset: skip,
      })
      const joined = new Map(rooms().map(room => [room.room_id, room.display_name]))
      return {
        found: await Promise.all(hits.map(async hit => ({
          id: hit.event_id, roomId: hit.room_id, roomName: joined.get(hit.room_id) ?? '', senderName: await nameOf(hit.room_id, hit.sender),
          body: hit.body, sentAt: hit.origin_server_ts, matched: hit.matched,
        }))),
        more: hits.length === PAGE,
      }
    },
    reach: () => {
      if (!asked) {
        asked = true
        void rpc.search.coverage().then(({state}) => learn(state), () => (asked = false))
      }
      return reach
    },
  }
}
