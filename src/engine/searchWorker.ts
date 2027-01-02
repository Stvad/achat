/// <reference lib="webworker" />
// Holds the engine's search index: a SQLite file in the browser's private file storage. Only a
// worker of its own may keep such a file open, so the engine reaches it through a channel.
import init, {serve} from './generated/sable_search_worker.js'
import {untilGone} from './lifeline'
import type {SearchRequest} from './searchIndex'

// Outside of a promise, because `onerror` in the page isn't told about a rejected one.
const fail = (error: unknown) => void setTimeout(() => { throw error })

self.onmessage = async ({data: {port, lifeline}}: MessageEvent<SearchRequest>) => {
  untilGone(lifeline).then(() => self.close(), fail)
  try {
    await init()
    await serve(port)
  } catch (error) {
    fail(error)
  }
}
