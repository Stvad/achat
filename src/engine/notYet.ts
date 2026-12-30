import {urlOf} from './syncBrake'

const IS_FETCH = /\/_matrix\/(?:client\/v1\/media|media\/[^/]+)\/(?:download|thumbnail)\/([^/]+)\/([^/]+)/
/** What the engine's worker says then, in place of what the engine makes of it (`EngineError.code`). */
export const NOT_YET = 'not_yet_there'

/** From public/sw/deliveries.js. */
export type AskForFile = (send: typeof fetch, input: RequestInfo | URL, init?: RequestInit, isOwn?: () => Promise<boolean>) => Promise<Response>

/** The engine asks there next if the usual way fails, and the server would wait just as long. */
const IS_OLD_WAY = /^\/_matrix\/media\//
/** A server waits 20 seconds for a file that isn't there yet before it says so. Whoever asks again within this knows that already, and lets it wait.
 *  Longer than `waitForFile` (src/chat/attachments.ts) pauses. */
const ASKED_JUST_NOW_MS = 2000
/** The device's storage now and then never answers. */
const KNOWN_WITHIN_MS = 1000
/** With 504, as the server says it, the engine asks twice more by itself, and the server waits each time. With 404 it doesn't. */
const notYet = (url: string) => Object.defineProperty(Response.json({errcode: 'M_NOT_YET_UPLOADED', error: 'It isn’t there yet'}, {status: 404}), 'url', {value: url}) // it crashes without an address
const atOnce = (request: Request) => {
  const url = new URL(request.url)
  url.searchParams.set('timeout_ms', '0')
  return new Request(url, request)
}

/** Notices which files the server knows of and doesn't have yet, because their message went out first. The engine only calls that unavailable. */
export const watchNotYet = (send: typeof fetch, askForFile: AskForFile, isOwn: (server: string) => Promise<boolean>) => {
  /** When the server said so last, and to which question. */
  const missing = new Map<string, {at: number; isOldWay: boolean}>()
  /** WebKit loses an abort once one of the `Request`s that this one was made from was collected as garbage (syncBrake.ts). */
  const held = new Set<readonly unknown[]>()
  const watched: typeof fetch = async (input, init) => {
    const [, server, id] = IS_FETCH.exec(urlOf(input).pathname) ?? []
    if (!id) return send(input, init)
    const address = `mxc://${decodeURIComponent(server)}/${decodeURIComponent(id)}`
    const own = Promise.race([isOwn(decodeURIComponent(server)).catch(() => false), new Promise<boolean>(resolve => { setTimeout(resolve, KNOWN_WITHIN_MS, false) })])
    const known = missing.get(address)
    const isKnown = !!known && Date.now() - known.at < ASKED_JUST_NOW_MS
    const isOldWay = IS_OLD_WAY.test(urlOf(input).pathname)
    if (isKnown && isOldWay && !known.isOldWay) return notYet(urlOf(input).href)
    const isQuick = !isKnown && await own // another server's files can take it longer to get
    const given = new Request(input, init)
    const asked = isQuick ? atOnce(given) : given
    const all = [input, given, asked]
    held.add(all)
    const answer = await askForFile(send, asked, undefined, () => own).finally(() => held.delete(all))
    const said = answer.ok ? null : await answer.clone().json().catch(() => null) as {errcode?: unknown} | null
    if (said?.errcode !== 'M_NOT_YET_UPLOADED') {
      missing.delete(address)
      return answer
    }
    missing.set(address, {at: Date.now(), isOldWay})
    return await own ? notYet(answer.url) : answer // it remembers which ones other servers don't have
  }
  return {
    fetch: watched,
    /** `source` is as the engine gives it: an address, or JSON with one. */
    isMissing: (source: string) => [...missing.keys()].some(address => source === address || source.includes(JSON.stringify(address))),
  }
}
