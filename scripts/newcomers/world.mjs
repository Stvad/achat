// One newcomer's world: a Matrix server of its own, the friends, and what they've written over the last
// days. The app believes that it talks to matrix.org, and nothing its browser asks for leaves this computer.
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {connect} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:tls'
import {device, encryption, keysInBackup, sendInThread, serveApp, setUpRecovery, until} from '../browser/fixture.mjs'
import {freePort, startHomeserver} from '../homeserver.mjs'
import {PEOPLE, ROOMS} from './chats.mjs'

export const SERVER = 'matrix.org'
const MINUTE = 60_000

/** Only an application service may say when something was written. */
const CLOCK = {id: 'clock', url: null, as_token: 'clock', hs_token: 'clock', sender_localpart: 'clock', rate_limited: false,
  namespaces: {users: [{regex: '@.*', exclusive: false}], rooms: [], aliases: []}}

const when = said => {
  const ago = /^(\d+)([mh])$/.exec(said)
  if (ago) return Date.now() - ago[1] * (ago[2] === 'h' ? 60 : 1) * MINUTE
  const [, days, hours, minutes] = /^(\d+)d (\d+):(\d+)$/.exec(said)
  const date = new Date()
  date.setDate(date.getDate() - days)
  return date.setHours(hours, minutes, 0, 0)
}

const linesOf = says => says.trim().split('\n').map(line => {
  const [, reply, at, who, photo, text] = /^(> )?(\d+(?:[mh]|d \d+:\d+)) (\w+): (\[photo\])?(.*)$/.exec(line)
  return {inThread: !!reply, at: when(at), who, photo: !!photo, text}
})

/** Lets clients write at `clock.now`, which is the present if it's null. */
const datedFetch = clock => (address, options = {}) => {
  const url = new URL(address)
  if (!clock.now || options.method !== 'PUT' || !/\/rooms\/[^/]+\/send\//.test(url.pathname)) return fetch(address, options)
  url.searchParams.set('user_id', clock.who)
  url.searchParams.set('ts', clock.now)
  return fetch(url, {...options, headers: {...Object.fromEntries(new Headers(options.headers)), authorization: `Bearer ${CLOCK.as_token}`}})
}

/** The browser is told that every name is this address, so it has to speak TLS. */
const secureFront = async (dir, target) => {
  const [key, cert] = ['key.pem', 'cert.pem'].map(name => join(dir, name))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${SERVER}`, '-keyout', key, '-out', cert], {stdio: 'ignore'})
  const port = await freePort()
  const server = createServer({key: readFileSync(key), cert: readFileSync(cert)}, socket => {
    const onward = connect(target, '127.0.0.1')
    socket.pipe(onward).pipe(socket)
    socket.on('error', () => onward.destroy())
    onward.on('error', () => socket.destroy())
  }).listen(port, '127.0.0.1')
  return {port, stop: () => server.close()}
}

/** `photo` is a picture that Ann has sent. `newHere` means that Sam has neither a recovery key nor another
 *  device. `only` has the rooms there are, if it isn't all of them. */
export const buildWorld = async options => {
  const stops = []
  const stop = () => stops.splice(0).forEach(each => each())
  try {
    return {...await build(options, stops), stop}
  } catch (error) {
    stop()
    throw error
  }
}

const build = async ({photo, newHere = false, only = Object.keys(ROOMS)}, stops) => {
  const own = mkdtempSync(join(tmpdir(), 'achat-newcomer-'))
  const registration = join(own, 'clock.yaml')
  writeFileSync(registration, JSON.stringify(CLOCK))
  const homeserver = await startHomeserver({server_name: SERVER, app_service_config_files: [registration]})
  stops.push(homeserver.stop)
  const clock = {now: null, who: null}
  const names = Object.keys(PEOPLE)
  const clients = Object.fromEntries(await Promise.all(names.map(async name =>
    [name, await device(homeserver.url, name, {register: true, named: name === 'sam' ? 'Element on the old laptop' : 'Element', fetchFn: datedFetch(clock)})])))
  stops.push(() => names.forEach(name => clients[name].stopClient()))
  await Promise.all(names.map(name => clients[name].setDisplayName(PEOPLE[name])))
  const keys = Object.fromEntries(await Promise.all(names.filter(name => name !== 'sam' || !newHere).map(async name => [name, await setUpRecovery(clients[name], name)])))

  const {sam} = clients
  const [rooms, direct] = [{}, {}]
  for (const key of only) {
    const {name, with: others, direct: isDirect = false, encrypted = true} = ROOMS[key]
    const {room_id: roomId} = await sam.createRoom({name, is_direct: isDirect, preset: isDirect ? 'trusted_private_chat' : 'private_chat',
      invite: others.map(other => clients[other].getUserId()), initial_state: encrypted ? [encryption] : []})
    rooms[key] = roomId
    await Promise.all(others.map(other => clients[other].joinRoom(roomId)))
    await Promise.all(['sam', ...others].map(one => until(`${one} to see everyone in ${key}`, () => clients[one].getRoom(roomId)?.getJoinedMemberCount() === others.length + 1)))
    if (isDirect) direct[clients[others[0]].getUserId()] = [roomId]
  }
  await sam.setAccountData('m.direct', direct)

  const tellRoom = async key => {
    // What Sam would have said from a device that's gone would carry a warning about it.
    const lines = linesOf(ROOMS[key].says).filter(({who}) => !newHere || who !== 'sam')
    const roomId = rooms[key]
    let [root, last] = [null, null]
    for (const {inThread, at, who, photo: isPhoto, text} of lines) {
      const client = clients[who]
      Object.assign(clock, {now: at, who: client.getUserId()})
      const send = async () => {
        if (inThread) return sendInThread(client, roomId, root, text)
        if (!isPhoto) return client.sendTextMessage(roomId, text)
        const {content_uri: url} = await client.uploadContent(photo, {type: 'image/jpeg', name: 'cat.jpg'})
        return client.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: 'cat.jpg', url, info: {mimetype: 'image/jpeg', size: photo.length, w: 1200, h: 900}})
      }
      const {event_id: id} = await send()
      if (!inThread) root = id
      last = id
    }
    clock.now = null
    // Sam's other device has read everything, or achat would open each chat somewhere in the past.
    const read = await until(`Sam to have all of ${key}`, () => sam.getRoom(roomId).findEventById(last))
    if (!ROOMS[key].unread) await sam.sendReadReceipt(read)
  }
  /** Everything they've written. A new device can read it only if it's there already, or there's a backup. */
  const tell = async () => {
    for (const key of only) await tellRoom(key)
    if (newHere) return sam.logout(true)
    // One key for each person in each encrypted room.
    await keysInBackup(sam, only.filter(key => ROOMS[key].encrypted !== false).flatMap(key => [...new Set(linesOf(ROOMS[key].says).map(({who}) => who))]).length)
  }

  const front = await secureFront(own, Number(new URL(homeserver.url).port))
  stops.push(front.stop)
  rmSync(own, {recursive: true, force: true}) // read by now, and nobody else needs a key
  const app = await serveApp(`https://${SERVER}`)
  const timers = []
  stops.push(app.stop, () => timers.forEach(clearInterval))
  return {
    clients, rooms, tell,
    /** What the server has for Sam, whatever became of their devices. */
    askAsSam: async path => {
      const url = new URL(`${homeserver.url}/_matrix/client/v3/${path}`)
      url.searchParams.set('user_id', sam.getUserId())
      const response = await fetch(url, {headers: {authorization: `Bearer ${CLOCK.as_token}`}})
      return response.ok ? response.json() : null
    },
    recoveryKey: keys.sam, app: app.asLive, frontPort: front.port,
    /** A friend answers what Sam writes to them alone, and the football group never stops. */
    comeAlive: () => {
      const cheers = ['GOAL', 'No way', 'Did you see that??', 'Ref!!', 'Two more for Sunday, anyone?', 'I’m calling it, we win this', '😂']
      let said = 0
      if (rooms.football) timers.push(setInterval(() => {
        const who = said % 2 ? 'mia' : 'leo'
        void clients[who].sendTextMessage(rooms.football, cheers[said++ % cheers.length]).catch(() => {})
      }, 25_000))
      for (const name of ['ann', 'bob', 'leo'].filter(name => rooms[name])) {
        let answered = false
        clients[name].on('Room.timeline', (event, room, toStart) => {
          if (toStart || answered || room?.roomId !== rooms[name] || event.getSender() !== sam.getUserId()) return
          answered = true
          timers.push(setTimeout(() => void clients[name].sendTextMessage(rooms[name], '👍').catch(() => {}), 6000))
        })
      }
    },
  }
}
