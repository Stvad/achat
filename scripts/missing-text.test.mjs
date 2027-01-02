// @vitest-environment node
// What the service worker notes when a notification comes without the text of its message (public/sw/texts.js).
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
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
const after = (looks, result = message) => async (_, say) => (looks-- > 0 ? void say('no key') : result)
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
  const phone = device({isQuiet: false, windows: [{...background, lifecycleState: 'frozen'}], decryptMessage: after(12)})
  await phone.push(encrypted, 1000)
  expect(phone.now(SECRET)[1]).toBe('New message from Bob')
  const {later, ...note} = last(phone)
  expect(note).toEqual({at: 1000, agent: 'Browser/1', why: 'no key', looked: 0, ms: 1000, windows: [{visible: false, focused: false, frozen: true}]})
  expect(later, 'not known yet').toBeUndefined()
  await vi.advanceTimersByTimeAsync(1000)
  expect(last(phone).later).toBeGreaterThan(1000)
  expect(last(phone).later).toBeLessThanOrEqual(2000)
  expect(phone.kept['/texts'].notes).toHaveLength(1)
  expect(phone.now(SECRET)[1], 'the notification stays').toBe('New message from Bob')
})

describe('a key that achat gets itself while it’s closed', () => {
  const opened = {session: message, why: undefined, ms: 900, isRenewed: true}
  const fetchKey = (result, ms = 900) => vi.fn(() => new Promise(resolve => setTimeout(resolve, ms, result)))
  const nothing = saying(undefined, 'no key')
  const closed = (over = {}) => device({isQuiet: true, decryptMessage: nothing, fetchKey: fetchKey(opened), ...over})
  /** With achat open in the background. */
  const asleep = (over = {}) => closed({windows: [background], ...over})
  const [NEW, SAID] = ['New message from Bob', 'Bob: Dinner at 7?']

  it('puts the text into the notification that’s there, without a sound', async () => {
    vi.setSystemTime(100_000)
    const phone = closed()
    await phone.push(encrypted)
    expect(phone.now(SECRET)[1]).toBe(NEW)
    await vi.advanceTimersByTimeAsync(1500)
    expect(phone.now(SECRET)[1]).toBe(SAID)
    expect(phone.history.map(({silent, renotify}) => ({silent, renotify}))).toEqual([{silent: false, renotify: true}, {silent: true, renotify: false}])
    expect(phone.history[1].actions).toEqual(phone.history[0].actions)
    expect(phone.self.fetchKey).toHaveBeenCalledWith({roomId: SECRET, sessionId: 'the key', sender: '@bob:x', onlyCertain: false, canWait: true, besideEngine: false})
    expect(last(phone)).toMatchObject({why: 'no key', later: 900, isFilled: true, fetched: {ms: 900, isRenewed: true}})
    expect(phone.kept['/texts']).toMatchObject({shown: 0, filled: 1})
    expect(JSON.stringify(phone.kept['/texts'])).not.toMatch(/Dinner|Bob|the key/)
  })

  it('puts it in on a computer, too, where Chromium forgets a notification that somebody asks for while it’s being shown', async () => {
    const computer = closed({computer: {display: () => new Promise(resolve => setTimeout(resolve, 20))}})
    const pushed = computer.push(encrypted)
    await vi.advanceTimersByTimeAsync(10)
    await computer.self.registration.getNotifications()
    await vi.advanceTimersByTimeAsync(1500)
    await pushed
    expect(computer.screen.get(`${SECRET} room`).body).toBe(SAID)
    expect(last(computer)).toMatchObject({isFilled: true})
  })

  it('puts in no text that isn’t surely certain once the person has chosen that meanwhile', async () => {
    const [phone, before] = [closed(), closed()]
    before.kept['/show'] = {show: 'message', onlyCertain: true}
    await Promise.all([phone.push(encrypted), before.push(encrypted)])
    phone.kept['/show'] = {show: 'message', onlyCertain: true}
    await vi.advanceTimersByTimeAsync(1500)
    expect([phone, before].map(one => one.now(SECRET)[1])).toEqual([NEW, SAID])
  })

  it('leaves the address that a tap opens', async () => {
    const phone = closed({opensAddress: true})
    await phone.push(encrypted)
    await vi.advanceTimersByTimeAsync(1500)
    expect(phone.now(SECRET)[1]).toBe(SAID)
    expect(phone.history[0].navigate).toBeTruthy()
    expect(phone.history[1].navigate).toBe(phone.history[0].navigate)
  })

  it('waits for it where a notification can’t change, but not for long', async () => {
    const phone = closed({isQuiet: false})
    await phone.push(encrypted, 1000)
    expect(phone.history.map(({body}) => body)).toEqual([SAID])
    expect(last(phone)).toMatchObject({isFilled: true, fetched: {ms: 900}})
    expect(phone.kept['/texts']).toMatchObject({shown: 0, filled: 1})
    const slow = closed({isQuiet: false, fetchKey: fetchKey(opened, 5000)})
    await slow.push(encrypted, 3000)
    expect(slow.now(SECRET)[1]).toBe(NEW)
    await vi.advanceTimersByTimeAsync(5000)
    expect(slow.history, 'it would be shown to everyone again').toHaveLength(1)
    expect(last(slow)).toMatchObject({later: 5000, fetched: {ms: 900}})
    expect(last(slow)).not.toHaveProperty('isFilled')
  })

  it('stays as it is if there’s no key, and says why', async () => {
    const phone = closed({fetchKey: fetchKey({why: 'not renewed', ms: 900, isRenewed: false})})
    await phone.push(encrypted)
    await vi.advanceTimersByTimeAsync(2000)
    expect(phone.history).toHaveLength(1)
    expect(last(phone)).toMatchObject({why: 'no key', fetched: {why: 'not renewed', ms: 900}})
    expect(last(phone)).not.toHaveProperty('later')
  })

  it('gets it also while achat is open, if that doesn’t get it in three seconds, because it may be asleep', async () => {
    const phone = asleep()
    await phone.push(encrypted, 1000)
    await vi.advanceTimersByTimeAsync(1900)
    expect(phone.self.fetchKey).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    expect(phone.now(SECRET)[1]).toBe(SAID)
    expect(phone.self.fetchKey).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({besideEngine: true}))
    expect(last(phone)).toMatchObject({why: 'no key', isFilled: true, fetched: {ms: 900, isRenewed: true}})
  })

  it.each([['only seems to be on the screen', {pretends: true}], ['nobody is in front of', {isLeft: true}]])('gets it also beside an achat that %s', async (_, over) => {
    const phone = closed({windows: [{...background, id: 'page', visibilityState: 'visible', ...over}], fetchKey: fetchKey(opened, 1)})
    await phone.push(encrypted, 10_000)
    expect(phone.history.at(-1).body).toBe(SAID)
  })

  it('goes on looking for what the open achat gets, when it has found nothing itself', async () => {
    const phone = asleep({decryptMessage: after(20), fetchKey: fetchKey({why: 'achat is open', ms: 5, isRenewed: false}, 5)})
    await phone.push(encrypted, 1000)
    await vi.advanceTimersByTimeAsync(9000)
    expect(phone.now(SECRET)[1]).toBe(SAID)
    expect(last(phone)).toMatchObject({isFilled: true, fetched: {why: 'achat is open'}})
    const never = asleep({fetchKey: fetchKey({why: 'not there', ms: 5, isRenewed: false}, 5)})
    await never.push(encrypted, 1000)
    await vi.advanceTimersByTimeAsync(12_000)
    expect(last(never)).toMatchObject({later: null, fetched: {why: 'not there'}})
  })

  it('goes on looking for what the open achat gets while the server takes its time', async () => {
    const phone = asleep({decryptMessage: after(17), fetchKey: fetchKey({why: 'too slow', ms: 20_000, isRenewed: false}, 20_000)})
    await phone.push(encrypted, 1000)
    await vi.advanceTimersByTimeAsync(7000)
    expect(phone.now(SECRET)[1]).toBe(SAID)
  })

  it('leaves it alone while achat is open, where a notification can’t change, or once somebody has signed out or is back', async () => {
    for (const [over, act] of [[{isQuiet: false}, () => {}], [{}, phone => phone.signOut()], [{}, (_, windows) => { windows[0] = {...background, visibilityState: 'visible'} }]]) {
      const windows = [background]
      const phone = asleep({windows, ...over})
      await phone.push(encrypted, 1000)
      act(phone, windows)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(phone.self.fetchKey).not.toHaveBeenCalled()
    }
  })

  it('leaves it alone if the key is here, or if the person wants no texts', async () => {
    for (const over of [{decryptMessage: saying(null, 'not sure')}, {show: 'name'}, {decryptMessage: async () => ({type: 'org.example.poll', content: {}})}]) {
      const phone = closed(over)
      await phone.push(encrypted, 1000)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(phone.self.fetchKey, JSON.stringify(over)).not.toHaveBeenCalled()
    }
  })

  it('looks once more on this device, where an achat that has opened meanwhile has put it', async () => {
    const phone = closed({decryptMessage: after(1), fetchKey: fetchKey({why: 'achat is open', ms: 5, isRenewed: false})})
    await phone.push(encrypted)
    await vi.advanceTimersByTimeAsync(2000)
    expect(phone.now(SECRET)[1]).toBe(SAID)
  })

  it('brings no notification back that was read, dismissed or taken down', async () => {
    const phone = closed()
    await phone.push(encrypted)
    phone.shown.clear()
    await vi.advanceTimersByTimeAsync(2000)
    expect(phone.shown.size).toBe(0)
    expect(last(phone).isFilled).toBe(false)
  })

  it.each([['signs out', phone => phone.signOut()], ['chooses to see less', phone => { phone.kept['/show'] = {show: 'name'} }]])('shows no text once somebody %s', async (_, act) => {
    const phone = closed()
    await phone.push(encrypted)
    act(phone)
    await vi.advanceTimersByTimeAsync(2000)
    expect(phone.history.some(({body}) => body.includes('Dinner'))).toBe(false)
  })

  const failOnce = ({self}) => void vi.spyOn(self.keptForNotifications, 'known').mockRejectedValueOnce(new Error('The browser gave up.'))

  it('puts the text in also if the storage fails for a moment just then', async () => {
    const phone = closed({fetchKey: fetchKey(opened, 1)})
    await phone.push(encrypted, 200)
    expect(phone.now(SECRET)[1]).toBe(NEW)
    failOnce(phone)
    await vi.advanceTimersByTimeAsync(5000)
    expect(phone.now(SECRET)[1]).toBe(SAID)
  })

  it('puts in the text that an open achat gets, and notes it all, also if the storage was slow to wake up', async () => {
    const phone = asleep({wakesAfter: 700, decryptMessage: after(20), fetchKey: () => new Promise(() => {})})
    await phone.push({...encrypted, sentAt: 1}, 15_000)
    expect(phone.now(SECRET)[1]).toBe(SAID)
    expect([last(phone), phone.kept['/pushes'].length]).toEqual([expect.objectContaining({why: 'no key', isFilled: true}), 1])
  })

  it('goes on looking for what an open achat gets if the storage fails for a moment', async () => {
    const phone = asleep({decryptMessage: after(20), fetchKey: () => new Promise(() => {})})
    await phone.push(encrypted, 1400)
    expect(phone.now(SECRET)[1]).toBe(NEW)
    failOnce(phone)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(phone.now(SECRET)[1]).toBe(SAID)
  })

  it('gets the text from an open achat also if the browser is slow to say that it’s open', async () => {
    const phone = asleep({decryptMessage: after(6), fetchKey: () => new Promise(() => {})})
    phone.self.clients.matchAll = async () => {
      await new Promise(resolve => setTimeout(resolve, 900))
      return [background]
    }
    await phone.push(encrypted, 15_000)
    expect(phone.history.at(-1).body).toContain('Dinner at 7?')
  })

  it('waits anew where a notification can’t change once the clock was set back', async () => {
    const phone = closed({isQuiet: false, fetchKey: fetchKey(opened, 60_000)})
    await phone.push(encrypted, 5000)
    expect(phone.now(SECRET)[1]).toBe(NEW)
    vi.setSystemTime(Date.now() - 3_600_000)
    phone.self.fetchKey = fetchKey(opened, 500)
    await phone.push(encrypted, 5000)
    expect(phone.now(SECRET)[1]).toContain('Dinner at 7?')
  })

  it.each([['refuses', () => Promise.reject(new TypeError('Not a number'))], ['never answers about', () => new Promise(() => {})]])('puts the text in also if the browser %s the number on the icon', async (_, badge) => {
    const phone = closed()
    phone.self.navigator.setAppBadge = badge
    await phone.push(encrypted, 5000)
    expect(phone.now(SECRET)[1]).toBe(SAID)
  })

  it('waits no longer where a notification can’t change if the clock is set back meanwhile', async () => {
    const phone = closed({isQuiet: false, fetchKey: () => new Promise(() => {})})
    const first = phone.push(encrypted)
    await vi.advanceTimersByTimeAsync(1000)
    vi.setSystemTime(Date.now() - 60_000)
    await vi.advanceTimersByTimeAsync(3000)
    await first
    expect(phone.history).toHaveLength(1)
    await phone.push(encrypted, 3000)
    expect(phone.history).toHaveLength(2)
  })

  it('leaves the text there if it can’t be read afterwards whether it still may be', async () => {
    let shown = 0
    const phone = closed({before: async () => { if (++shown === 2) phone.breakAt('/show') }})
    await phone.push(encrypted)
    await vi.advanceTimersByTimeAsync(2000)
    expect(phone.shown.size).toBe(1)
    expect(phone.history.at(-1).body).toContain('Dinner')
    Object.defineProperty(phone.kept, '/show', {value: {show: 'name'}, configurable: true})
    await vi.advanceTimersByTimeAsync(5000)
    expect(phone.shown.size, 'once it can, and it’s less').toBe(0)
  })

  it('fills in the right one of several, whatever came meanwhile', async () => {
    let calls = 0
    const phone = closed({fetchKey: vi.fn(() => {
      const n = ++calls
      return new Promise(resolve => setTimeout(resolve, 4000 - n * 1000, n === 3 ? {why: 'not there', ms: 1, isRenewed: false} : {...opened, session: {type: 'm.room.message', content: {msgtype: 'm.text', body: `Number ${n}`}}}))
    })})
    for (let i = 0; i < 3; i++) await phone.push(encrypted)
    expect(phone.now(SECRET)).toEqual(['Plans (3)', '3 new messages from Bob'])
    await vi.advanceTimersByTimeAsync(2300)
    expect(phone.now(SECRET)).toEqual(['Plans (3)', 'New message from Bob\nBob: Number 2\n\u200E \u200E \u200E \u200E New message'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(phone.now(SECRET)).toEqual(['Plans (3)', 'Bob: Number 1\n\u200E \u200E \u200E \u200E Number 2\n\u200E \u200E \u200E \u200E New message'])
  })

  it('holds up nobody else’s message, because a browser delivers the next push only after this one', async () => {
    const plain = event({msgtype: 'm.text', body: 'Hi'})
    const hangs = () => new Promise(() => {})
    const all = [encrypted, encrypted, encrypted, plain]
    expect(await closed({fetchKey: hangs}).pushInSeries(all, 60_000)).toEqual([0, 0, 0, 0])
    const [asleep] = [closed({windows: [background]})]
    expect(await asleep.pushInSeries(all, 60_000), 'as long as an open achat may get the key').toEqual([1000, 2000, 3000, 3000])
    expect(await closed({isQuiet: false, fetchKey: hangs}).pushInSeries(all, 60_000), 'where it can’t change, all share one wait').toEqual([2000, 2000, 2000, 2000])
  })

  it('counts only what it has waited, where a notification can’t change', async () => {
    let [ms, why] = [0, 'not there']
    const phone = closed({isQuiet: false, fetchKey: vi.fn(() => new Promise(resolve => setTimeout(resolve, ms, why ? {why, ms, isRenewed: false} : opened)))})
    await phone.push(encrypted, 100)
    expect(phone.now(SECRET)[1]).toBe(NEW)
    ;[ms, why] = [700, undefined]
    for (let i = 0; i < 2; i++) {
      await phone.push(encrypted, 5000)
      expect(phone.history.at(-1).body).toMatch(/Dinner at 7\?$/)
    }
    await phone.push(encrypted, 5000)
    expect(phone.history.at(-1).body, 'only 600 ms are left').toMatch(/New message$/)
    await vi.advanceTimersByTimeAsync(60_000)
    await phone.push(encrypted, 5000)
    expect(phone.history.at(-1).body, 'a minute later').toMatch(/Dinner at 7\?$/)
  })

  it('keeps the order of what comes together while the first waits', async () => {
    for (const reads of [0, 20, 900]) {
      const decryptMessage = async (_, say) => {
        await new Promise(resolve => setTimeout(resolve, reads))
        say('no key')
      }
      const phone = closed({isQuiet: false, decryptMessage, fetchKey: () => new Promise(() => {})})
      const first = phone.push({...encrypted, sender: {id: '@ann:x', name: 'Ann'}})
      await phone.push(event({msgtype: 'm.text', body: 'Hi'}), 10_000)
      await first
      expect(phone.history.map(({data}) => data.roomId), `${reads} ms`).toEqual([SECRET, GROUP])
    }
  })

  it('says why, also if the browser refuses the changed notification or never answers', async () => {
    for (const fails of [async () => { throw new Error('no') }, () => new Promise(() => {})]) {
      let shows = 0
      const phone = closed({before: async () => (++shows === 2 ? fails() : undefined)})
      await phone.push(encrypted)
      await vi.advanceTimersByTimeAsync(40_000)
      expect(last(phone)).toMatchObject({why: 'no key', isFilled: false, fetched: {ms: 900}})
    }
  })

  it('puts several texts in at once, not one change after the other', async () => {
    let n = 0
    const phone = closed({fetchKey: vi.fn(() => {
      const session = {type: 'm.room.message', content: {msgtype: 'm.text', body: `Number ${++n}`}}
      return new Promise(resolve => setTimeout(resolve, 900 + n * 5, {...opened, session}))
    })})
    await Promise.all(Array.from({length: 5}, () => phone.push(encrypted)))
    await vi.advanceTimersByTimeAsync(3000)
    expect(phone.now(SECRET)[1].split('\n')).toHaveLength(5)
    expect(phone.now(SECRET)[1]).not.toContain('New message')
    expect(phone.history).toHaveLength(6)
    expect(phone.kept['/texts'].filled).toBe(5)
  })

  it('says that one mentions this person', async () => {
    const phone = closed({fetchKey: fetchKey({...opened, session: {...message, content: {...message.content, 'm.mentions': {user_ids: ['@me:x']}}}})})
    await phone.push(encrypted)
    await vi.advanceTimersByTimeAsync(2000)
    expect(phone.now(SECRET)[1]).toBe(`You were mentioned\n${SAID}`)
  })
})

it('also puts in the text when an open achat gets the key a little late', async () => {
  const phone = device({isQuiet: true, windows: [background], decryptMessage: after(12)})
  await phone.push(encrypted, 1000)
  await vi.advanceTimersByTimeAsync(2000)
  expect(phone.now(SECRET)[1]).toBe('Bob: Dinner at 7?')
  expect(last(phone).isFilled).toBe(true)
})

it('puts in the text also when somebody leaves achat before the notification is there, and shows and notes none while the chat is open', async () => {
  for (const leaves of [true, false]) {
    const windows = [{visibilityState: 'visible', focused: true, open: [{roomId: SECRET, threadId: null}]}]
    const phone = device({isQuiet: true, windows, decryptMessage: after(12)})
    if (leaves) setTimeout(() => { windows[0] = background }, 500)
    await phone.push(encrypted, 1100)
    expect(phone.shown.size).toBe(leaves ? 1 : 0)
    await vi.advanceTimersByTimeAsync(2000)
    expect([phone.now(SECRET)?.[1], last(phone)?.isFilled, phone.history.length]).toEqual(leaves ? ['Bob: Dinner at 7?', true, 2] : [undefined, undefined, 0])
  }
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
  await closed.push(encrypted, 3000)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(last(closed), 'it looked only once').not.toHaveProperty('later')
  const locked = device({isQuiet: true, decryptMessage: async (_, say) => {
    await new Promise(resolve => setTimeout(resolve, 1300))
    say('no key')
  }})
  await locked.push(encrypted, 1000)
  expect(last(locked).why).toBe('slow')
  await vi.advanceTimersByTimeAsync(3000)
  expect(last(locked), 'the real reason, once it’s known').toMatchObject({why: 'no key', looked: 1300})
  const poll = device({windows: [background], decryptMessage: after(12, {type: 'org.example.poll', content: {}})})
  await poll.push(encrypted, 1000)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(last(poll).later, 'there’s never a text').toBeNull()
})

it('says so when reading it took too long', async () => {
  const phone = device({isQuiet: true, decryptMessage: () => new Promise(resolve => setTimeout(resolve, 1400, message))})
  await phone.push(encrypted, 1000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(last(phone)).toMatchObject({why: 'slow', ms: 1000, later: 1400, isFilled: true})
  expect(phone.now(SECRET)[1]).toBe('Bob: Dinner at 7?')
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
