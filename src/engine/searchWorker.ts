/// <reference lib="webworker" />
// Holds the engine's search index: a SQLite file in the browser's private file storage. Only a
// worker of its own may keep such a file open, so the engine reaches it through a channel.
import init, {serve} from './generated/sable_search_worker.js'
import {replaceSearchWorker} from './soleTab'

self.onmessage = async ({data: port}: MessageEvent<MessagePort>) => {
  try {
    await replaceSearchWorker(() => self.close())
    await init()
    await serve(port)
  } catch (error) {
    // Outside this function, because `onerror` over there isn't told about a rejected promise.
    setTimeout(() => { throw error })
  }
}
