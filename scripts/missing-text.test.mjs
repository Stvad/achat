// @vitest-environment node
// What the service worker notes when a notification comes without the text of its message (public/sw/texts.js).
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {device, GROUP, SECRET} from './notificationDevice.mjs'

beforeEach(() => void vi.useFakeTimers({now: 1000}))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const event = (content, type = 'm.room.message') => ({event: {type, content}})
const encrypted = {roomId: SECRET, ...event({algorithm: 'm.megolm.v1.aes-sha2', session_id: 'the key', ciphertext: 'words'}, 'm.room.encrypted')}
const message = {type: 'm.room.message', content: {msgtype: 'm.text', body: 'Dinner at 7?'}}
const background = {visibilityState: 'hidden', focused: false}
const last = ({kept}) => kept['/texts']?.notes.at(-1)
const after = (looks, result = message) => async () => (looks-- > 0 ? undefined : result)
/** As public/sw/decrypt.js says why there's nothing. */
const saying = (result, ...why) => async (_, say) => {
  say(...why)
  return result
}

it('counts the texts it showed, and notes nothing else of them', async () => {
  const phone = device({decryptMessage: async () => message})
  await phone.push(encrypted)
  await phone.push(encrypted)
  expect(phone.kept['/texts']).toEqual({since: 1000, shown: 2, notes: []})
  await phone.push(event({msgtype: 'm.text', body: 'not encrypted here'}))
  expect(phone.kept['/texts'].shown, 'only of encrypted messages').toBe(2)
})

it.each([
  ['the key isn’t here', encrypted, saying(undefined, 'no key'), {why: 'no key'}],
  ['nobody knows whose key it is', encrypted, saying(null, 'not sure'), {why: 'not sure'}],
  ['it can’t be read', encrypted, async () => { throw Object.assign(new Error('…Dinner at 7?…'), {name: 'SyntaxError'}) }, {why: 'error', error: 'SyntaxError'}],
  ['it’s a kind without words', encrypted, async () => ({type: 'org.example.poll', content: {}}), {why: 'no words'}],
  ['it says that somebody came', encrypted, async () => ({type: 'm.room.member', content: {membership: 'join'}}), {why: 'no words'}],
  ['it was too long for a push', {roomId: SECRET}, undefined, {why: 'left out'}],
  ['it was too long, and not encrypted', {roomId: GROUP}, undefined, {why: 'left out'}],
  ['the server sent only ids of what isn’t encrypted', {roomId: GROUP, sender: undefined}, undefined, {why: 'only ids'}],
  ['the server sent only ids', {roomId: SECRET, sender: undefined}, undefined, {why: 'only ids'}],
  ['it should have been encrypted', {roomId: SECRET, ...event({msgtype: 'm.text', body: 'Dinner at 7?'})}, undefined, {why: 'not encrypted'}],
])('says why there’s no text if %s', async (_, push, decryptMessage, note) => {
  const phone = device({decryptMessage})
  await phone.push(push)
  expect(last(phone)).toMatchObject({at: 1000, agent: 'Browser/1', windows: [], ...note})
  expect(phone.kept['/texts'].shown).toBe(0)
})

it('holds nothing that says who wrote what, or where', async () => {
  const phone = device({windows: [{...background, url: `https://achat.example/#/room/${SECRET}`}], decryptMessage: async () => { throw new Error('Dinner at 7?') }})
  await phone.push(encrypted)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(Object.keys(last(phone)).toSorted()).toEqual(['agent', 'at', 'error', 'later', 'looked', 'ms', 'why', 'windows'].filter(key => key !== 'looked'))
  const all = JSON.stringify(phone.kept['/texts'])
  for (const secret of ['Dinner', 'Plans', 'Bob', 'bob', SECRET, 'the key', 'words', '$0', 'room']) expect(all, secret).not.toContain(secret)
})

it('says whether achat was open, and when the text could have been read after all', async () => {
  const phone = device({windows: [{...background, lifecycleState: 'frozen'}], decryptMessage: after(12)})
  await phone.push(encrypted, 1000)
  expect(phone.now(SECRET)[1]).toBe('New message from Bob')
  const {later, ...note} = last(phone)
  expect(note).toEqual({at: 1000, agent: 'Browser/1', why: 'slow', looked: 0, ms: 1000, windows: [{visible: false, focused: false, frozen: true}]})
  expect(later, 'not known yet').toBeUndefined()
  await vi.advanceTimersByTimeAsync(1000)
  expect(last(phone).later).toBeGreaterThan(1000)
  expect(last(phone).later).toBeLessThanOrEqual(2000)
  expect(phone.kept['/texts'].notes).toHaveLength(1)
  expect(phone.now(SECRET)[1], 'the notification stays').toBe('New message from Bob')
})

it('gives up looking after a while', async () => {
  const decryptMessage = vi.fn(saying(undefined, 'no key'))
  const phone = device({windows: [background], decryptMessage})
  await phone.push(encrypted, 1000)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(last(phone)).toMatchObject({why: 'no key', later: null})
  const looks = decryptMessage.mock.calls.length
  await vi.advanceTimersByTimeAsync(15_000)
  expect(decryptMessage).toHaveBeenCalledTimes(looks)
})

it('goes on looking after an error, or while nobody knows yet whose key it is', async () => {
  let looks = 0
  const decryptMessage = async (_, say) => {
    looks++
    if (looks < 13) return void say('no key')
    if (looks === 13) throw new Error('no')
    if (looks > 14) return message
    say('not sure')
    return null
  }
  const phone = device({windows: [background], decryptMessage})
  await phone.push(encrypted, 1000)
  await vi.advanceTimersByTimeAsync(3000)
  expect(looks).toBeGreaterThan(14)
  expect(last(phone)).toMatchObject({why: 'no key', later: expect.any(Number)})
})

it('doesn’t say what it didn’t look at', async () => {
  const closed = device({decryptMessage: () => new Promise(resolve => setTimeout(resolve, 1400))})
  await closed.push(encrypted, 1000)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(last(closed), 'it looked only once').not.toHaveProperty('later')
  const locked = device({decryptMessage: async (_, say) => {
    await new Promise(resolve => setTimeout(resolve, 1300))
    say('no key')
  }})
  await locked.push(encrypted, 1000)
  expect(last(locked).why).toBe('slow')
  await vi.advanceTimersByTimeAsync(1000)
  expect(last(locked), 'the real reason, once it’s known').toMatchObject({why: 'no key', looked: 1300})
  const poll = device({windows: [background], decryptMessage: after(12, {type: 'org.example.poll', content: {}})})
  await poll.push(encrypted, 1000)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(last(poll).later, 'there’s never a text').toBeNull()
})

it('says so when reading it took too long', async () => {
  const phone = device({decryptMessage: () => new Promise(resolve => setTimeout(resolve, 1400, message))})
  await phone.push(encrypted, 1000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(last(phone)).toMatchObject({why: 'slow', ms: 1000, later: 1400})
})

it('keeps the last 20, each of its own also when several come at once', async () => {
  const phone = device({decryptMessage: saying(undefined, 'no key')})
  await Promise.all(Array.from({length: 23}, () => phone.push(encrypted)))
  await vi.advanceTimersByTimeAsync(100)
  const times = phone.kept['/texts'].notes.map(({at}) => at)
  expect(times).toHaveLength(20)
  expect(new Set(times).size).toBe(20)
})

it('keeps them in the order in which they came, also when one is added to later', async () => {
  const phone = device({windows: [background], decryptMessage: saying(undefined, 'no key')})
  await phone.push(encrypted, 1000)
  const first = last(phone).at
  await phone.push({roomId: SECRET})
  await vi.advanceTimersByTimeAsync(15_000)
  expect(phone.kept['/texts'].notes.map(({at, why}) => [at === first, why])).toEqual([[true, 'no key'], [false, 'left out']])
  await phone.push(encrypted, 1000)
  for (let i = 0; i < 20; i++) await phone.push({roomId: SECRET})
  await vi.advanceTimersByTimeAsync(15_000)
  expect(phone.kept['/texts'].notes.every(({why}) => why === 'left out'), 'an old one takes no newer one’s place').toBe(true)
})

it('notes nothing without a reason, when the person chose to see texts only just then', async () => {
  let phone
  phone = device({show: 'name', slowly: async () => { phone.kept['/show'] = {show: 'message'} }})
  await phone.push(encrypted)
  expect(phone.now(SECRET)).toBeDefined()
  expect(phone.kept['/texts']).toBeUndefined()
})

it('notes nothing of what the person chose not to see, of reactions, or of a push that came twice', async () => {
  for (const show of ['name', 'nothing']) {
    const quiet = device({show})
    await quiet.push(encrypted)
    expect(quiet.kept['/texts'], show).toBeUndefined()
  }
  const phone = device({decryptMessage: saying(undefined, 'no key')})
  await phone.push({...event({'m.relates_to': {event_id: '$mine', key: '👍'}}, 'm.reaction'), roomId: GROUP})
  expect(phone.kept['/texts']).toBeUndefined()
  await phone.push({...encrypted, eventId: '$same'})
  await phone.push({...encrypted, eventId: '$same'})
  expect(phone.kept['/texts'].notes).toHaveLength(1)
})

it('leaves nothing behind when somebody signs out meanwhile', async () => {
  const decryptMessage = vi.fn(async () => undefined)
  const phone = device({windows: [background], decryptMessage})
  await phone.push(encrypted, 1000)
  phone.signOut()
  const looks = decryptMessage.mock.calls.length
  await vi.advanceTimersByTimeAsync(15_000)
  expect(phone.kept).toEqual({})
  expect(decryptMessage, 'nor does it go on looking for keys').toHaveBeenCalledTimes(looks)
})

it('adds nothing to a list that’s somebody else’s by then', async () => {
  const phone = device({windows: [background], decryptMessage: after(12)})
  await phone.push(encrypted, 1000)
  delete phone.kept['/texts'] // as `rememberRooms` in src/features/messagePush.ts does
  await vi.advanceTimersByTimeAsync(15_000)
  expect(phone.kept['/texts']).toBeUndefined()
})

it.each([['refuses', async () => { throw new Error('full') }], ['never answers', () => new Promise(() => {})]])('still shows the notification if the storage %s', async (_, put) => {
  const phone = device({put})
  const pushed = phone.push(encrypted)
  await vi.advanceTimersByTimeAsync(3000)
  await pushed
  expect(phone.now(SECRET)[1]).toBe('New message from Bob')
})
