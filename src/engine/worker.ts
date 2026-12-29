/// <reference lib="webworker" />
// Runs the Rust engine off the main thread. Knows nothing about chat: it passes calls in and
// results and events out.
import {addToDirectChats} from './directChats'
import {watchEdits} from './editWatch'
import init, {SableCore, setLogHandler, setPanicHandler} from './generated/sable_wasm.js'
import type {EngineReply, EngineRequest} from './messages'
import {createSavedSession} from './savedSession'
import {answerOnlineAsks} from './onlineAsks'
import {attachSearchIndex} from './searchIndex'
import {holdLogin, replaceWorker, shareLogin, untilLoginIsFree} from './soleTab'
import {rescueRenewals} from './renewals'
import {brakeSyncs} from './syncBrake'
import {watchDeletions} from './refusedDeletions'
import {rememberUploadLimit} from './uploadLimit'
import {followUploads} from './uploads'
import {keepVerificationOrder} from './verificationOrder'

const STORE_ID = 'achat'

const send = (reply: EngineReply, transfer: Transferable[] = []) => self.postMessage(reply, {transfer})

const renewals = rescueRenewals(followUploads(self.fetch.bind(self), upload => send({upload})), {before: async refresh => (await session).before(refresh), newer: async refresh => (await session).newer(refresh)}, holdLogin)
const watched = watchDeletions(watchEdits(rememberUploadLimit(keepVerificationOrder(addToDirectChats(renewals.fetch))), editNews => send({editNews})), deletionRefused => send({deletionRefused}))
self.fetch = answerOnlineAsks(brakeSyncs(watched, sync => send({sync}), roomsAnswered => send({roomsAnswered}))) // the engine looks it up each time

const engineFile = new URL('./generated/sable_wasm_bg.wasm', import.meta.url).href
const sayLoaded = async ({body}: Response) => {
  const reader = body!.getReader()
  for (let [arrived, said] = [0, 0];;) {
    const {done, value} = await reader.read()
    if (done) return
    arrived += value.length
    const percent = Math.min(100, Math.floor(arrived / __ENGINE_BYTES__ * 100))
    if (percent > said) send({loaded: said = percent})
  }
}
/** Counts only what comes over the network. What's kept is here at once, and the copy for counting costs memory. */
const loadEngine = async () => {
  if (await caches.match(engineFile).catch(() => null)) return init()
  const response = await fetch(engineFile)
  if (response.ok) sayLoaded(response.clone()).catch(() => {}) // `init` says why
  return init({module_or_path: response})
}

const place = replaceWorker(() => self.close())
const loading = place.then(loadEngine)
loading.catch(() => {}) // `engine` says so, once it needs it
const session = place.then(async isMine => {
  await shareLogin()
  await untilLoginIsFree()
  return createSavedSession(isMine, renewals)
})
const engine = session.then(async saved => {
  await loading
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
    case 'online': // Chromium says it only to the page
      self.dispatchEvent(new Event('online'))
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
