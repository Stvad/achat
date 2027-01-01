import type {RoomAttachmentContentView, SearchCoverageState, SearchCoverageView, SearchFilter, SearchHitView, SearchOrder} from '@/engine/generated/protocol'
import type {ChatApi, SearchPage, SearchReach} from './api'
import {namesIn, type ChatCore} from './core'
import {personIn} from './rooms'
import {possibleTime} from './time'
import {hiddenName} from './words'

const PAGE = 30
/** By then the index usually has what came in. In a busy chat, an open search looks again no more often than that. */
const INDEXED_MS = 3000
/** Reading a page of history, or what somebody does, can hold the index up for so long. */
const HELD_UP_MS = 30_000
const REACH: Record<SearchCoverageState, SearchReach> = {complete: 'everything', indexing: 'still-reading', partial: 'some-unreadable', stopped: 'full'}

const EVERYWHERE: SearchFilter = {
  rooms: [], senders: [], mentions: [], has: [], not_rooms: [], not_senders: [], not_mentions: [], not_has: [], after_ts: null, before_ts: null,
  phrases: [], exclude: [], pinned: null, in_thread: null, file_types: [], not_file_types: [], pattern: null, state_events: null,
}

/** Chinese, Japanese and Thai are written without spaces, so the browser has to say where words end. */
const wordsOf = (text: string): string[] =>
  [...new Intl.Segmenter(undefined, {granularity: 'word'}).segment(text)].flatMap(({segment, isWordLike}) => (isWordLike ? segment : []))

/** A sender chooses the names, so one can be part of another, or of the words. Rather too much is hidden then than too little. */
export const withoutHiddenNames = (body: string, contents: readonly RoomAttachmentContentView[]): string => {
  const instead = new Map(contents.flatMap(content => ('spoiler' in content && typeof content.spoiler === 'string'
    ? content.filename.split('\n').filter(line => line.trim()).map(line => [line, hiddenName(content.kind === 'video')] as const) : [])))
  return body.split('\n').map(line => instead.get(line) ?? line).join('\n')
}
/** The words of a result, without the name of a photo or video that its sender hid. The result doesn't tell, but the list of
 *  photos comes from the same index on this device. What a spoiler hides in a text isn't known here, so it shows,
 *  and so does the name of a photo that only the server found, in a room without encryption. */
const shownWords = async ({rpc}: ChatCore['engine'], {room_id, event_id, body, origin_server_ts}: SearchHitView): Promise<string> => {
  // That list goes back from a time and an id, without that one itself. Nothing comes between an id and the same with a space.
  const {items} = await rpc.rooms.attachments({room_id, kind: 'media', limit: 1, from: `${origin_server_ts}:${event_id} `})
  return withoutHiddenNames(body, items.flatMap(item => (item.event_id === event_id ? item.content : [])))
}

export const createSearch = ({engine, userId, changed, onDispose, rooms}: ChatCore): ChatApi['search'] => {
  const {rpc} = engine
  let index: ReturnType<ChatApi['search']['index']> = null
  let asked = false
  const learn = ({state, documents}: SearchCoverageView) => {
    index = {reach: REACH[state], messages: documents, changes: (index?.changes ?? 0) + 1}
    changed()
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Something came while it was waiting, and may not be in the index by the end of that. */
  let cameMore = false
  const lookAgain = () => {
    if (!index) return
    index = {...index, changes: index.changes + 1}
    changed()
  }
  const lookSoon = () => {
    if (timer !== undefined) return void (cameMore = true)
    timer = setTimeout(() => {
      timer = undefined
      if (cameMore) {
        cameMore = false
        lookSoon()
      }
      lookAgain()
    }, INDEXED_MS)
  }
  let heldUp: ReturnType<typeof setTimeout> | undefined
  /** The engine tells only of another number of messages, and seldom. One that was edited, or came for a deleted one, doesn't change it. */
  const hearOfNews = () => {
    if (!asked) return
    lookSoon()
    clearTimeout(heldUp)
    heldUp = setTimeout(lookAgain, HELD_UP_MS)
  }
  onDispose(engine.onEvent(event => {
    if (event.type === 'search_coverage') learn(event.coverage)
    else if (event.type === 'room_list_diff') hearOfNews()
  }))
  onDispose(() => {
    clearTimeout(timer)
    clearTimeout(heldUp)
  })
  return {
    messages: async (text, {roomId} = {}) => {
      const words = wordsOf(text)
      const last = words.at(-1) ?? text
      // Of the words in `query` the engine wants any, of `phrases` all. Only the last can be half typed.
      const earlier = words.slice(0, -1)
      const read = async (order: SearchOrder, offset: number): Promise<SearchPage> => {
        const find = async (also: Partial<SearchFilter>, from: number) => (await rpc.search.messages({
          query: last, words: [last], filter: {...EVERYWHERE, rooms: roomId ? [roomId] : [], phrases: earlier, ...also}, order, limit: PAGE, offset: from,
        })).hits
        const hits = await find({}, offset)
        const roomsById = new Map(rooms().map(room => [room.room_id, room]))
        const senders = new Map(await Promise.all([...new Set(hits.map(hit => hit.room_id))].map(async id => [id, await namesIn(engine, id)] as const)))
        // Looking all of them up would take longer than the search. When there may be more photos than this says, it's all of them.
        const times = hits.map(hit => hit.origin_server_ts)
        const media = hits.length ? await find({has: ['image', 'video'], after_ts: Math.min(...times), before_ts: Math.max(...times)}, 0) : []
        const areMedia = new Set(media.map(hit => hit.event_id))
        const bodies = await Promise.all(hits.map(hit => (media.length === PAGE || areMedia.has(hit.event_id) ? shownWords(engine, hit) : hit.body)))
        return {
          found: hits.map((hit, i) => {
            const room = roomsById.get(hit.room_id)
            const senderName = senders.get(hit.room_id)?.get(hit.sender) ?? hit.sender
            return {
              id: hit.event_id, roomId: hit.room_id, roomName: room?.display_name ?? '',
              from: hit.sender === userId ? 'You' : room && hit.sender === personIn(room) && senderName === room.display_name ? null : senderName,
              body: bodies[i], sentAt: possibleTime(hit.origin_server_ts), matched: [...earlier, ...hit.matched],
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
