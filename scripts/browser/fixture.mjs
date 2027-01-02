// What the browser scenarios share: servers, a Matrix client for the far end, and a signed-in page.
import assert from 'node:assert/strict'
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs'
import {createServer, request as forward} from 'node:http'
import {extname, join} from 'node:path'
import {buffer, text} from 'node:stream/consumers'
import * as sdk from 'matrix-js-sdk'
import {RustBackupManager} from 'matrix-js-sdk/lib/rust-crypto/backup.js'
import {headersFor} from '../headers.mjs'
import {freePort} from '../homeserver.mjs'
import {packedName} from '../packed.mjs'
import {lateHere, lateRequests} from './lateness.mjs'
import {notePageErrors} from './problems.mjs'
import {noteHere, noteRequest, notingRequests, unnoted, watchContext} from './timeline.mjs'
import * as texts from '../../src/features/extensions/texts.ts'

// Otherwise it waits up to ten seconds, by chance, before it puts a key in the backup.
RustBackupManager.maxBackupLoopStartDelayMillis = 0

const silent = {trace() {}, debug() {}, info() {}, warn() {}, error() {}, getChild: () => silent}
/** CI machines are slow, and every scenario loads the whole engine. With `LATE`, answers are held back as well. */
export const PATIENCE = process.env.CI || process.env.LATE ? 4 : 1
export const PASSWORD = 'test-password'

/** What can't get better by waiting: a check that asserts something, two of what there should be one of, and a page that's gone. */
const isForGood = error => error.code === 'ERR_ASSERTION' || /strict mode violation|has been closed/.test(error.message)
/** A check that fails says "not yet", as when a client hasn't heard of the room that it's asked about. If it stays so, that's in the error. */
export const until = async (what, check, ms = 10_000) => {
  const deadline = Date.now() + ms * PATIENCE
  const note = noteHere()
  note('test', `waits for ${what}`)
  let last
  const look = async () => {
    try {
      const value = await check()
      last = undefined
      return value
    } catch (error) {
      if (isForGood(error)) throw error
      last = error
    }
  }
  for (let looks = 0; ; looks++) {
    const value = await (looks ? unnoted(look) : look())
    if (value) {
      note('test', `has seen ${what}`)
      return value
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}${last ? `: ${last.message}` : ''}`, {cause: last})
    await new Promise(resolve => setTimeout(resolve, Math.min(100, 10 * 2 ** looks))) // most of it is there in a moment
  }
}

/** What public/sw/kept.js keeps for notifications, by path. Nothing after signing out. `target` is a page or a service worker. */
export const keptPaths = target => target.evaluate(async () => {
  if (!(await indexedDB.databases()).some(({name}) => name === 'kept-for-notifications')) return []
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const database = await answer(indexedDB.open('kept-for-notifications'))
  const paths = await answer(database.transaction('kept').objectStore('kept').getAllKeys())
  database.close()
  return paths
})

/** Waits until the engine has stored the key of this message, and is sure whose it is, unless it `mayBeUnsure`: one that came from the backup
 *  isn't surely its sender's. `beside` has public/sw/decrypt.js, which reads it. */
export const untilKey = (beside, what, message, {mayBeUnsure = false} = {}) => {
  let last
  return until(what, async () => {
    last = await beside.evaluate(async given => {
      const why = []
      const read = await self.decryptMessage({...given, onlyCertain: true}, (...said) => why.push(...said)).catch(error => { why.push(String(error)) })
      return {isThere: !!read, why}
    }, message)
    return last.isThere || (mayBeUnsure && last.why.includes('not sure'))
  }).catch(error => { throw new Error(`${error.message}: ${last ? last.why.join(', ') : 'the page didn’t answer'}`) })
}

/** What a client knows of someone's devices. */
export const devicesKnownTo = async (client, id) => [...(await client.getCrypto().getUserDeviceInfo([id])).get(id)?.keys() ?? []]
/** Waits until `client` has heard of someone's new device, keys or signature, or of a message from device to device.
 *  Synapse can forget to tell it, when somebody else's were being written meanwhile, until anything else happens to it (#201). */
export const untilHeard = (client, what, check, ms) => {
  let wakeAt = Date.now() + 2000
  return until(what, async () => {
    const looked = await Promise.try(check).then(value => ({value}), error => ({error}))
    const answer = () => {
      if (looked.error) throw looked.error
      return looked.value
    }
    if (looked.value || Date.now() < wakeAt) return answer()
    wakeAt = Date.now() + 2000
    await fetch(`${client.baseUrl}/_matrix/client/v3/user/${encodeURIComponent(client.getUserId())}/account_data/test.wake`, {
      method: 'PUT', headers: {Authorization: `Bearer ${client.getAccessToken()}`}, body: JSON.stringify({at: wakeAt}), signal: AbortSignal.timeout(2000),
    }).catch(() => {}) // the wait goes on, and says what it waited for
    return answer()
  }, ms)
}

/** Waits until `client` knows somebody's device. What it sends before that isn't encrypted for the device, so it could never be read there. */
export const untilKnowsDevice = async (client, id, deviceId, ms) => {
  const known = () => devicesKnownTo(client, id)
  await untilHeard(client, `the app of ${client.getUserId()} to hear of this device`, async () => (await known()).includes(deviceId), ms).catch(async error => {
    const keys = await client.downloadKeysForUsers([id]).then(({device_keys: of}) => Object.keys(of?.[id] ?? {}), ({message}) => message)
    throw new Error(`${error.message}: ${deviceId}. It has ${await known()} and is ${client.getSyncState()}. The server has keys of ${keys}.`)
  })
}

// Serves dist/ with the production headers, so a CSP that breaks the app fails here. The only
// change is letting the page reach the test homeserver.
// `refuseOnce` takes part of a file's name, and fails the next request for it.
// `answers` has what to send for an address, or for a file of which it has part of the name: text, or a
// function that gets the response to write to. Null is what a deploy leaves of a file: nothing. Our Worker isn't here:
// `answerPush` stands in for it, and gets each path below /push/ with its body. `serveFrom` takes another folder than dist/.
export const serveApp = async homeserver => {
  const note = noteHere()
  let [refused, answerPush, folder] = [null, null, 'dist']
  const answers = new Map()
  const headersOf = pathname => {
    const {'content-security-policy': policy, 'permissions-policy': permissions} = headersFor(pathname)
    return {'content-security-policy': policy.replace("connect-src 'self' https://matrix.org", `$& ${homeserver}`), 'permissions-policy': permissions}
  }
  const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json'}
  const port = await freePort()
  const server = createServer(async (request, response) => {
    const {pathname} = new URL(request.url, 'http://x')
    if (/^\/(push\/|claude\/|$)/.test(pathname)) noteRequest(note, 'our Worker', request, response)
    else response.once('close', () => { if (response.statusCode >= 400) note('our Worker', `${response.statusCode} for ${pathname}`) })
    if (pathname === '/push/key') return response.writeHead(200).end(JSON.stringify({publicKey: 'test'}))
    if (pathname === '/claude/workshop') return response.writeHead(200).end(answers.get(pathname) ?? '{"room":null}')
    if (pathname.startsWith('/push/')) {
      const answer = await answerPush?.(pathname.slice('/push/'.length), JSON.parse(await text(request) || '{}'))
      return response.writeHead(answer ? 200 : 404, {'content-type': 'application/json'}).end(JSON.stringify(answer ?? {}))
    }
    if (refused && pathname.includes(refused)) {
      refused = null
      return response.writeHead(503).end()
    }
    const [, answer] = [...answers].find(([name]) => pathname === name || (name !== '/' && pathname.includes(name))) ?? []
    if (typeof answer === 'function') return answer(response)
    const file = join(folder, pathname === '/' ? 'index.html' : pathname)
    const isThere = existsSync(file) && statSync(file).isFile()
    const isPacked = !isThere && existsSync(packedName(file)) // worker/packed.ts
    if (answer === null || (!isThere && !isPacked && typeof answer !== 'string')) return response.writeHead(404, {'cache-control': 'no-store'}).end()
    response.writeHead(200, {'content-type': types[isThere || isPacked ? extname(file) : '.html'] ?? 'application/octet-stream', ...(isPacked && typeof answer !== 'string' && {'content-encoding': 'br', 'content-length': statSync(packedName(file)).size}), ...headersOf(pathname)})
    if (typeof answer === 'string') return response.end(answer)
    createReadStream(isPacked ? packedName(file) : file).pipe(response)
  }).listen(port, '127.0.0.1')
  return {url: `http://localhost:${port}`,
    /** Where achat behaves as on its own address: only on `localhost` can the name of a server be typed (src/engine/servers.ts). */
    asLive: `http://127.0.0.1:${port}`,
    stop: () => server.close(), refuseOnce: name => { refused = name }, answerPush: answer => { answerPush = answer }, refusing: () => refused !== null, answers, serveFrom: path => { folder = path }}
}

/** Cloudflare stands before matrix.org, and puts this in place of the server's own 502 and 504. Browsers don't show it to achat, because it doesn't say that they may.
 *  Here only for files. */
const asCloudflare = (response, status) => response.writeHead(status, {'content-type': 'text/plain; charset=UTF-8', server: 'cloudflare'}).end(`error code: ${status}`)

/** What a sync says of a room in events of that type, wherever it has them. */
const contentsIn = (value, roomId, type, isInRoom = false) => {
  if (typeof value !== 'object' || value === null) return []
  if (isInRoom && value.type === type) return [value.content]
  return Object.entries(value).flatMap(([key, inside]) => contentsIn(inside, roomId, type, isInRoom || key === roomId))
}

// Stands between the page and the homeserver, because the page's requests come from a worker,
// where the test can't reach them.
export const startGate = async homeserver => {
  const [note, lateEach] = [noteHere(), lateHere()]
  const late = (who, when, method, path) => (gate.isInTime?.(path) ? undefined : lateEach(who, when, method, path))
  const port = await freePort()
  const keysTold = new Map()
  /** By login and position: what a sync brought, until achat asks for what comes after it. */
  const brought = new Map()
  /** By login: all that came after. */
  const heard = new Map()
  const gate = {url: `http://localhost:${port}`, token: '', pagesAsked: 0, pushersSet: 0, keyUploads: 0, sendsToForbid: 0, held: null, sendsHeld: null, uploadsHeld: null, downloadsHeld: null,
    /** Syncs end after a second, so that a connection comes free (see `holdSecondPage`). */
    hasShortSyncs: false,
    /** Answers already on their way wait too, so the page hears nothing at all. */
    syncsHeld: null, stop: () => server.close(),
    /** How many have begun to wait for that, on their way to the server or back. */
    syncsStopped: 0,
    /** The engine looks at what's around each new message, one after the other, before it says that it's new. */
    lookupsHeld: null,
    /** The requests that have no answer yet. */
    unanswered: new Set(),
    /** Gets what a sync brings, to change in place before the page hears of it. */
    changeSync: null,
    /** Pairs of ids: what somebody is called on the server, and to the page, which then takes them for somebody on another server. */
    renamed: [],
    /** See `goOffline`. */
    isOffline: false,
    /** Gets a path, and says whether `LATE` leaves it alone: for what achat waits for only so long. */
    isInTime: null,
    /** Of each login that came by here, the first one first. */
    tokens: [],
    /** The ids of all devices that the server has told a login the keys of. */
    toldOf: token => keysTold.get(token) ?? new Set(),
    /** What achat has taken in of a room from its syncs, by the type of event. It asks for what comes after a sync only once it has that one.
     *  Nothing with `changeSync` or `renamed`. */
    heardOf: (roomId, type, token = gate.tokens[0]) => (heard.get(token) ?? []).flatMap(sync => contentsIn(sync, roomId, type)),
    /** Sees each request with its body first. It may answer with `{status, json}` itself, or say 'lose':
     *  then the server does what was asked, and its answer never arrives. With 'cut' the server never hears of it. With `{before}` the answer waits for that, and with `{token}`
     *  the server gets that one instead of the page's. */
    meddle: null,
    /** Only those of these rooms, if there are any here. */
    heldRooms: [],
    /** Lets one page of history through, then keeps the next ones until the returned function is called. A browser has only six connections
     *  to a server without HTTP/2, as here, and two of them wait for news, unless `hasShortSyncs`. The engine asks for the history of all rooms, some twice, so
     *  where there's more than one room, name those that matter. Otherwise nothing else gets through until there's news. */
    holdSecondPage: (...rooms) => {
      gate.pagesAsked = 0
      gate.heldRooms = rooms
      return hold(gate, 'held')
    }}
  const server = createServer(async (incoming, response) => {
    if (gate.isOffline) return incoming.socket.destroy()
    const own = /^Bearer (.+)/.exec(incoming.headers.authorization ?? '')?.[1]
    const token = own ?? gate.token
    gate.token = token
    if (own && !gate.tokens.includes(own)) gate.tokens.push(own)
    const who = own ? `device ${gate.tokens.indexOf(own) + 1}` : 'nobody'
    const say = noteRequest(note, who, incoming, response)
    const holdSync = async () => {
      if (!gate.syncsHeld || !/\/sync\?/.test(incoming.url)) return
      gate.syncsStopped++
      await gate.syncsHeld
    }
    if (incoming.method !== 'OPTIONS') {
      gate.unanswered.add(incoming)
      response.once('close', () => gate.unanswered.delete(incoming))
    }
    await late(who, 'request', incoming.method, incoming.url)
    if (response.destroyed) return // the page gave up meanwhile
    if (/\/pushers\/set/.test(incoming.url)) gate.pushersSet++
    if (incoming.method === 'PUT' && /\/room_keys\/keys/.test(incoming.url)) gate.keyUploads++
    if (gate.sendsToForbid > 0 && incoming.method === 'PUT' && /\/send\//.test(incoming.url)) {
      gate.sendsToForbid--
      incoming.resume()
      return response.writeHead(403, {'content-type': 'application/json', 'access-control-allow-origin': '*'})
        .end(JSON.stringify({errcode: 'M_FORBIDDEN', error: 'Not allowed'}))
    }
    if (/\/send\//.test(incoming.url)) await gate.sendsHeld
    if (/\/media\/.*upload/.test(incoming.url) && incoming.method === 'POST') await gate.uploadsHeld
    if (/\/media\/.*(download|thumbnail)/.test(incoming.url)) await gate.downloadsHeld
    const after = /\/sync\?/.test(incoming.url) && `${token} ${new URL(incoming.url, homeserver).searchParams.get('pos')}`
    if (brought.has(after)) {
      if (!heard.has(token)) heard.set(token, [])
      heard.get(token).push(brought.get(after))
      brought.delete(after)
    }
    await holdSync()
    if (/\/context\//.test(incoming.url)) await gate.lookupsHeld
    const historyOf = /\/rooms\/([^/]+)\/messages\?/.exec(incoming.url)?.[1]
    if (historyOf && (!gate.heldRooms.length || gate.heldRooms.includes(decodeURIComponent(historyOf)))) {
      if (++gate.pagesAsked > 1 && gate.held) {
        note(who, `${incoming.method} of a page of ${decodeURIComponent(historyOf).slice(0, 9)}… is held, and keeps a connection`)
        await gate.held
      }
    }
    const isMedia = /\/media\//.test(incoming.url)
    const gone = Symbol('the page closed meanwhile')
    const body = (gate.meddle || gate.renamed.length) && incoming.method !== 'OPTIONS' ? await buffer(incoming).catch(() => gone) : null
    if (body === gone) return response.destroy()
    const ended = new Promise(resolve => response.on('close', resolve))
    const told = body !== null && await gate.meddle?.({method: incoming.method, path: incoming.url, body: String(body), token, ended})
    if (told) say(`is for the scenario: ${typeof told === 'string' ? told : Object.keys(told).join(', ')}`)
    if (told === 'cut') return response.destroy()
    if (told?.status) return response.writeHead(told.status, {'content-type': 'application/json', 'access-control-allow-origin': '*'}).end(JSON.stringify(told.json ?? {}))
    if (gate.renamed.length) {
      await passRenamed(gate, homeserver, incoming, body, response)
      return
    }
    const to = new URL(incoming.url, homeserver)
    if (gate.hasShortSyncs && to.pathname.endsWith('/sync') && to.searchParams.get('timeout') > 1000) to.searchParams.set('timeout', '1000')
    const outgoing = forward(to, {method: incoming.method, headers: {...incoming.headers, ...(told?.token && {authorization: `Bearer ${told.token}`})}}, async answer => {
      await late(who, 'answer', incoming.method, incoming.url)
      await holdSync()
      await told?.before?.()
      if (told === 'lose') return answer.resume().on('end', () => response.destroy())
      if (isMedia && [502, 504].includes(answer.statusCode)) return answer.resume().on('end', () => asCloudflare(response, answer.statusCode))
      if (gate.changeSync && /\/sync\?/.test(incoming.url) && answer.statusCode === 200) {
        const body = await text(answer).catch(() => '')
        if (!body) return response.destroy() // the page was closed meanwhile
        const sync = JSON.parse(body)
        gate.changeSync(sync)
        const changed = Buffer.from(JSON.stringify(sync))
        return response.writeHead(200, {...answer.headers, 'content-length': changed.length}).end(changed)
      }
      response.writeHead(answer.statusCode, answer.headers)
      const parts = []
      if (/\/(keys\/query$|sync\?)/.test(incoming.url) && answer.statusCode === 200) answer.on('data', part => parts.push(part))
      if (/\/keys\/query$/.test(incoming.url) && answer.statusCode === 200) {
        response.once('finish', () => {
          const ids = Object.values(JSON.parse(Buffer.concat(parts)).device_keys ?? {}).flatMap(Object.keys)
          keysTold.set(token, new Set([...gate.toldOf(token), ...ids]))
        })
      }
      if (/\/sync\?/.test(incoming.url) && answer.statusCode === 200) {
        // Before the page has it, or its next request could be quicker.
        answer.once('end', () => {
          const sync = JSON.parse(Buffer.concat(parts))
          brought.set(`${token} ${sync.pos}`, sync)
        })
      }
      answer.pipe(response)
    })
    outgoing.on('error', () => response.destroy())
    response.on('close', () => outgoing.destroy())
    if (body === null) incoming.pipe(outgoing)
    else outgoing.end(body)
  }).listen(port, '127.0.0.1')
  return gate
}

/** Only for what a scenario with `gate.renamed` needs: nothing waits, and only `gate.meddle` can answer. */
const passRenamed = async ({renamed}, homeserver, incoming, body, response) => {
  const rename = (given, pairs) => pairs.reduce((now, [from, to]) => now.replaceAll(from, to).replaceAll(encodeURIComponent(from), encodeURIComponent(to)), given)
  const asOnServer = given => rename(given, renamed.map(([real, shown]) => [shown, real]))
  const isText = type => /json/.test(type ?? '')
  const without = (headers, names) => Object.fromEntries(Object.entries(headers).filter(([name]) => !names.includes(name)))
  const isUpload = /\/media\//.test(incoming.url)
  const ended = new AbortController()
  response.on('close', () => ended.abort())
  try {
    const answer = await fetch(new URL(asOnServer(incoming.url), homeserver), {method: incoming.method, headers: without(incoming.headers, ['content-length', 'host', 'connection']), signal: ended.signal,
      ...(!['GET', 'HEAD', 'OPTIONS'].includes(incoming.method) && {body: isUpload ? body : asOnServer(String(body))})})
    const type = answer.headers.get('content-type')
    const got = isText(type) ? Buffer.from(rename(await answer.text(), renamed)) : Buffer.from(await answer.arrayBuffer())
    response.writeHead(answer.status, {...without(Object.fromEntries(answer.headers), ['content-encoding', 'transfer-encoding', 'connection']), 'content-length': got.length}).end(got)
  } catch {
    response.destroy()
  }
}

/** Presses a button in what has only just appeared, which takes no taps for a moment (src/app/settled.tsx). Playwright would find that out by trying, and wait
 *  longer each time. It still does if that lasts longer than it ever should, and then says what's in the way. */
export const press = async button => {
  await button.evaluate(element => new Promise(done => {
    const latest = performance.now() + 2000
    const look = () => { if (element.closest('[data-settling]') && performance.now() < latest) setTimeout(look, 10); else done() }
    look()
  }))
  await button.click()
}

/** achat takes a press within 0.4 s of the one before, and less than 40 px from it, for the second half of a double tap, and does nothing (`dropSecondTap` in
 *  src/app/settled.tsx). Nothing on the page says so, and how far apart two buttons are depends on the letters that a computer has. So wait as a person does. */
export const untilNextPress = pressedAt => until('the next press not to be the second half of a double tap', () => Date.now() - pressedAt > 500)

/** From the first screen, with a password. */
export const fillSignIn = async (page, server, user) => {
  await page.getByLabel('Server', {exact: true}).fill(server)
  await page.getByRole('button', {name: 'Continue'}).click()
  await page.getByLabel('Username').fill(user)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', {name: 'Sign in'}).click()
}

export const post = (url, token, body = {}) => fetch(url, {method: 'POST', headers: token ? {Authorization: `Bearer ${token}`} : {}, body: JSON.stringify(body)})

/** Nobody writes in a room that their app doesn't have yet. The SDK would, and not encrypted, if it has the room without all of its state: the server can
 *  tell of a new room while it's still being made. */
const waitForNewRooms = client => {
  for (const name of ['createRoom', 'joinRoom']) {
    const ask = client[name].bind(client)
    client[name] = async (...given) => {
      const answer = await ask(...given)
      const id = answer.room_id ?? answer.roomId
      const isEncrypted = await client.getStateEvent(id, 'm.room.encryption', '').then(() => true, error => {
        if (error.errcode === 'M_NOT_FOUND') return false
        throw error
      })
      await until(`${client.getUserId()} to have the new room`, async () => client.getRoom(id)?.getMyMembership() === 'join' && (!isEncrypted || await client.getCrypto().isEncryptionEnabledInRoom(id)))
      return answer
    }
  }
}

/** Element's library can send the end of a comparison of emoji before its confirmation, which the other side then waits for in vain. That's
 *  for engine-tests/comparing-again.test.ts, which does it by itself. Everywhere else they go out one after the other, as from achat. */
const inOrder = send => {
  let last = Promise.resolve()
  return (url, options) => {
    if (!/\/(send|sendToDevice)\/m\.key\.verification\.(mac|done)\//.test(url)) return send(url, options)
    const answer = last.then(() => send(url, options))
    last = answer.catch(() => {})
    return answer
  }
}

/** `named` is what other devices call it. `fetchFn` sends its requests. */
export const device = async (homeserver, user, {register = false, named, fetchFn} = {}) => {
  let secret
  const [who] = user.split('-')
  const anonymous = sdk.createClient({baseUrl: homeserver, logger: silent})
  const login = register
    ? await anonymous.registerRequest({username: user, password: PASSWORD, auth: {type: 'm.login.dummy'}, initial_device_display_name: named})
    : await anonymous.loginRequest({type: 'm.login.password', identifier: {type: 'm.id.user', user}, password: PASSWORD, initial_device_display_name: named})
  const client = sdk.createClient({
    baseUrl: homeserver, fetchFn: inOrder(lateRequests(lateHere(), who, notingRequests(noteHere(), `${who} ${login.device_id.slice(0, 3)}`, fetchFn))), userId: login.user_id, deviceId: login.device_id, accessToken: login.access_token,
    logger: silent,
    cryptoCallbacks: {
      cacheSecretStorageKey: (id, _info, key) => (secret = [id, key]),
      getSecretStorageKey: async ({keys}) => (secret && secret[0] in keys ? secret : null),
    },
  })
  await client.initRustCrypto({useIndexedDB: false})
  // Otherwise a client that is more than ten messages behind never hears of the ones before those.
  const filter = new sdk.Filter(login.user_id)
  filter.setTimelineLimit(100)
  await client.startClient({filter})
  await until('first sync', () => client.isInitialSyncComplete())
  // The SDK doesn't wait for that. A server that doesn't have them yet drops the signature that a person puts on them next, and says so
  // only in its answer, which the SDK ignores. Then everything from this device has a warning for ever.
  await until('the server to have its keys', async () => {
    const answer = await post(`${homeserver}/_matrix/client/v3/keys/query`, login.access_token, {device_keys: {[login.user_id]: []}})
    return login.device_id in (await answer.json()).device_keys[login.user_id]
  })
  waitForNewRooms(client)
  return client
}

/** For somebody who only joins and writes, by plain HTTP: a whole client with keys takes a second or two. */
export const account = async (homeserver, user) => {
  const answer = await post(`${homeserver}/_matrix/client/v3/register`, null, {username: user, password: PASSWORD, auth: {type: 'm.login.dummy'}})
  const {user_id: id, access_token: token} = await answer.json()
  return {baseUrl: homeserver, getUserId: () => id, getAccessToken: () => token}
}

/** Straight to the server, so it takes no longer with LATE. */
export const plainText = (client, roomId, body, more = {}) => fetch(`${client.baseUrl}/_matrix/client/v3/rooms/${roomId}/send/m.room.message/${crypto.randomUUID()}`, {
  method: 'PUT', headers: {Authorization: `Bearer ${client.getAccessToken()}`}, body: JSON.stringify({msgtype: 'm.text', body, ...more}),
})

/** Ten at a time: with more, the homeserver stops taking connections for a while. What has to be the newest comes after it, by itself. */
export const inTens = async (count, send) => {
  for (let sent = 0; sent < count; sent += 10) await Promise.all(Array.from({length: Math.min(10, count - sent)}, (_, i) => send(sent + i)))
}

/** `before` is the message before it in the thread, which apps that know no threads show it as an answer to. */
export const inThread = (threadId, before = threadId) => ({'m.relates_to': {rel_type: 'm.thread', event_id: threadId, is_falling_back: true, 'm.in_reply_to': {event_id: before}}})
export const sendInThread = (client, roomId, threadId, body, before = threadId) => client.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body, ...inThread(threadId, before)})

/** What a client has of a room, threads included. */
export const eventsIn = (client, roomId) => [...client.getRoom(roomId).getLiveTimeline().getEvents(), ...client.getRoom(roomId).getThreads().flatMap(({events}) => events)]

const threadsPressedAt = new WeakMap()
/** The icon in a conversation's header. A test can press it again so soon that achat takes that for the second half of a double tap. */
export const pressThreads = async (page, name) => {
  await until('the icon to take another press', () => Date.now() - (threadsPressedAt.get(page) ?? 0) > 500)
  await page.locator('.conversation').getByRole('button', {name, exact: true}).click()
  threadsPressedAt.set(page, Date.now())
}

let asked = 0
/** Straight from the server: by event, then kind, then person. */
export const receiptsIn = async (client, roomId) => {
  // Synapse gives the same answer to the same first sync for two minutes, so each one asks for something else.
  const filter = encodeURIComponent(JSON.stringify({room: {timeline: {limit: ++asked}}}))
  const sync = await (await fetch(`${client.baseUrl}/_matrix/client/v3/sync?filter=${filter}`, {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})).json()
  return sync.rooms.join[roomId].ephemeral.events.find(({type}) => type === 'm.receipt')?.content ?? {}
}

export const setUpRecovery = async (client, user) => {
  const crypto = client.getCrypto()
  await crypto.bootstrapCrossSigning({
    authUploadDeviceSigningKeys: request => request({type: 'm.login.password', identifier: {type: 'm.id.user', user}, password: PASSWORD}),
  })
  // It sends its own keys along with each message, as it knows them, and to others it's not signed until then.
  await untilHeard(client, 'the app to hear that its device is signed', async () => (await crypto.getDeviceVerificationStatus(client.getUserId(), client.getDeviceId()))?.signedByOwner)
  const key = await crypto.createRecoveryKeyFromPassphrase()
  await crypto.bootstrapSecretStorage({createSecretStorageKey: async () => key, setupNewKeyBackup: true})
  return key.encodedPrivateKey
}

/** On Alice's other device. The browser hears of it from the server. Comparing emojis isn't what this is about, and two clients that
 *  do it now and then wait for each other for ever. So it signs Bob's identity, as it does at the end of that. */
export const verify = async (alice, bob) => {
  const [mine, his] = [alice.getCrypto(), bob.getCrypto()]
  await until('Alice’s other device to know him', () => mine.userHasCrossSigningKeys(bob.getUserId(), true))
  const identity = await mine.olmMachine.getIdentity(his.olmMachine.userId)
  await mine.outgoingRequestProcessor.makeOutgoingRequest(await identity.verify())
  await until('him to count as verified there', async () => (await mine.getUserVerificationStatus(bob.getUserId())).isCrossSigningVerified())
}

const WAVEFORM = Array.from({length: 60}, (_, i) => Math.round(150 + 850 * Math.abs(Math.sin(i / 4) * Math.cos(i / 11))))
/** Eight seconds of a humming sound, the way Element sends a recording. */
export const sendVoice = async (client, roomId, file = readFileSync(new URL('tone.ogg', import.meta.url))) => {
  const {content_uri: url} = await client.uploadContent(file, {type: 'audio/ogg', name: 'Voice message.ogg'})
  return client.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.audio', body: 'Voice message.ogg', url, info: {mimetype: 'audio/ogg', size: file.length, duration: 8000},
    'org.matrix.msc1767.audio': {duration: 8000, waveform: WAVEFORM}, 'org.matrix.msc3245.voice': {},
  })
}

/** A picture of a sky, each `hue` another one. */
export const sky = (page, hue) => page.evaluate(async hue => {
  const canvas = Object.assign(document.createElement('canvas'), {width: 400, height: 300})
  const context = canvas.getContext('2d')
  const colours = context.createLinearGradient(0, 0, 400, 300)
  colours.addColorStop(0, `hsl(${hue} 80% 75%)`)
  colours.addColorStop(1, `hsl(${hue + 90} 60% 30%)`)
  context.fillStyle = colours
  context.fillRect(0, 0, 400, 300)
  return canvas.toDataURL('image/png').split(',')[1]
}, hue).then(base64 => Buffer.from(base64, 'base64'))

/** What a message has as its `file`. By hand, as in https://spec.matrix.org/latest/client-server-api/#sending-encrypted-attachments */
export const uploadEncrypted = async (client, bytes) => {
  const secret = await crypto.subtle.generateKey({name: 'AES-CTR', length: 256}, true, ['encrypt', 'decrypt'])
  const iv = new Uint8Array(16)
  const encrypted = await crypto.subtle.encrypt({name: 'AES-CTR', counter: iv, length: 64}, secret, bytes)
  const base64 = data => Buffer.from(data).toString('base64').replace(/=+$/, '')
  const {content_uri: url} = await client.uploadContent(new Blob([encrypted]), {type: 'application/octet-stream'})
  return {v: 'v2', url, key: await crypto.subtle.exportKey('jwk', secret), iv: base64(iv), hashes: {sha256: base64(await crypto.subtle.digest('SHA-256', encrypted))}}
}

/** The other way round, from what a message has as its `file`. Null if the server doesn't have it, for which it waits that long. */
export const decrypted = async (client, {url, key, iv}, waitMs = 20_000) => {
  const answer = await fetch(`${client.mxcUrlToHttp(url, undefined, undefined, undefined, false, true, true)}&timeout_ms=${waitMs}`, {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})
  if (!answer.ok) return null
  const secret = await crypto.subtle.importKey('jwk', key, {name: 'AES-CTR'}, false, ['decrypt'])
  return Buffer.from(await crypto.subtle.decrypt({name: 'AES-CTR', counter: Buffer.from(iv, 'base64'), length: 64}, secret, await answer.arrayBuffer()))
}

export const encryption = {type: 'm.room.encryption', state_key: '', content: {algorithm: 'm.megolm.v1.aes-sha2'}}

/** Asked over HTTP because the SDK answers from a cache. It waits up to 10s before uploading. */
export const keysInBackup = (client, wanted) => until('the key backup', async () => {
  const response = await fetch(`${client.baseUrl}/_matrix/client/v3/room_keys/version`, {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})
  return (await response.json()).count >= wanted
}, 15_000)

export const deviceIdOf = async (homeserver, token) =>
  (await (await fetch(`${homeserver}/_matrix/client/v3/account/whoami`, {headers: {Authorization: `Bearer ${token}`}})).json()).device_id

export const setUpPeople = async (homeserver, name) => {
  const [me, friend] = [`alice-${name}`, `bob-${name}`]
  const [alice, bob] = await Promise.all([device(homeserver, `${me}`, {register: true}), device(homeserver, `${friend}`, {register: true})])
  const [recoveryKey, friendsRecoveryKey] = await Promise.all([setUpRecovery(alice, `${me}`), setUpRecovery(bob, `${friend}`)])
  const {room_id: roomId} = await alice.createRoom({name: 'Secret plans', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(roomId)
  await until('Bob to see Alice', () => bob.getRoom(roomId)?.getJoinedMemberCount() === 2)
  await bob.sendTextMessage(roomId, 'written before achat existed')
  await until('Alice’s first device to read it', () => alice.getRoom(roomId)?.getLiveTimeline().getEvents()
    .some(e => e.getContent().body === 'written before achat existed'))
  await keysInBackup(alice, 1)
  return {me, friend, alice, bob, recoveryKey, friendsRecoveryKey, roomId}
}

/** For the page: a film's picture always comes, and is white. On GitHub's machines WebKit now and then refuses to play any film, and then achat sends it without
 *  one. This is about uploads: whether real films get theirs is for the scenario `media`. */
export const alwaysTakePictures = () => {
  const create = document.createElement.bind(document)
  document.createElement = (kind, ...more) => {
    const element = create(kind, ...more)
    if (kind === 'video') {
      Object.defineProperties(element, {
        src: {set: () => { setTimeout(() => element.dispatchEvent(new Event('loadedmetadata'))) }},
        duration: {value: 2}, videoWidth: {value: 320}, videoHeight: {value: 240},
        play: {value: async () => {}}, requestVideoFrameCallback: {value: act => setTimeout(act)},
      })
    }
    return element
  }
}

/** For the page. WebKit on Linux plays with GStreamer, and freezes for good if a video goes away while it's still being loaded: the page waits
 *  for the player, and the player for the page (#201). Chosen videos have their preview (`preload="metadata"`) in a dialog that a test closes at
 *  once, so there they aren't loaded. Safari has another player, and the tests on a Mac load them. */
const leavePreviewsEmpty = () => {
  const {setAttribute} = Element.prototype
  HTMLVideoElement.prototype.setAttribute = function (name, value) {
    if (name !== 'src') return setAttribute.call(this, name, value)
    queueMicrotask(() => { if (this.preload !== 'metadata') setAttribute.call(this, name, value) }) // React sets `preload` after it
  }
}

/** On a Mac, WebKit keeps the files that a page stores outside of the profile, for each address. A port that comes up again would bring the search
 *  index of an earlier run with it. */
const forgetEarlierFiles = async (browserName, context, app) => {
  if (browserName !== 'webkit' || process.platform !== 'darwin') return
  const page = await context.newPage()
  await page.route('**/*', route => route.fulfill({contentType: 'text/html', body: ''})) // or achat would start
  await page.goto(app)
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    for (const name of await Array.fromAsync(root.keys())) await root.removeEntry(name, {recursive: true})
  })
  await page.close()
}

/**
 * Everything one scenario needs. `alice` is the person in the browser, on her other device; `bob`
 * is the friend. They share the encrypted room "Secret plans", where Bob has already written
 * "written before achat existed". Call `signIn()` and `unlock()` to get to a working app.
 */
export const setUp = async ({openBrowser, browserName, scenario, homeserver, shots, prepare}) => {
  const gate = await startGate(homeserver)
  const {url: app, asLive, stop: stopApp, refuseOnce, answerPush, refusing, answers, serveFrom} = await serveApp(gate.url)
  const note = noteHere()
  const openPhone = () => openBrowser({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true})
  const openAgain = async () => {
    const opened = await openPhone()
    await watchContext(note, opened)
    return opened
  }
  const problems = []
  const openPage = async () => {
    const context = await openPhone()
    await forgetEarlierFiles(browserName, context, app)
    await watchContext(note, context)
    // Those that a scenario opens for somebody else.
    let others = 0
    context.browser().on('context', other => void watchContext(note, other, `other page ${++others}`).catch(() => {})) // closed at once
    // Desktop WebKit plays through the speakers, even without a window.
    await context.addInitScript(() => {
      const hush = element => { element.volume = 0 }
      const {play} = HTMLMediaElement.prototype
      HTMLMediaElement.prototype.play = function () {
        hush(this)
        return play.call(this)
      }
      addEventListener('play', ({target}) => hush(target), true) // started by its own controls
    })
    if (browserName === 'webkit' && process.platform === 'linux') await context.addInitScript(leavePreviewsEmpty)
    await prepare?.(context)
    context.setDefaultTimeout(10_000 * PATIENCE)
    const page = await context.newPage()
    notePageErrors(page, problems)
    return {context, page}
  }
  // At the same time, because neither needs the other, and each scenario waits for both.
  const both = [setUpPeople(homeserver, `${browserName}-${scenario}`), openPage()]
  const [people, {context, page}] = await Promise.all(both).catch(async error => {
    // Nobody else knows of these yet, and the other scenarios go on.
    const [made, opened] = await Promise.allSettled(both)
    for (const client of [made.value?.alice, made.value?.bob]) client?.stopClient()
    await opened.value?.context.close()
    await opened.value?.context.browser()?.close()
    stopApp()
    gate.stop()
    throw error
  })
  const {me, alice, bob, recoveryKey} = people
  // Taking a screenshot injects a style that WebKit reports as blocked.
  // The engine also looks up the server's name, which here is plain "localhost" and no server at all.
  // And a picture that's drawn while the page is being left is no picture for WebKit any more, but a "ping", which counts as a connection.
  const tooLate = new Set()
  page.on('request', request => { if (request.resourceType() === 'ping' && request.url().startsWith('blob:')) tooLate.add(request.url()) })
  const isTooLate = message => [...tooLate].some(url => message.text().includes(url) || message.location().url === url)
  if (!shots) page.on('console', message => /Content.Security.Policy|Refused to/i.test(message.text())
    && !message.text().includes('/localhost/.well-known/') && !isTooLate(message) && problems.push(message.text()))
  page.on('console', message => message.text().startsWith('achat refused a sync') && problems.push(message.text())) // src/engine/onlineAsks.ts
  const signIn = async () => {
    await fillSignIn(page, gate.url, me)
    await page.getByRole('link', {name: /Secret plans/}).waitFor()
    const deviceId = await deviceIdOf(homeserver, gate.token)
    // What he sends before that isn't encrypted for this device, so it could never read it.
    await untilKnowsDevice(bob, alice.getUserId(), deviceId)
    // It drops what this device asks it before that, as another achat does. Then a person can ask again.
    await untilKnowsDevice(alice, alice.getUserId(), deviceId)
  }
  const unlock = async (on = page) => {
    await on.getByRole('button', {name: 'Enter recovery key'}).click()
    await on.getByLabel('Recovery key or passphrase').fill(recoveryKey)
    await press(on.getByRole('button', {name: 'Unlock'}))
    await on.getByRole('button', {name: 'Enter recovery key'}).or(on.getByLabel('Recovery key or passphrase')).waitFor({state: 'detached'})
  }
  return {
    ...people, homeserver, browserName, app, asLive, refuseOnce, answerPush, refusing, answers, serveFrom, gate, context, page, problems, signIn, unlock,
    /** Once `context` is closed. Only WebKit has everything that was in it: Chromium starts with nothing. */
    openAgain,
    shot: async (label, of = page) => shots && of.screenshot({path: join(shots, `${browserName}-${scenario}-${label}.png`)}),
    step: text => {
      note('test', `step done: ${text}`)
      console.log(`[${browserName}] ${scenario}: ${text}`)
    },
    /** What the pages show, for a failure. */
    describe: async () => `${(await Promise.all(context.browser().contexts().flatMap(each => each.pages()).map(each => each.locator('body').innerText().catch(() => '')))).join('\n---\n')}\n${problems.join('\n')}`,
    finish: async () => {
      bob.stopClient()
      alice.stopClient()
      stopApp()
      gate.stop()
    },
  }
}

export const shotInBothColours = async (page, shot, name) => {
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({colorScheme})
    await shot(`${name}-${colorScheme}`)
  }
}

/** A message in the open conversation. Its room's row in the list can show the same words. */
export const inConversation = (page, text) => page.getByRole('main').getByRole('listitem').getByText(text)

/** The quiet lines between messages. */
export const happenedIn = async page => (await page.locator('.happened').allInnerTexts()).map(line => line.replace(/\s+/g, ' '))

/** Opens a room from the list, by any part of its name or preview. */
export const openRoom = (page, name) => page.getByRole('link', {name}).click()

const hasOpenedPlus = new WeakSet()
/** Right after a sheet has closed, achat drops a tap here: it could be the second half of a double tap. It goes by when the finger touched, and on
 *  a busy computer the page hears of both late. So this taps once more if no menu came, as people do. Not the first time on a page, when
 *  none has closed: a button that never takes the first tap has to fail. */
const openPlus = async where => {
  const page = where.page?.() ?? where
  const menu = page.getByRole('dialog', {name: 'Send', exact: true})
  const tap = () => where.getByRole('button', {name: 'Photos, files and more'}).click()
  await tap()
  if (hasOpenedPlus.has(page)) await menu.waitFor({timeout: 1000 * PATIENCE}).catch(tap)
  await menu.waitFor()
  hasOpenedPlus.add(page)
}
/** `where` is the page, or the thread beside its room. */
export const chooseFiles = async (where, files, kind = 'File') => {
  await openPlus(where)
  const page = where.page?.() ?? where
  const menu = page.getByRole('dialog', {name: 'Send', exact: true})
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu.getByRole('button', {name: kind, exact: true}).click()])
  await menu.waitFor({state: 'detached'}) // as on a phone, which can take a while to hand over a file
  await chooser.setFiles(files)
}
export const chooseLocation = async where => {
  await openPlus(where)
  await where.getByRole('button', {name: 'Your location'}).click()
}

/** On a computer, a screen of the shell has the place of a conversation. Waited for, because both are drawn again for the new size. */
export const isBesideRooms = (page, screen) => until('it to have its place beside the rooms', async () => {
  const [list, beside] = await Promise.all([page.locator('nav').boundingBox(), page.getByRole('region', {name: screen, exact: true}).boundingBox()])
  return list && beside && beside.x >= list.x + list.width && beside.width > list.width
})

/** How many files in the browser's file storage have a message's word in them. The search index is there. */
export const indexFilesWith = (page, word) => page.evaluate(async wanted => {
  const root = await navigator.storage.getDirectory?.().catch(() => null)
  const contents = []
  const read = async folder => {
    for await (const entry of folder.values()) {
      if (entry.kind === 'directory') await read(entry)
      else contents.push(await entry.getFile().then(file => file.text()).catch(() => '')) // it may be written to meanwhile
    }
  }
  if (root) await read(root)
  return contents.filter(text => text.includes(wanted)).length
}, word)

export const openSettings = async page => {
  await page.getByRole('link', {name: 'Settings', exact: true}).click()
  return page.getByRole('region', {name: 'Settings', exact: true})
}
/** Presses the button that says this on a question of achat's (src/app/ask.tsx), and gives what was asked. */
export const answer = async (page, words) => {
  const question = page.locator('.question')
  const asked = await question.innerText()
  await question.getByRole('button', {name: words, exact: true}).click()
  await question.waitFor({state: 'detached'})
  return asked
}
/** Gives the question that came before it. */
export const signOut = async page => {
  const settings = await openSettings(page)
  await settings.getByRole('button', {name: 'Sign out'}).click()
  const question = await answer(page, 'Sign out')
  await page.getByLabel('Server', {exact: true}).waitFor()
  return question
}

export const onScreen = row => until(`${row} to be on screen`, async () => await row.count() && row.evaluate(element => {
  const {top, bottom} = element.getBoundingClientRect()
  return top >= 0 && bottom <= innerHeight && getComputedStyle(element).visibility === 'visible'
}))

const isAllSent = async () => {
  const STORES = ['room_send_queue', 'room_dependent_send_queue']
  const done = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  for (const {name} of await indexedDB.databases()) {
    const db = await done(indexedDB.open(name))
    try {
      if (!STORES.every(store => db.objectStoreNames.contains(store))) continue
      const queue = db.transaction(STORES)
      return (await Promise.all(STORES.map(store => done(queue.objectStore(store).count())))).every(count => count === 0)
    } finally { db.close() }
  }
  throw new Error('The engine’s list of what’s to be sent isn’t where it was.')
}
/** Where the messages on the screen are, by what they say, and what's right after “New messages”. */
export const rowsInSight = timeline => timeline.evaluate(async element => {
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
  const frame = element.getBoundingClientRect()
  const wordsOf = row => row.querySelector('.text')?.textContent
  const rows = [...element.querySelectorAll('.message')].map(row => [wordsOf(row), row.getBoundingClientRect()]).filter(([, {top, bottom}]) => bottom > frame.top && top < frame.bottom)
  return {tops: Object.fromEntries(rows.map(([words, {top}]) => [words, top])), newFrom: element.querySelector('.unread-line + .message .text')?.textContent}
})
/** Says how far each has moved that was on the screen. Browsers place them by whole pixels at times. */
export const assertStill = (before, now, when) => {
  const moved = Object.entries(before.tops).map(([words, top]) => [words, words in now.tops ? now.tops[words] - top : null])
  const said = moved.map(([words, by]) => `${words} ${by === null ? 'gone' : by.toFixed(1)}`).join(', ')
  const inSight = moved.filter(([, by]) => by !== null) // a notice covers some
  assert.ok(inSight.length > moved.length / 2 && inSight.every(([, by]) => Math.abs(by) < 2), `${when}, what’s on the screen moved: ${said}. “New messages” was above “${before.newFrom}”, and is above “${now.newFrom}”`)
}

/** Before a start that isn't meant to be in the middle of sending. A message can look sent while the engine still waits for the
 *  server's answer, and then it's there twice for a moment after a start (#442). Only once the message is on screen: before
 *  that the engine doesn't have it either. */
export const untilAllSent = page => until('everything to be sent', () => page.evaluate(isAllSent))

/** Keeps every request the gate would hold under `name` waiting until the returned function is called. */
export const hold = (gate, name) => {
  let release
  gate[name] = new Promise(resolve => (release = resolve))
  return () => {
    gate[name] = null
    release()
  }
}

/** From here on the engine in the page hears nothing of what others do, unless it asks because of something the person does. After each sync it can
 *  ask for people's keys, and be told of newer ones than those the sync was about: so until it waits for both of its syncs, and for no keys. */
export const hearNothing = async gate => {
  const hearAgain = hold(gate, 'syncsHeld')
  const count = path => [...gate.unanswered].filter(({url}) => path.test(url)).length
  await until('achat to have heard everything so far', () => count(/\/sync\?/) === 2 && !count(/\/keys\/query/))
  return hearAgain
}

/** The connection is gone, also for requests that wait for an answer. By itself, a browser that's offline still hears that, and then the first
 *  of what's missed comes earlier than the rest. */
export const goOffline = async (context, gate) => {
  await context.setOffline(true)
  gate.isOffline = true // Chromium sends a request again whose connection ended, also when it's offline
  gate.unanswered.forEach(({socket}) => socket.destroy()) // the request itself counts as over once it has been read
}
export const goOnline = async (context, gate) => {
  gate.isOffline = false
  await context.setOffline(false)
}

/** Leaves achat, as somebody does who closes it. Its engine still saves things for a moment after that. While it's there, it always asks for news. */
export const leaveAchat = async (page, gate) => {
  await page.goto('about:blank')
  await until('the engine to have ended', () => !gate.unanswered.size)
}

/** Presses long on something, as on a phone, and gives the menu that opens. */
export const pressLong = async (page, element) => {
  // One that closes only once the server has answered would be taken for the new one.
  await page.getByRole('dialog').waitFor({state: 'detached'})
  await element.dispatchEvent('pointerdown', {pointerType: 'touch', clientX: 5, clientY: 5})
  await page.getByRole('dialog').waitFor()
  await element.dispatchEvent('pointerup', {pointerType: 'touch'})
  // Browsers may still count it as a tap.
  await element.dispatchEvent('click')
  return page.getByRole('dialog')
}
export const menuOf = (page, text) => pressLong(page, page.locator('.message', {hasText: text}).locator('.bubble'))

/** Until a tap says what somebody wants to change, and isn't still taken for the one that began the pointing. */
export const untilPointing = page => page.locator('.change-this:not([data-settling])', {hasText: /^(Now|Tap|Click) /}).waitFor()

/** For a scenario's `prepare`. Chromium alone, because the others offer no push here. No real push service is reachable from
 *  a test. */
export const pretendPush = async (context, {browserName}) => {
  if (browserName !== 'chromium') return
  // Each device has keys of its own. Of two people with the same one, the homeserver drops the first, and scenarios share it.
  await context.addInitScript(device => {
    Object.defineProperty(Notification, 'permission', {get: () => 'granted'})
    Notification.requestPermission = async () => 'granted'
    const current = () => {
      const key = localStorage.getItem('test.push-key')
      return key && {
        toJSON: () => ({endpoint: 'https://push.example/device', keys: {p256dh: key, auth: 'auth-secret'}}),
        unsubscribe: async () => localStorage.removeItem('test.push-key'),
      }
    }
    PushManager.prototype.getSubscription = async () => current()
    PushManager.prototype.subscribe = async () => {
      const count = Number(localStorage.getItem('test.push-count')) + 1
      localStorage.setItem('test.push-count', count)
      localStorage.setItem('test.push-key', `key-${count}-${device}`)
      return current()
    }
  }, crypto.randomUUID())
}

/** Adds one of the person's own, as they do, and leads to the list of rooms. */
export const addExtension = async (page, app, code) => {
  await page.goto(`${app}/#/screen/extensions`)
  const mine = page.getByRole('region', {name: texts.yourExtensions})
  await mine.getByRole('button', {name: texts.addAnExtension}).click()
  await mine.getByRole('textbox', {name: texts.code}).fill(code)
  await mine.getByRole('button', {name: texts.next}).click()
  await mine.getByRole('button', {name: texts.add, exact: true}).click()
  await mine.getByRole('status').getByText(texts.states.on, {exact: true}).first().waitFor() // those of conversations are listed below
  await mine.getByRole('link', {name: 'Back to rooms'}).click()
}

/** The service worker of this page in Chromium (`channel = 'chromium'`, the usual one shows no notifications), for scenarios with `pretendPush`. */
export const notificationsOn = async (page, app) => {
  const context = page.context()
  await context.grantPermissions(['notifications'], {origin: app})
  const devtools = await context.newCDPSession(page)
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  const [worker] = context.serviceWorkers()
  // Chromium forgets a notification if it's asked for all of them just while it shows that one. So a scenario asks only once it has been shown.
  await worker.evaluate(() => {
    const show = self.registration.showNotification.bind(self.registration)
    self.shown = 0
    self.withSound = []
    self.registration.showNotification = async (...given) => {
      await show(...given)
      self.withSound[self.shown++] = !given[1].silent
    }
  })
  return {
    worker,
    /** What the homeserver and our gateway would make of a message (worker/matrixPush.ts). */
    push: data => devtools.send('ServiceWorker.deliverPushMessage', {origin: app, registrationId, data: JSON.stringify({type: 'message', unread: 1, threadId: null, ...data})}),
    /** How many have been shown since, corrected ones too. */
    count: () => worker.evaluate(() => self.shown),
    untilShown: count => until(`${count} to have been shown`, () => worker.evaluate(count => self.shown >= count, count), 30_000), // also once achat has started and heard from the server
    /** Whether the one after that many came with a sound. What's on the screen doesn't say: achat changes one without a sound, or shows it anew if the browser forgot it. */
    hadSound: nth => worker.evaluate(nth => self.withSound[nth], nth),
    /** All that are on the screen. */
    now: () => worker.evaluate(async () => (await self.registration.getNotifications()).map(({title, body, tag, silent, data}) => ({title, body, tag, silent, roomId: data?.roomId, threadId: data?.threadId ?? null}))),
    /** What's kept for notifications (public/sw/kept.js). */
    kept: path => worker.evaluate(async path => (await (await (await self.keptForNotifications.open()).match(path))?.json()) ?? null, path),
    /** Then no window of achat's is there any more, for the browser too. */
    close: async () => {
      await page.goto('about:blank')
      await until('achat to be closed', () => worker.evaluate(async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true})).length === 0))
    },
  }
}
