// A large account for scripts/measure.mjs. Making one takes some minutes, so it's kept in .local/ and used again
// until this file changes.
import {createHash} from 'node:crypto'
import {existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {deflateSync, crc32} from 'node:zlib'
import {device, encryption, keysInBackup, post, sendInThread, setUpRecovery, until} from '../browser/fixture.mjs'
import {startHomeserver} from '../homeserver.mjs'

const CROWD = 30
const AT_ONCE = 12
const UNLIMITED = {per_second: 1000, burst_count: 1000}

const WORDS = 'the canoe needs a new paddle before we go out on the lake again this summer and somebody has to bring the tent because last year it rained all week which was fun anyway'.split(' ')
/** Always the same for the same number, so that every account made here is the same. */
const spread = n => (Math.imul(n + 1, 2654435761) >>> 0) / 2 ** 32
/** Mostly short, now and then a whole paragraph. */
const wordsOf = n => Array.from({length: Math.ceil(2 + 60 * spread(n) ** 4)}, (_, i) => WORDS[Math.floor(spread(n * 61 + i) * WORDS.length)]).join(' ')

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  check.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, check])
}
/** A PNG with some noise, so that it's about as big as a photo that a phone has made smaller. */
const picture = (seed, width, height) => {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0, at = 0; y < height; y++) {
    rows[at++] = 0
    for (let x = 0; x < width; x++) {
      const light = (Math.imul(x * 31 + y * 17 + seed, 2654435761) >>> 28)
      rows[at++] = (x * 200 / width + light) & 255
      rows[at++] = (y * 200 / height + seed * 20) & 255
      rows[at++] = 120
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, {level: 1})), chunk('IEND', Buffer.alloc(0))])
}

const inParallel = async (count, act, atOnce = AT_ONCE) => {
  let next = 0
  await Promise.all(Array.from({length: atOnce}, async () => { while (next < count) await act(next++) }))
}
const say = async (response, what) => {
  if (!response.ok) throw new Error(`${what}: ${response.status} ${await response.text()}`)
  return response.json()
}
export const send = (url, token, roomId, content) => fetch(`${url}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${crypto.randomUUID()}`,
  {method: 'PUT', headers: {Authorization: `Bearer ${token}`}, body: JSON.stringify(content)}).then(response => say(response, 'sending'))
const read = (url, token, roomId, eventId) => fetch(`${url}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/receipt/m.read/${encodeURIComponent(eventId)}`,
  {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: '{}'}).then(response => say(response, 'reading'))

/** Every tenth is a picture, every twentieth has a thread, every twelfth is an answer. */
const fillLongChat = async (friends, roomId, messages) => {
  const pictures = await Promise.all(Array.from({length: 24}, async (_, i) => {
    const [w, h] = i % 3 ? [1200, 900] : [900, 1200]
    const file = picture(i, w, h)
    const {content_uri: url} = await friends[0].uploadContent(file, {type: 'image/png'})
    return {msgtype: 'm.image', body: `photo ${i}.png`, url, info: {mimetype: 'image/png', size: file.length, w, h}}
  }))
  const ids = []
  await inParallel(messages, async n => {
    const friend = friends[Math.floor(spread(n) * friends.length)]
    const answers = n % 12 === 5 && ids[n - 40]
    const {event_id: id} = await friend.sendEvent(roomId, 'm.room.message', n % 10 === 3 ? pictures[n / 10 % pictures.length | 0]
      : {msgtype: 'm.text', body: `${n}. ${wordsOf(n)}`, ...(answers && {'m.relates_to': {'m.in_reply_to': {event_id: answers}}})})
    ids[n] = id
    if (n % 20 === 7) for (let i = 0; i < 3; i++) await sendInThread(friends[(n + i) % friends.length], roomId, id, `about ${n}: ${wordsOf(n + i)}`)
    if (n % 15 === 1) await friend.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '👍'}})
  })
  return ids
}

const make = async (url, {rooms, messages}, log) => {
  const names = ['alice', 'bob', 'carol', 'dan']
  const friends = await Promise.all(names.map(name => device(url, name, {register: true})))
  const [alice, bob] = friends
  const recoveryKey = await setUpRecovery(alice, 'alice')
  const tokenOf = friend => friend.getAccessToken()
  const createRoom = async (friend, name, others, isEncrypted) => {
    const {room_id: roomId} = await say(await post(`${url}/_matrix/client/v3/createRoom`, tokenOf(friend), {name, invite: others.map(other => other.getUserId()), initial_state: isEncrypted ? [encryption] : []}), 'creating a room')
    await Promise.all(others.map(async other => say(await post(`${url}/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, tokenOf(other)), 'joining')))
    return roomId
  }

  const newest = []
  const fillRooms = async () => {
    await inParallel(rooms - 2, async n => {
      const friend = friends[1 + n % 3]
      const isEncrypted = n % 3 === 0
      const roomId = await createRoom(friend, `Room ${n}`, [alice], isEncrypted)
      if (isEncrypted) await until('the room to have both', () => friend.getRoom(roomId)?.getJoinedMemberCount() === 2, 60_000)
      for (let i = 0; i < 4; i++) {
        const content = {msgtype: 'm.text', body: wordsOf(n * 4 + i)}
        const {event_id: id} = isEncrypted ? await friend.sendEvent(roomId, 'm.room.message', content) : await send(url, tokenOf(friend), roomId, content)
        newest[n] = [roomId, id]
      }
    }, 6)
    log('rooms')
  }
  const crowd = []
  const fillBusyGroup = async () => {
    const roomId = await createRoom(bob, 'Busy group', [alice])
    await inParallel(CROWD, async n => {
      const {access_token: token} = await say(await post(`${url}/_matrix/client/v3/register`, null, {username: `guest-${n}`, password: 'test-password', auth: {type: 'm.login.dummy'}}), 'registering')
      await say(await post(`${url}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/invite`, tokenOf(bob), {user_id: `@guest-${n}:localhost`}), 'inviting')
      await say(await post(`${url}/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, token), 'joining')
      crowd.push(token)
    })
    for (let i = 0; i < 100; i++) newest[rooms - 2] = [roomId, (await send(url, crowd[i % crowd.length], roomId, {msgtype: 'm.text', body: wordsOf(i)})).event_id]
    return roomId
  }
  const longRoom = await createRoom(bob, 'Long chat', friends.filter(friend => friend !== bob), true)
  await until('all to see each other', () => friends.every(friend => friend.getRoom(longRoom)?.getJoinedMemberCount() === friends.length), 60_000)
  const [ids, busyRoom] = await Promise.all([fillLongChat(friends, longRoom, messages).finally(() => log('messages')), fillBusyGroup(), fillRooms()])
  // Last, so that it's the first in the list, and what the room opens at.
  newest[rooms - 1] = [longRoom, (await bob.sendTextMessage(longRoom, 'the very last words')).event_id]

  await inParallel(newest.length, n => read(url, tokenOf(alice), ...newest[n]))
  // One for each encrypted room, and in the long one a new one for each person after a hundred messages.
  await keysInBackup(alice, (rooms - 2) / 3 + messages * 1.15 / 100 - friends.length | 0)
  friends.forEach(friend => friend.stopClient())
  return {user: 'alice', recoveryKey, longRoom, busyRoom, crowd, ids, rooms, messages}
}

/** Gives the folder for `startHomeserver` to begin from, and what's in it. */
export const largeAccount = async ({rooms = 300, messages = 5000} = {}, log = () => {}) => {
  const folder = `.local/large-account-${createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex').slice(0, 12)}-${rooms}-${messages}`
  const about = join(folder, 'account.json')
  if (!existsSync(about)) {
    const own = mkdtempSync(`${folder}-`)
    const homeserver = await startHomeserver({rc_room_creation: UNLIMITED, rc_joins_per_room: UNLIMITED})
    try {
      const account = await make(homeserver.url, {rooms, messages}, log)
      homeserver.save(own)
      writeFileSync(join(own, 'account.json'), JSON.stringify(account))
      renameSync(own, folder)
    } catch (error) {
      rmSync(own, {recursive: true, force: true})
      throw error
    } finally {
      homeserver.stop()
    }
  }
  return {folder, ...JSON.parse(readFileSync(about, 'utf8'))}
}
