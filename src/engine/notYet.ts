import {urlOf} from './syncBrake'

const IS_FETCH = /\/_matrix\/(?:client\/v1\/media|media\/[^/]+)\/(?:download|thumbnail)\/([^/]+)\/([^/]+)/
/** What the engine's worker says then, in place of what the engine makes of it (`EngineError.code`). */
export const NOT_YET = 'not_yet_there'

/** From public/sw/deliveries.js. */
export type AskForFile = (send: typeof fetch, input: RequestInfo | URL, init?: RequestInit, isOwn?: () => Promise<boolean>) => Promise<Response>

/** Notices which files the server knows of and doesn't have yet, because their message went out first. The engine only calls that unavailable. */
export const watchNotYet = (send: typeof fetch, askForFile: AskForFile, isOwn: (server: string) => Promise<boolean>) => {
  const missing = new Set<string>()
  const watched: typeof fetch = async (input, init) => {
    const [, server, id] = IS_FETCH.exec(urlOf(input).pathname) ?? []
    if (!id) return send(input, init)
    const answer = await askForFile(send, input, init, () => isOwn(decodeURIComponent(server)).catch(() => false))
    const address = `mxc://${decodeURIComponent(server)}/${decodeURIComponent(id)}`
    const said = answer.ok ? null : await answer.clone().json().catch(() => null) as {errcode?: unknown} | null
    if (said?.errcode === 'M_NOT_YET_UPLOADED') missing.add(address)
    else missing.delete(address)
    return answer
  }
  return {
    fetch: watched,
    /** `source` is as the engine gives it: an address, or JSON with one. */
    isMissing: (source: string) => [...missing].some(address => source === address || source.includes(JSON.stringify(address))),
  }
}
