import {serve} from '../merge/serve'
import type {Answer} from './answer'
import {CHECK_UP, checkUp, extensionHandedIn, extensionPictureHandedIn, extensionWanted, isForClaude, lookSoon, openDoor, pictureWanted, pushed, roomPicture, roomRead, sessionCalled, webhook, workshopIs, type ClaudeEnv} from './claude/index'
import {lost, received, sendPings, subscribe, unsubscribe} from './deliveryTest'
import {notify} from './matrixPush'
import {isPacked, sendPacked} from './packed'
import {EVERY_MINUTE, forgetDevice, sendDueReminders, syncReminders} from './reminders'
import {vapidPublicKey} from './webpush'

interface Env extends ClaudeEnv {
  VAPID_PRIVATE_KEY?: string
}
/** Lets work go on after the answer, or after the caller hangs up. */
interface Context {
  waitUntil(work: Promise<unknown>): void
}

/** Below this is what the page for merging asks. The Worker at that page's address passes it on (merge/host.ts). */
const MERGE = '/merge/'
/** Code that runs in achat, such as an extension, can open any address of achat's and act in it. So none may ask for a
 *  passkey (docs/decisions/0015-merging-with-a-passkey.md), as in public/_headers for the files. */
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; sandbox",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), publickey-credentials-get=(), publickey-credentials-create=()',
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
}
/** Not kept, or a browser that asks for a file in the seconds of a deploy, when a server can still have the version
 *  before, would never ask again. By itself it would get the headers of files that never change (public/_headers). */
const missing = (words = 'There’s nothing here.') => new Response(words, {status: 404, headers: {'Content-Type': 'text/plain; charset=utf-8'}})
const lower = (headers: Record<string, string>) => Object.fromEntries(new Headers(headers))
/** Every answer goes through here. What has rules of its own keeps them: files (public/_headers), and the page for merging. */
const withHeaders = (response: Response): Response => response.headers.has('Permissions-Policy') ? response
  : new Response(response.body, {status: response.status, statusText: response.statusText, headers: {...lower(HEADERS), ...Object.fromEntries(response.headers)}})
const MAX_BODY = 4096
/** An event has up to 64 KiB, and six times that where JSON escapes it all. A homeserver whose call is
 *  refused repeats it for a day, and holds back everything that came after it. */
const MAX_NOTIFICATION = 512 * 1024
const REMINDERS = '/push/reminders/sync'
/** Room for a hundred of them. */
const MAX_REMINDERS = 16_384

const vapidKey = (env: Env): JsonWebKey => {
  if (!env.VAPID_PRIVATE_KEY) throw new Error('The secret VAPID_PRIVATE_KEY is not set')
  return JSON.parse(env.VAPID_PRIVATE_KEY)
}

const readBody = async (request: Request, most = MAX_BODY): Promise<Record<string, unknown> | null> => {
  const text = await request.text()
  if (text.length > most) return null
  try {
    const body: unknown = JSON.parse(text)
    return typeof body === 'object' && body !== null ? body as Record<string, unknown> : null
  } catch {
    return null
  }
}

const answer = async (request: Request, env: Env, context: Context, {origin, pathname, searchParams}: URL): Promise<Answer> => {
  if (request.method === 'GET' && pathname === '/push/key') return {status: 200, body: {publicKey: vapidPublicKey(vapidKey(env))}}
  if (request.method === 'GET' && pathname === '/claude/workshop') return workshopIs(env)
  if (request.method === 'GET' && pathname === '/claude/room') return roomRead(env, request, searchParams.get('from'))
  if (request.method === 'GET' && pathname === '/claude/room/picture') return roomPicture(env, request, searchParams.get('message') ?? '')
  if (request.method !== 'POST') return {status: 404}
  if (pathname === '/_matrix/push/v1/notify') {
    const body = await readBody(request, MAX_NOTIFICATION)
    if (!body) return {status: 400}
    if (!isForClaude(body)) return notify(body, vapidKey(env), origin)
    const work = pushed(env, body)
    context.waitUntil(work)
    // Never rejects the device: the homeserver would forget it, and Claude would hear nothing more.
    return {status: await work, body: {rejected: []}}
  }
  if (pathname === '/claude/github') return {status: await webhook(env, request, work => context.waitUntil(work))}
  if (pathname === '/claude/session') return sessionCalled(env, request)
  if (pathname === '/claude/picture') return pictureWanted(env, request)
  if (pathname === '/claude/extension') return extensionWanted(env, request)
  if (pathname === '/claude/extension/new') return extensionHandedIn(env, request)
  if (pathname === '/claude/extension/picture/new') return extensionPictureHandedIn(env, request)
  // Browsers always send Origin with a POST, so another site can't act through someone's browser.
  if (request.headers.get('origin') !== origin) return {status: 403}
  const body = await readBody(request, pathname === REMINDERS ? MAX_REMINDERS : MAX_BODY)
  if (!body) return {status: 400}
  switch (pathname) {
    case '/push/test/subscribe': return subscribe(env.DB, body, origin, Date.now())
    case '/push/test/lost': return lost(env.DB, body, Date.now())
    case '/push/test/received': return received(env.DB, body, Date.now())
    case '/push/test/unsubscribe': return unsubscribe(env.DB, body, Date.now())
    case REMINDERS: return syncReminders(env.DB, body, origin, Date.now())
    case '/push/reminders/forget': return forgetDevice(env.DB, body)
    default: return {status: 404}
  }
}

const respond = async (request: Request, env: Env, context: Context): Promise<Response> => {
  const url = new URL(request.url)
  if (url.pathname.startsWith(MERGE)) {
    const door = openDoor(env, work => context.waitUntil(work))
    return door && url.host === new URL(door.page).host ? serve(door, url.pathname.slice(MERGE.length), request, env.ASSETS) : missing()
  }
  if (!/^\/(push|_matrix\/push|claude)\//.test(url.pathname)) {
    const file = await (isPacked(url.pathname) ? sendPacked(request, env.ASSETS) : env.ASSETS.fetch(request))
    if (file.status !== 404) return file
    // The service worker takes what another app shares (public/sw.js). It's gone if somebody has deleted the site's data.
    return url.pathname === '/share' ? missing('Open achat once, and share it again.') : missing()
  }
  const {status, body, hash} = await answer(request, env, context, url)
  const isFile = body instanceof ReadableStream
  return new Response(isFile ? body : body ? JSON.stringify(body) : null, {
    status,
    // Never a file's own type: a page from this address could read the app's keys.
    headers: {'Content-Type': isFile ? 'application/octet-stream' : 'application/json', ...(hash && {'Achat-Hash': hash})},
  })
}

export default {
  async fetch(request: Request, env: Env, context: Context = {waitUntil: () => {}}): Promise<Response> {
    try {
      return withHeaders(await respond(request, env, context))
    } catch (error) {
      // Cloudflare would answer with a page of its own. Whoever sent it still hears that it can be tried again.
      console.error('No answer', error)
      return withHeaders(new Response(null, {status: 500}))
    }
  },

  scheduled: async ({cron}: {cron: string}, env: Env): Promise<void> => {
    switch (cron) {
      case CHECK_UP: return checkUp(env)
      case EVERY_MINUTE:
        try {
          return void await sendDueReminders(env.DB, vapidKey(env))
        } finally {
          await lookSoon(env) // whatever becomes of the reminders
        }
      default: return sendPings(env.DB, vapidKey(env))
    }
  },
}
