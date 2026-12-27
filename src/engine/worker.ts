/// <reference lib="webworker" />
// Runs the Rust engine off the main thread. Knows nothing about chat: it passes calls in and
// results and events out.
import {watchEdits} from './editWatch'
import init, {SableCore, setLogHandler, setPanicHandler} from './generated/sable_wasm.js'
import type {EngineReply, EngineRequest} from './messages'
import {createSavedSession} from './savedSession'
import {attachSearchIndex} from './searchIndex'
import {replaceWorker} from './soleTab'
import {brakeSyncs} from './syncBrake'
import {rememberUploadLimit} from './uploadLimit'

const STORE_ID = 'achat'

const send = (reply: EngineReply, transfer: Transferable[] = []) => self.postMessage(reply, {transfer})

self.fetch = brakeSyncs(watchEdits(rememberUploadLimit(self.fetch.bind(self)), editAnswered => send({editAnswered})), sync => send({sync}), roomsAnswered => send({roomsAnswered})) // the engine looks it up each time

const session = replaceWorker(() => self.close()).then(createSavedSession)
const engine = session.then(async saved => {
  await init()
  setPanicHandler((message: string) => send({crashed: message}))
  const core = new SableCore(
    STORE_ID,
    saved.load,
    saved.save,
    saved.clear,
    true,
  )
  setLogHandler((line: string) => /^\s*ERROR\s/.test(line) && send({log: line}))
  attachSearchIndex(core)
  core.subscribeEvents((json: string) => send({events: JSON.parse(json)}))
  return core
})
engine.catch(error => send({crashed: `The engine didn’t start: ${error}`}))

const run = async (request: EngineRequest): Promise<{value: unknown; transfer?: Transferable[]}> => {
  const core = await engine
  switch (request.kind) {
    case 'call':
      return {value: JSON.parse(await core.call(request.method, JSON.stringify(request.params ?? {})))}
    case 'media': {
      const bytes = await core.fetchMedia(request.source, request.within, request.within, false)
      return {value: bytes, transfer: [bytes.buffer]}
    }
    case 'upload':
      return {value: await core.uploadMedia(request.mime, request.bytes)}
    case 'attachment':
      await core.sendAttachment(JSON.stringify(request.details), request.bytes)
      return {value: null}
    case 'shutdown':
      await core.shutdown()
      await (await session).settled()
      return {value: null}
  }
}

self.onmessage = async ({data}: MessageEvent<{id: number; request: EngineRequest}>) => {
  try {
    const {value, transfer} = await run(data.request)
    send({id: data.id, value}, transfer)
  } catch (error) {
    send({id: data.id, error: error instanceof Error ? error.message : String(error)})
  }
}
