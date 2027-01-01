// @vitest-environment node
// Several messages in one chat, their keys late, and a service worker that the browser ends at any moment. The browser delivers a push only
// once the one before is over, and none again whose service worker it ended.
import fc from 'fast-check'
import {expect, it, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {device, SECRET} from './notificationDevice.mjs'

/** Of a push, and of a picture that it waits for: then Chrome ends the service worker, or shows it without. */
const GIVES_UP_MS = 90_000
const encrypted = id => ({roomId: SECRET, eventId: `$${id}`, event: {type: 'm.room.encrypted', content: {algorithm: 'm.megolm.v1.aes-sha2', session_id: id, ciphertext: 'x'}}})
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

/** A phone to which pushes come, each when it's its turn. `keys` says after how many milliseconds a message's key is there, null for never. */
const phoneWith = ({keys, isOpen, ...over}) => {
  const phone = device({
    windows: isOpen ? [{visibilityState: 'hidden', focused: false}] : [],
    decryptMessage: async (_, say) => void say('no key'),
    fetchKey: async ({sessionId}) => {
      const ms = keys[sessionId]
      await pause(ms ?? 500)
      return {ms: 0, isRenewed: false, ...(ms === null ? {why: 'not there'} : {session: {type: 'm.room.message', content: {msgtype: 'm.text', body: `<${sessionId}>`}}})}
    }, ...over,
  })
  let ended = Promise.withResolvers()
  let queue = Promise.resolve()
  /** Those whose push was over without the service worker being ended. */
  const handled = []
  const end = () => {
    phone.start()
    ended.resolve('ended')
    ended = Promise.withResolvers()
  }
  const deliver = id => {
    queue = queue.then(async () => {
      const how = await Promise.race([phone.push(encrypted(id)).then(() => 'over'), ended.promise, pause(GIVES_UP_MS).then(() => 'too long')])
      if (how === 'over') handled.push(id)
      if (how === 'too long') end()
    })
  }
  return {phone, handled, deliver, end, lines: () => phone.now(SECRET)?.[1].split('\n') ?? []}
}

const messages = fc.array(fc.record({at: fc.oneof(fc.nat(60_000), fc.nat(3000)), key: fc.oneof(fc.constant(null), fc.nat(3000), fc.nat(24_000))}), {minLength: 2, maxLength: 5})
const ends = fc.array(fc.oneof(fc.nat(70_000), fc.nat(5000)), {minLength: 1, maxLength: 3})
/** How long the browser takes for each thing that it's asked. */
const taking = (...ms) => fc.array(fc.constantFrom(0, 0, ...ms), {minLength: 1, maxLength: 6})

const play = async ({messages, ends = [], isOpen, delays}) => {
  vi.useFakeTimers({now: 1_000_000})
  try {
    let taken = 0
    const slowly = () => pause(delays[taken++ % delays.length])
    let answered = Promise.resolve()
    /** Chrome answers in the order in which they were there. How long each takes to get there is another matter: that depends on its pictures. */
    const after = () => (answered = answered.then(slowly))
    const keys = Object.fromEntries(messages.map(({key}, i) => [`m${i}`, key]))
    const {phone, handled, deliver, end, lines} = phoneWith({keys, isOpen, slowly, before: slowly, after})
    messages.forEach(({at}, i) => setTimeout(deliver, at, `m${i}`))
    ends.forEach(at => setTimeout(end, at))
    await vi.advanceTimersByTimeAsync(300_000)

    const {ids: known = [], had, lines: said = []} = [...phone.shown.values()][0]?.data ?? {}
    const ids = known.filter(id => id !== undefined)
    expect(ids).toEqual(expect.arrayContaining(handled.map(id => `$${id}`)))
    expect(new Set(ids).size, 'each once').toBe(ids.length)
    expect(had ?? 0).toBe(ids.length)
    const texts = said.flatMap(({text}) => text ?? [])
    expect(said.reduce((sum, {count = 1}) => sum + count, 0)).toBe(ids.length)
    expect(texts.every(text => ids.includes(`$${text.slice(1, -1)}`))).toBe(true)
    expect(lines().filter(line => line.includes('<'))).toHaveLength(texts.length)
    const sounds = phone.history.filter(({silent}) => !silent).map(({data}) => data.sounded).toSorted((one, other) => one - other)
    expect(sounds.every((at, i) => !i || at - sounds[i - 1] >= 60_000), `sounds at ${sounds}`).toBe(true)
    return {handled, texts: texts.toSorted(), readable: Object.keys(keys).filter(id => keys[id] !== null).map(id => `<${id}>`).toSorted()}
  } finally {
    vi.useRealTimers()
  }
}

fuzz('a notification has every message in the end, with its text if there is one, however long the browser takes', 300, fc.asyncProperty(messages, fc.boolean(), taking(5, 300, 2500, 9000), async (messages, isOpen, delays) => {
  const {handled, texts, readable} = await play({messages, isOpen, delays})
  expect(handled).toHaveLength(messages.length)
  // Beside an open achat it may not get one in time (missing-text.test.mjs).
  if (!isOpen) expect(texts).toEqual(readable)
}))

// Not both at once: if it's ended right after a slow one has got over a newer one, nobody is left to put that right.
fuzz('it has every message whose push was over, also if the browser ends the service worker', 300, fc.asyncProperty(messages, ends, fc.boolean(), taking(5, 100, 300), async (messages, ends, isOpen, delays) => {
  await play({messages, ends, isOpen, delays})
}))

it('has all of four quick messages at once, also without any network', async () => {
  vi.useFakeTimers({now: 1_000_000})
  try {
    const {handled, deliver, lines} = phoneWith({keys: {one: null, two: null, three: null, four: null}, network: () => pause(GIVES_UP_MS)})
    for (const id of ['one', 'two', 'three', 'four']) deliver(id)
    await vi.advanceTimersByTimeAsync(5000)
    expect(handled).toEqual(['one', 'two', 'three', 'four'])
    expect(lines()).toEqual(['4 new messages from Bob'])
  } finally {
    vi.useRealTimers()
  }
})

it('corrects the number of the newest one, also while an older one that came late has got over it', async () => {
  vi.useFakeTimers({now: 1_000_000})
  try {
    let shows = 0
    const isSecond = () => shows === 2
    // The second takes three seconds to be there, so the third doesn't wait for it. The browser's answer about it takes another one.
    const phone = device({decryptMessage: async ({content}) => ({type: 'm.room.message', content: {msgtype: 'm.text', body: `<${content.session_id}>`}}),
      before: () => (++shows, isSecond() ? pause(3000) : undefined), after: () => (phone.shown.get(`${SECRET} room`).data.arrived === '$m2' ? pause(1000) : undefined)})
    for (const id of ['m1', 'm2', 'm3']) void phone.push(encrypted(id))
    await vi.advanceTimersByTimeAsync(2500)
    expect(phone.now(SECRET)).toEqual(['Plans (3)', 'Bob: <m1>\n\u200E \u200E \u200E \u200E <m2>\n\u200E \u200E \u200E \u200E <m3>'])
    await vi.advanceTimersByTimeAsync(700)
    expect(phone.now(SECRET)[0], 'the late one').toBe('Plans (2)')
    void phone.tell(SECRET, ['$m1', '$m2', '$m3'], 1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(phone.now(SECRET)).toEqual(['Plans', 'Bob: <m3>'])
  } finally {
    vi.useRealTimers()
  }
})

it('puts the newest one back in its place also if it can’t be read just then whether it still may be there', async () => {
  vi.useFakeTimers({now: 1_000_000})
  try {
    let shows = 0
    const phone = device({decryptMessage: async ({content}) => ({type: 'm.room.message', content: {msgtype: 'm.text', body: `<${content.session_id}>`}}),
      before: async () => {
        if (++shows !== 2) return
        await pause(5000)
        phone.breakAt('/show')
      }})
    for (const id of ['m1', 'm2', 'm3']) void phone.push(encrypted(id))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(phone.now(SECRET)?.[0]).toBe('Plans (3)')
  } finally {
    vi.useRealTimers()
  }
})

it('puts a text into the newest one, not into an older one that has just got over it', () =>
  play({messages: [{at: 0, key: 0}, {at: 9552, key: 0}], isOpen: false, delays: [0, 9000, 300]}).then(({texts, readable}) => expect(texts).toEqual(readable)))

/** `slow` says how long the browser takes for each notification that it's given, in turn, and `answers` how long it's silent after one of them was there. */
const slowPhone = ({slow, answers = 0, ...over}) => {
  let shows = 0
  return device({
    decryptMessage: async ({content}) => ({type: 'm.room.message', content: {msgtype: 'm.text', body: `<${content.session_id}>`}}),
    before: () => pause(slow[shows++] ?? 0), after: () => pause(answers), ...over,
  })
}

it.each([
  ['somebody signs out', phone => phone.signOut()], ['somebody chooses to see nothing', phone => phone.choose('nothing')],
  ['an extension says to show nothing of that chat', phone => {
    phone.kept['/rooms'][SECRET].look = {show: 'nothing'}
    phone.shown.clear()
  }],
])('brings no text back once %s, however late one is there', async (_, act) => {
  vi.useFakeTimers({now: 1_000_000})
  try {
    for (const at of [2500, 3005, 3050]) { // before the late one is there, while that's put right, and after
      const phone = slowPhone({slow: [3000, 0, 100]})
      for (const id of ['one', 'two']) void phone.push(encrypted(id))
      await vi.advanceTimersByTimeAsync(at)
      act(phone)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(JSON.stringify([...phone.shown.values()]), `after ${at} ms`).not.toMatch(/<|Bob|Plans/)
      if (at < 3000) expect(phone.history.filter(({data}) => data.arrived === '$two'), 'not even for a moment').toHaveLength(1)
    }
  } finally {
    vi.useRealTimers()
  }
})

it('leaves none behind while achat is on the screen, however late one is there', async () => {
  vi.useFakeTimers({now: 1_000_000})
  try {
    const phone = slowPhone({isChromium: false, slow: [3000, 0, 100], windows: [{visibilityState: 'visible', focused: true, open: [{roomId: SECRET, threadId: null}]}]})
    for (const id of ['one', 'two']) void phone.push(encrypted(id))
    await vi.advanceTimersByTimeAsync(10_000)
    expect([...phone.shown.keys()]).toEqual([])
    expect(phone.history.map(({data}) => data.arrived), 'none is repeated').toEqual(['$two', '$one'])
  } finally {
    vi.useRealTimers()
  }
})

it.each([['by itself', []], ['with the next message', [['three', 69_700]]]])('makes no second sound because an older one has just got over the one that made it, %s', async (_, more) => {
  vi.useFakeTimers({now: 1_000_000})
  try {
    // The first one's text takes from 19 to 69 seconds to be there, and the browser's answer one more. The second message sounds at 63.
    const phone = slowPhone({slow: [0, 50_000], answers: 1000, decryptMessage: async (_, say) => void say('no key'),
      fetchKey: async () => {
        await pause(19_000)
        return {ms: 0, isRenewed: false, session: {type: 'm.room.message', content: {msgtype: 'm.text', body: '<text>'}}}
      }})
    ;[['one', 0], ['two', 61_000], ...more].forEach(([id, at]) => setTimeout(() => void phone.push(encrypted(id)), at))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(phone.history.filter(({silent}) => !silent).map(({data}) => data.arrived)).toEqual(['$one', '$two'])
    expect(phone.now(SECRET)[0]).toBe(`Plans (${2 + more.length})`)
  } finally {
    vi.useRealTimers()
  }
})
