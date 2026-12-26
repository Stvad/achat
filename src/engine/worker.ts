/// <reference lib="webworker" />
// Runs the Rust engine off the main thread. Knows nothing about chat: it passes calls in and
// results and events out, and keeps the engine's saved session in IndexedDB.
import init, {SableCore, setLogHandler, setPanicHandler} from './generated/sable_wasm.js'
import type {EngineReply, EngineRequest} from './messages'
import {attachSearchIndex} from './searchIndex'
import {replaceWorker} from './soleTab'
import {brakeSyncs} from './syncBrake'

const STORE_ID = 'achat'
const SESSION_DB = 'achat-session'

const send = (reply: EngineReply, transfer: Transferable[] = []) => self.postMessage(reply, {transfer})

self.fetch = brakeSyncs(self.fetch.bind(self), sync => send({sync}), roomsAnswered => send({roomsAnswered})) // the engine looks it up each time

/** The latest change to the saved session, so that shutting down can wait for it. */
let saving: Promise<unknown> = Promise.resolve()

const session = async <T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(SESSION_DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('session')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const transaction = db.transaction('session', mode, {durability: 'strict'})
      const request = act(transaction.objectStore('session'))
      // On the transaction, not the request: a saved session must really be on disk, because
      // refresh tokens work once and an unsaved one signs the device out.
      transaction.oncomplete = () => resolve(request.result ?? null)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

const engine = replaceWorker(() => self.close()).then(() => init()).then(() => {
  setPanicHandler((message: string) => send({crashed: message}))
  const core = new SableCore(
    STORE_ID,
    () => session('readonly', store => store.get('current')),
    // The engine reuses this memory, so copy it before anything asynchronous.
    (bytes: Uint8Array) => {
      const copy = Uint8Array.from(bytes)
      return saving = session('readwrite', store => store.put(copy, 'current'))
    },
    () => session('readwrite', store => store.delete('current')),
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
      await saving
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
