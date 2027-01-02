/// <reference lib="webworker" />
// Runs the Rust engine off the main thread. Knows nothing about chat: it passes calls in and
// results and events out.
import {addToDirectChats} from './directChats'
import {createDeliveries, type Deliveries, type Borrow, type DeliveryEnded, type IsDelivered} from './deliveries'
import {watchEdits} from './editWatch'
import init, {SableCore, setLogHandler, setPanicHandler} from './generated/sable_wasm.js'
import {sayWhoMayHaveChanged} from './firstNews'
import {askForNewestMembers} from './memberList'
import type {EngineReply, EngineRequest} from './messages'
import {askAgainAfterNewIdentity} from './newIdentity'
import {holdNewsWhileAsking} from './newsAfterAsking'
import {createSavedSession} from './savedSession'
import {answerForLinkPictures, previewFor} from './linkPictures'
import {answerOnlineAsks} from './onlineAsks'
import {watchOpenings} from './openings'
import {askAgainIfOvertaken} from './overtaken'
import {answerFromNewest} from './recoveryKeyAsks'
import {attachSearchIndex} from './searchIndex'
import {NOT_YET, watchNotYet, type AskForFile} from './notYet'
import {replaceWorker, sayThatItKeeps} from './soleTab'
import {watchReceipts} from './receiptWatch'
import {renewFromDevice, type KeepLogin} from './renewals'
import {brakeSyncs} from './syncBrake'
import {watchDeletions} from './refusedDeletions'
import {rememberUploadLimit} from './uploadLimit'
import {keepListCopies} from './listCopies'
import {followUploads} from './uploads'
import {createLargeFiles} from './largeFiles'
import {keepVerificationOrder} from './verificationOrder'
import '../../public/sw/deliveries.js'
import '../../public/sw/login.js'

const STORE_ID = 'achat'

const openings = watchOpenings(indexedDB) // before anything is opened

const send = (reply: EngineReply, transfer: Transferable[] = []) => self.postMessage(reply, {transfer})

const place = sayThatItKeeps().then(() => replaceWorker(() => self.close()))
const session = place.then(isMine => createSavedSession(isMine))
const {keepLogin, deliveries: store, deliveryEnded: ended, isDelivered, askForFile, borrowLogin} = self as unknown as
  {keepLogin: KeepLogin; deliveries: Deliveries; deliveryEnded: DeliveryEnded; isDelivered: IsDelivered; askForFile: AskForFile; borrowLogin: (about: {besideEngine: true}) => ReturnType<Borrow>}
const usual = self.fetch.bind(self)
const asking = new Map<string, (is: boolean) => void>()
const deliveries = createDeliveries({
  isInBackground: (address, isTooLong) => new Promise(resolve => {
    asking.set(address, resolve)
    send({askBackground: address, isTooLong})
  }),
  send: usual, upload: tell => followUploads(usual, tell), store, ended, isDelivered, borrow: () => borrowLogin({besideEngine: true}), tell: upload => send({upload}),
  // The service worker waits for this to end, also with the page (public/sw/deliveries.js).
  busy: until => new Promise(begin => {
    navigator.locks.request('achat-delivering', {mode: 'shared'}, () => {
      begin()
      return until
    }).catch(() => begin())
  }),
})
new BroadcastChannel('achat-delivering').onmessage = ({data}: MessageEvent<string>) => deliveries.changedHands(data) // from the page and the service worker
let ownServer = ''
const notYet = watchNotYet(deliveries.fetch, askForFile, async server => {
  const login = ownServer ? null : await borrowLogin({besideEngine: true})
  if (login?.why === undefined && login) ownServer = login.userId.slice(login.userId.indexOf(':') + 1)
  return ownServer === server
})
const renewing = renewFromDevice(notYet.fetch, keepLogin, session)
const watched = watchDeletions(watchEdits(rememberUploadLimit(keepVerificationOrder(addToDirectChats(askForNewestMembers(askAgainIfOvertaken(askAgainAfterNewIdentity(answerFromNewest(renewing))))))), editNews => send({editNews})), deletionRefused => send({deletionRefused}))
const heard = keepListCopies(watchReceipts(watched, receipts => send({receipts})), copyOf => send({copyOf}))
const braked = brakeSyncs(heard, sync => send({sync}), roomsAnswered => send({roomsAnswered}))
// `sayWhoMayHaveChanged` reads an answer to its end, so it's around the brake, which goes by what still comes in. What waits for a question has been through it.
const news = holdNewsWhileAsking(sayWhoMayHaveChanged(braked))
const linkPictures = answerForLinkPictures(answerOnlineAsks(news.fetch))
self.fetch = linkPictures.fetch // the engine looks it up each time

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

let replaceSearchIndex = () => {}

const loading = place.then(loadEngine)
loading.catch(() => {}) // `engine` says so, once it needs it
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
  replaceSearchIndex = attachSearchIndex(core, searchIndex => send({searchIndex}, [searchIndex.port]))
  void deliveries.resume().catch(error => console.warn('What wasn’t delivered yet can’t be read', error))
  core.subscribeEvents((json: string) => send({events: JSON.parse(json)}))
  return core
})
engine.catch(error => send({crashed: `The engine didn’t start: ${error}`}))

const largeFiles = createLargeFiles({send: usual, upload: tell => followUploads(usual, tell), askForFile, isDelivered, borrow: () => borrowLogin({besideEngine: true})})
/** Files on their way, by the call that asked for them. */
const underWay = new Map<number, AbortController>()
const transfer = async <T>(call: number, act: (tell: (bytes: number) => void, over: AbortController) => Promise<T>): Promise<T> => {
  const over = new AbortController()
  underWay.set(call, over)
  try {
    return await act(bytes => send({call, bytes}), over)
  } finally {
    underWay.delete(call)
  }
}

const run = async (request: EngineRequest, id: number): Promise<{value: unknown; transfer?: Transferable[]}> => {
  const core = await engine
  switch (request.kind) {
    case 'call':
      try {
        const answer = core.call(request.method, JSON.stringify(request.params ?? {}))
        return {value: JSON.parse(await (request.method === 'encryption.request_verification' ? news.ask(answer) : answer))}
      } finally {
        if (request.method.startsWith('auth.')) ownServer = '' // it can be another one now
      }
    case 'media': {
      const bytes = await core.fetchMedia(request.source, request.within, request.within, false).catch((error: unknown) => {
        throw notYet.isMissing(request.source) ? new Error(JSON.stringify({code: NOT_YET})) : error
      })
      return {value: bytes, transfer: [bytes.buffer]}
    }
    case 'upload':
      return {value: await core.uploadMedia(request.mime, request.bytes)}
    case 'linkPicture':
      return {value: await linkPictures.lend(request.bytes, image => core.call('messages.prepare_preview_images', JSON.stringify({room_id: request.roomId, previews: [previewFor({url: '', title: null, description: null, image})]})))}
    case 'hasMedia':
      return {value: await largeFiles.has(request.address)}
    case 'getFile': {
      const bytes = await transfer(id, (tell, over) => largeFiles.get(request.address, request.most, tell, over))
      return {value: bytes, transfer: [bytes.buffer]}
    }
    case 'putFile':
      return {value: await transfer(id, (tell, over) => largeFiles.put(request.bytes, tell, over))}
    case 'callOff':
      underWay.get(request.call)?.abort()
      return {value: null}
    case 'attachment':
      deliveries.announce(request.size, request.mayFollow)
      await core.sendAttachment(JSON.stringify(request.details), request.bytes)
      return {value: null}
    case 'dropDelivery':
      await deliveries.drop(request.address)
      return {value: null}
    case 'placeDelivery':
      await deliveries.place(request.address, request.place)
      return {value: null}
    case 'sendAgain':
      return {value: await deliveries.sendAgain(request.address)}
    case 'inBackground':
      return {value: null}
    case 'online': // Chromium says it only to the page
      self.dispatchEvent(new Event('online'))
      return {value: null}
    case 'searchFailed':
      replaceSearchIndex()
      return {value: null}
    case 'shutdown':
      await core.shutdown()
      await (await session).settled()
      await openings.end() // last, because the page ends this worker once it has the answer
      return {value: null}
  }
}

self.onmessage = async ({data}: MessageEvent<{id: number; request: EngineRequest}>) => {
  if (data.request.kind === 'inBackground') asking.get(data.request.address)?.(data.request.is) // also while the engine is still being loaded
  try {
    const {value, transfer} = await run(data.request, data.id)
    send({id: data.id, value}, transfer)
  } catch (error) {
    send({id: data.id, error: error instanceof Error ? error.message : String(error)})
  }
}
