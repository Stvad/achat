import {describe, expect, it, onTestFinished, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine, item, refusal} from './engine.testing'
import {toMessage} from './message'
import {createReplies} from './replies'

const reply = item('a', {in_reply_to: {event_id: '$q'}})
/** An event that isn't shown by itself, as the engine passes it on. */
const hidden = (event_type: string, content: object, over: object = {}) => ({type: 'timeline_aggregations', subscription: 1, items: [item('h', {content: {kind: 'hidden_event', event_type, content, ...over}})]})
const edits = (id: unknown) => hidden('m.room.message', {'m.relates_to': {rel_type: 'm.replace', event_id: id}})
const setUp = ({source = {sender: '@b:x', content: {body: 'coming?'}} as object, encrypted = true, state = 'Verified' as unknown, encryptedRoom = true, others = [] as object[], answer = reply, eventSource = null as ((asked: {event_id: string}) => Promise<object>) | null, isLoaded = (): boolean => false} = {}) => {
  eventSource ??= vi.fn(async () => ({source: JSON.stringify(source), encrypted, encryption: encrypted ? JSON.stringify({verification_state_now: state}) : null}))
  const people = [{user_id: '@b:x', display_name: 'Bea'}, ...others]
  const {engine, emit} = fakeEngine({timeline: {eventSource}, members: {list: async () => people}})
  const {api, quoteIn, linkedIn, quote: byId, lookAgain} = createReplies({engine, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore, {isEncrypted: () => encryptedRoom, isLoaded: () => isLoaded(), read: (roomId, item) => toMessage(item, roomId, '@me:x')})
  const quote = (loaded: ReturnType<typeof item>[] = [], roomId = '!r:x') => quoteIn(roomId, answer, new Map(loaded.map(i => [i.event_id, i])))
  const linked = (roomId = '!r:x') => linkedIn(roomId, answer, new Map())
  return {byId: (id = '$q') => byId('!r:x', id, new Map()), lookAgain: (...ids: string[]) => lookAgain('!r:x', ids), quote, linked, loadIds: (ids: string[]) => api.load({roomId: '!r:x', replyTo: null, linked: ids.map(id => byId('!r:x', id, new Map()))} as never), loadLinked: () => api.load({roomId: '!r:x', replyTo: null, linked: linked()} as never), emit, eventSource, load: () => api.load({roomId: '!r:x', replyTo: quote(), linked: linked()} as never)}
}

it('quotes a loaded original as it is now, with its own warning', () => {
  const {quote} = setUp()
  const original = (over: object) => [item('q', {content: {kind: 'message', msgtype: 'text', body: 'coming?'}, ...over})]
  expect(quote(original({}))).toEqual({id: '$q', state: 'known', senderName: 'Bea', text: 'coming?', picture: null, trustIssue: null})
  expect(quote(original({shield: {code: 'sent_in_clear', critical: true}}))?.trustIssue?.level).toBe('warning')
  expect(quote(original({content: {kind: 'redacted'}}))).toMatchObject({state: 'gone', text: ''})
})

it('says nothing about an original until it has been looked up', async () => {
  const {quote, load} = setUp()
  expect(quote()).toMatchObject({state: 'unknown', senderName: null, text: ''})
  await load()
  expect(quote()).toEqual({id: '$q', state: 'known', senderName: 'Bea', text: 'coming?', picture: null, trustIssue: null})
  expect(quote([], '!other:x')?.state, 'nothing from one room may show up in another').toBe('unknown')
})

it.each([
  ['wasn’t encrypted', {encrypted: false}, 'Not encrypted'],
  ['came from a device its sender hasn’t signed', {state: {Unverified: 'UnsignedDevice'}}, 'Sent from a device its owner hasn’t verified'],
  ['came from an unknown device', {state: {Unverified: {None: 'MissingDevice'}}}, 'Sent from an unknown or deleted device'],
  ['can’t be checked', {state: {Unverified: 'SomethingNew'}}, 'Couldn’t check who sent this'],
])('warns when an original that isn’t loaded %s', async (_, how, warning) => {
  const {quote, load} = setUp(how)
  await load()
  expect(quote()?.trustIssue).toEqual({text: warning, level: 'warning'})
})

it('says that an original isn’t there only if the Matrix server says so', async () => {
  for (const status of [403, 404] as const) {
    const {quote, load} = setUp({eventSource: async () => { throw refusal(status) }})
    await load()
    expect(quote()).toMatchObject({state: 'gone', text: ''})
    const inHotel = setUp({eventSource: async () => { throw refusal(status, null) }})
    await expect(inHotel.load()).rejects.toThrow()
    expect(inHotel.quote()?.state).toBe('unknown')
  }
})

it('has nothing to show for an edit that’s asked for by its id', async () => {
  const {byId, load} = setUp({source: {sender: '@b:x', content: {body: '* at 8', 'm.relates_to': {rel_type: 'm.replace', event_id: '$other'}}}})
  await load()
  expect(byId()).toMatchObject({state: 'gone', text: ''})
})

it('waits for the key of an original, and says that it isn’t there only without one', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const locked = {type: 'm.room.encrypted', sender: '@b:x', content: {algorithm: 'm.megolm.v1.aes-sha2'}}
  const at = async (opensAt: number) => {
    let asked = 0
    const {quote, load} = setUp({eventSource: async () => ({source: JSON.stringify(++asked < opensAt ? locked : {sender: '@b:x', content: {body: 'coming?'}}), encrypted: true, encryption: JSON.stringify({verification_state_now: 'Verified'})})})
    await load()
    const first = quote()?.state
    await vi.advanceTimersByTimeAsync(60_000)
    return [first, quote()?.text, quote()?.state, asked]
  }
  expect(await at(2)).toEqual(['unknown', 'coming?', 'known', 2])
  expect(await at(3)).toEqual(['unknown', 'coming?', 'known', 3])
  expect(await at(99)).toEqual(['unknown', '', 'gone', 3])
})

it('looks again only at what it has looked up and isn’t loaded', async () => {
  let isLoaded = false
  let words = 'at 7'
  const eventSource = vi.fn(async () => ({source: JSON.stringify({sender: '@b:x', content: {body: words}}), encrypted: true, encryption: JSON.stringify({verification_state_now: 'Verified'})}))
  const {byId, load, lookAgain} = setUp({eventSource, isLoaded: () => isLoaded})
  lookAgain('$q')
  expect(eventSource).not.toHaveBeenCalled()
  await load()
  words = 'at 8'
  lookAgain('$q', '$never')
  await vi.waitFor(() => expect(byId().text).toBe('at 8'))
  isLoaded = true
  lookAgain('$q')
  expect(eventSource).toHaveBeenCalledTimes(2)
})

it('warns about nothing in a room where nothing is encrypted', async () => {
  const {quote, load} = setUp({encrypted: false, encryptedRoom: false})
  await load()
  expect(quote()).toMatchObject({state: 'known', trustIssue: null})
})

it('doesn’t quote the coordinates of a place that isn’t loaded', async () => {
  const {quote, load} = setUp({source: {sender: '@b:x', content: {msgtype: 'm.location', body: 'Location was shared at geo:1,2'}}})
  await load()
  expect(quote()?.text).toBe('Location')
  const live = setUp({source: {type: 'org.matrix.msc3672.beacon_info', sender: '@b:x', content: {live: true}}})
  await live.load()
  expect(live.quote()).toMatchObject({state: 'known', text: 'Live location'})
})

it('leaves out what the original answered itself, and copes with deleted or odd ones', async () => {
  const inReply = setUp({source: {sender: '@b:x', content: {body: '> <@c:x> one\n> two\n\n> mine', 'm.relates_to': {'m.in_reply_to': {}}}}})
  await inReply.load()
  expect(inReply.quote()?.text).toBe('> mine')
  const emote = setUp({source: {sender: '@b:x', content: {body: '> * <@c:x> one\n\nwaves', 'm.relates_to': {'m.in_reply_to': {}}}}})
  await emote.load()
  expect(emote.quote()?.text).toBe('waves')
  const quoting = setUp({source: {sender: '@b:x', content: {body: '> to be\n\nwho said that?', 'm.relates_to': {'m.in_reply_to': {}}}}})
  await quoting.load()
  expect(quoting.quote()?.text).toBe('> to be who said that?')
  for (const content of [{}, null, {body: 3}]) {
    const odd = setUp({source: {sender: '@b:x', content}})
    await odd.load()
    expect(odd.quote()?.state).toBe('gone')
  }
})

it('says whose words they are when two people have one name', async () => {
  for (const display_name of ['Bea', ' bea\u200B']) {
    const {quote, load} = setUp({others: [{user_id: '@fake:x', display_name}]})
    await load()
    expect(quote()?.senderName).toBe('Bea (@b:x)')
  }
})

it('doesn’t ask again for what isn’t there, but does for what it had no key for', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const gone = vi.fn(async (): Promise<object> => { throw refusal(404) })
  const locked = vi.fn(async (): Promise<object> => ({source: JSON.stringify({type: 'm.room.encrypted', sender: '@b:x'}), encrypted: true, encryption: null}))
  for (const [eventSource, times] of [[gone, 0], [locked, 3]] as const) {
    const {byId, load, lookAgain} = setUp({eventSource})
    await load()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(byId().state).toBe('gone')
    for (const again of [load, () => lookAgain('$q')]) {
      eventSource.mockClear()
      await again()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(eventSource).toHaveBeenCalledTimes(times)
    }
  }
})

it('asks for a few at a time, and first for what was wanted last', async () => {
  const asked: string[] = []
  const answers: (() => void)[] = []
  const eventSource = ({event_id}: {event_id: string}) => new Promise<object>((_, reject) => {
    asked.push(event_id)
    answers.push(() => reject(refusal(404)))
  })
  const {loadIds, byId} = setUp({eventSource})
  const ids = Array.from({length: 9}, (_, i) => `$${i}`)
  const loading = loadIds(ids)
  await vi.waitFor(() => expect(asked).toEqual(['$0', '$1', '$2', '$3']))
  answers[0]()
  await vi.waitFor(() => expect(asked).toEqual(['$0', '$1', '$2', '$3', '$8']))
  for (let i = 1; i < ids.length; i++) {
    await vi.waitFor(() => expect(answers.length).toBeGreaterThan(i))
    answers[i]()
  }
  await loading
  expect(ids.map(id => byId(id).state)).toEqual(ids.map(() => 'gone'))
  void loadIds(['$x', '$y'])
  await vi.waitFor(() => expect(asked.slice(9), 'the places are free again').toEqual(['$x', '$y']))
})

it('looks again each time a quote is shown, because the original may have been deleted', async () => {
  const source: {sender: string; content: object} = {sender: '@b:x', content: {body: 'coming?'}}
  const {quote, load} = setUp({source})
  await load()
  source.content = {}
  await load()
  expect(quote()).toMatchObject({state: 'gone', text: ''})
})

describe('an original that isn’t loaded, once it’s shown', () => {
  const start = async ({editId, ...over}: {isLoaded?: () => boolean; editId?: string} = {}) => {
    const source: {sender: string; content: object; unsigned: object} = {sender: '@b:x', content: {body: 'at 7'}, unsigned: {'m.relations': {'m.replace': {event_id: editId}}}}
    const answers: (() => void)[] = []
    let holds = false
    const eventSource = vi.fn(async () => {
      const answer = {source: JSON.stringify(source), encrypted: false, encryption: null}
      if (holds) await new Promise<void>(resolve => answers.push(resolve))
      return answer
    })
    const all = setUp({eventSource, ...over})
    await all.load()
    return {...all, eventSource, source, hold: () => { holds = true }, letGo: () => { holds = false; answers.splice(0).forEach(answer => answer()) }}
  }

  it.each([
    ['edited', edits('$q')],
    ['deleted', hidden('m.room.redaction', {redacts: '$q'})],
    ['deleted, as older rooms say it', hidden('m.room.redaction', {}, {redacts: '$q'})],
    ['edited, and that’s deleted', hidden('m.room.redaction', {redacts: '$e'}), '$e'],
  ])('is looked up again when it’s %s', async (_, event, editId?: string) => {
    const {quote, emit, source} = await start({editId})
    source.content = {body: 'at 8'}
    emit(event)
    await vi.waitFor(() => expect(quote()?.text).toBe('at 8'))
  })

  it('isn’t for anything else', async () => {
    const {emit, eventSource} = await start()
    const asked = eventSource.mock.calls.length
    for (const event of [edits('$other'), edits(3), edits(null), hidden('m.room.message', {'m.relates_to': {rel_type: 'm.thread', event_id: '$q'}}), hidden('m.reaction', {'m.relates_to': null}), hidden('m.room.message', {redacts: '$q'})]) emit(event)
    await new Promise(resolve => setTimeout(resolve))
    expect(eventSource).toHaveBeenCalledTimes(asked)
  })

  it('is also while it’s loaded, because it may not stay that', async () => {
    let isLoaded = false
    const {quote, emit, source} = await start({isLoaded: () => isLoaded})
    isLoaded = true
    source.content = {}
    emit(hidden('m.room.redaction', {redacts: '$q'}))
    await vi.waitFor(() => expect(quote()?.state).toBe('gone'))
  })

  it('is once more after a failure, if it changed meanwhile', async () => {
    const answers = [Promise.withResolvers<object>(), Promise.withResolvers<object>()]
    const eventSource = vi.fn(() => answers[eventSource.mock.calls.length - 1].promise)
    const {quote, load, emit} = setUp({eventSource})
    const loading = load()
    await vi.waitFor(() => expect(eventSource).toHaveBeenCalled())
    emit(hidden('m.room.redaction', {redacts: '$q'}))
    answers[0].reject(new Error('offline'))
    answers[1].resolve({source: JSON.stringify({sender: '@b:x', content: {}}), encrypted: false, encryption: null})
    await expect(loading).rejects.toThrow('offline')
    await vi.waitFor(() => expect(quote()?.state).toBe('gone'))
  })

  it.each([
    ['it', '$q', 'gone'],
    ['its edit', '$e', 'unknown'],
  ])('shows no words of %s any more once that’s deleted, also if it can’t be looked up then', async (_, id, state) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {promise, resolve: letGo} = Promise.withResolvers<void>()
    // Each look-up asks for the message and its edit. The second still brings the old words, and the third fails.
    const eventSource = vi.fn(async () => {
      const nr = eventSource.mock.calls.length
      if (nr === 3) await promise
      if (nr > 4) throw new Error('offline')
      return {source: JSON.stringify({sender: '@b:x', content: {body: 'at 7'}, unsigned: {'m.relations': {'m.replace': {event_id: '$e'}}}}), encrypted: false, encryption: null}
    })
    const {quote, load, emit} = setUp({eventSource})
    await load()
    const loading = load()
    emit(hidden('m.room.redaction', {redacts: id}))
    expect(quote(), 'at once').toMatchObject({state, text: ''})
    letGo()
    await loading
    expect(quote(), 'whatever was asked before').toMatchObject({state, text: ''})
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    expect(quote()).toMatchObject({state, text: ''})
  })

  it.each([['that is being fetched for the first time', '$new'], ['a newer one is being fetched', '$old']])('shows no words of an edit that’s deleted while %s', async (_, deleted) => {
    const words: Record<string, string> = {$q: 'at 7', $old: 'at 8', $new: 'at 9'}
    const kept = deleted === '$old' ? ['$old'] : []
    let holding = Promise.resolve()
    const eventSource = vi.fn(async ({event_id: id}: {event_id: string}) => {
      const [body, latest] = [words[id], kept.at(-1)]
      const content = id === '$q' ? {body} : {'m.new_content': {body}, 'm.relates_to': {rel_type: 'm.replace', event_id: '$q'}}
      const unsigned = {'m.relations': id === '$q' && latest ? {'m.replace': {event_id: latest}} : {}}
      if (id === '$new') await holding
      return {source: JSON.stringify({type: 'm.room.message', event_id: id, sender: '@b:x', content, unsigned}), encrypted: false, encryption: null}
    })
    const {quote, load, emit} = setUp({eventSource})
    await load()
    const {promise, resolve} = Promise.withResolvers<void>()
    holding = promise
    kept.push('$new')
    emit(edits('$q'))
    await vi.waitFor(() => expect(eventSource).toHaveBeenCalledWith(expect.objectContaining({event_id: '$new'})))
    kept.splice(kept.indexOf(deleted), 1)
    emit(hidden('m.room.redaction', {redacts: deleted}))
    expect(quote()?.text, 'at once').toBe('')
    resolve()
    await vi.waitFor(() => expect(quote()?.text).toBe(deleted === '$new' ? 'at 7' : 'at 9'))
  })

  it('is asked for anew after a request that never ends', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const eventSource = vi.fn(async () => ({source: JSON.stringify({sender: '@b:x', content: {body: 'at 7'}}), encrypted: false, encryption: null})).mockReturnValueOnce(new Promise(() => {}))
    const {quote, load} = setUp({eventSource})
    const failing = expect(load()).rejects.toThrow('in time')
    await vi.advanceTimersByTimeAsync(30_000)
    await failing
    await load()
    expect(quote()?.text).toBe('at 7')
  })

  it('is looked up once for all that quote it, and again when it changes before the first answer', async () => {
    const answers = [Promise.withResolvers<object>(), Promise.withResolvers<object>()]
    const eventSource = vi.fn(() => answers[eventSource.mock.calls.length - 1].promise)
    const {quote, load, emit} = setUp({eventSource})
    const loading = Promise.all([load(), load()])
    await vi.waitFor(() => expect(eventSource).toHaveBeenCalled())
    emit(edits('$q'))
    answers.forEach(({resolve}, i) => resolve({source: JSON.stringify({sender: '@b:x', content: {body: `at ${7 + i}`}}), encrypted: false, encryption: null}))
    await loading
    await vi.waitFor(() => expect(quote()?.text).toBe('at 8'))
    expect(eventSource).toHaveBeenCalledTimes(2)
  })

  it('is once more when it changes during that, and not for each change', async () => {
    const {quote, load, emit, eventSource, source, hold, letGo} = await start()
    hold()
    const loading = load()
    await vi.waitFor(() => expect(eventSource).toHaveBeenCalledTimes(2))
    source.content = {body: 'at 9'}
    for (let i = 0; i < 5; i++) emit(edits('$q'))
    letGo()
    await loading
    await vi.waitFor(() => expect(quote()?.text).toBe('at 9'))
    expect(eventSource).toHaveBeenCalledTimes(3)
  })

  it('keeps what it says when that fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {quote, emit, eventSource} = await start()
    eventSource.mockRejectedValueOnce(new Error('offline'))
    emit(edits('$q'))
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    expect(quote()?.text).toBe('at 7')
  })
})

describe('the picture of a photo that’s quoted', () => {
  const [HIDDEN, BLUR] = ['page.codeberg.everypizza.msc4193.spoiler', 'LEHV6nWB2yk8pyo0adR*.7kCMdnj']
  const small = {v: 'v2', url: 'mxc://x/small', key: {k: 'small-key'}, iv: 'i', hashes: {sha256: 's'}}
  const full = {...small, url: 'mxc://x/full'}
  const info = {w: 400, h: 300, mimetype: 'image/png', size: 2_000_000, thumbnail_file: small, 'xyz.amorgan.blurhash': BLUR}
  const photo = (over: object = {}) => ({type: 'm.room.message', event_id: '$q', sender: '@b:x', content: {msgtype: 'm.image', body: 'lake.png', file: full, info, ...over}})
  const lookedUp = async (source: object, edit?: object) => {
    const verified = {encrypted: true, encryption: JSON.stringify({verification_state_now: 'Verified'})}
    const {quote, load} = setUp({eventSource: async ({event_id}) => ({source: JSON.stringify(event_id === '$q' ? source : edit), ...verified})})
    await load()
    return quote()
  }
  const loaded = (over: object) => {
    const {quote} = setUp()
    return quote([item('q', {content: {kind: 'image', filename: 'lake.png', caption: null, html: null, edited: false, source: 'mxc://x/full', mime: 'image/png', width: 400, height: 300, size: 2_000_000, blurhash: BLUR, thumbnail: null, spoiler: null, animated: null, ...over}})])
  }

  it('comes with the quote, whether the original is loaded or not', async () => {
    const content = {source: JSON.stringify({file: full}), thumbnail: JSON.stringify({file: small})}
    const picture = {roomId: '!r:x', kind: 'm.image', attachment: expect.objectContaining({width: 400, height: 300, size: 2_000_000, blurhash: BLUR, spoiler: null}), content, address: 'mxc://x/small'}
    expect(loaded(content)).toMatchObject({text: 'Photo', picture})
    expect(await lookedUp(photo())).toMatchObject({text: 'Photo', picture})
    expect((await lookedUp(photo()))?.picture?.attachment).toEqual(loaded(content)?.picture?.attachment)
  })

  it('has nothing else of the message, such as a caption that may be hidden', () => {
    expect(Object.keys(loaded({caption: 'the butler', html: '<span data-mx-spoiler>the butler</span>'})!.picture!.content)).toEqual(['source', 'thumbnail'])
  })

  it('isn’t there if its sender hid it, not even as smudges', async () => {
    for (const hidden of [loaded({spoiler: ''}), loaded({spoiler: 'the end'}), await lookedUp(photo({[HIDDEN]: true}))]) expect(hidden).toMatchObject({state: 'known', text: 'Photo', picture: null})
  })

  it('is the one from after an edit, and gone once that hides it', async () => {
    const relations = {unsigned: {'m.relations': {'m.replace': {event_id: '$e'}}}}
    const edit = (over: object) => ({...photo(), event_id: '$e', content: {body: '*', 'm.new_content': {...photo(over).content}, 'm.relates_to': {rel_type: 'm.replace', event_id: '$q'}}})
    const other = {...small, url: 'mxc://x/other'}
    expect((await lookedUp({...photo(), ...relations}, edit({info: {...info, thumbnail_file: other}})))?.picture?.content.thumbnail).toBe(JSON.stringify({file: other}))
    expect(await lookedUp({...photo(), ...relations}, edit({[HIDDEN]: true}))).toMatchObject({text: 'Photo', picture: null})
    expect((await lookedUp({...photo(), ...relations}, {...edit({[HIDDEN]: true}), sender: '@c:x'}))?.picture, 'by somebody else').not.toBeNull()
  })

  it('isn’t there while nobody can tell whether an edit hid it', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const edited = {...photo(), unsigned: {'m.relations': {'m.replace': {event_id: '$e'}}}}
    expect(await lookedUp(edited, {type: 'm.room.encrypted', event_id: '$e', sender: '@b:x', content: {}}), 'its key is missing').toMatchObject({state: 'known', picture: null})
    const covered = {...edited, content: photo({[HIDDEN]: true}).content}
    const takenBack = {...photo(), event_id: '$e', content: {'m.new_content': photo().content, 'm.relates_to': {rel_type: 'm.replace', event_id: '$q'}}}
    expect(await lookedUp(covered, takenBack), 'the engine may refuse that edit').toMatchObject({state: 'known', picture: null})
  })

  it('isn’t there any more if an edit has come and can’t be fetched', async () => {
    let isOffline = false
    const {quote, load, emit} = setUp({eventSource: async () => {
      if (isOffline) throw new Error('offline')
      return {source: JSON.stringify(photo()), encrypted: true, encryption: JSON.stringify({verification_state_now: 'Verified'})}
    }})
    await load()
    isOffline = true
    emit(edits('$q'))
    await vi.waitFor(() => expect(quote()).toMatchObject({state: 'known', text: 'Photo', picture: null}))
    isOffline = false
    await load()
    expect(quote()?.picture).not.toBeNull()
  })

  it('is the same one for a file whose key is written in another order, and only smudges where there’s nothing small', () => {
    const other = JSON.stringify({file: Object.fromEntries(Object.entries(small).toReversed())})
    expect(loaded({source: 'mxc://x/full', thumbnail: other})?.picture?.address).toBe('mxc://x/small')
    const encrypted = {source: JSON.stringify({file: full}), size: 2_000_000}
    expect(loaded(encrypted)?.picture?.attachment?.blurhash).toBe(BLUR)
    expect(loaded({...encrypted, blurhash: null})?.picture).toBeNull()
  })

  it('goes with the message when that’s deleted', async () => {
    const {quote, load, emit} = setUp({source: photo()})
    await load()
    expect(quote()?.picture).not.toBeNull()
    emit(hidden('m.room.redaction', {redacts: '$q'}))
    expect(quote()).toMatchObject({state: 'gone', picture: null})
  })

  it('is also that of a video or a sticker, and of nothing else', async () => {
    const video = {msgtype: 'm.video', body: 'a.mp4', url: 'mxc://x/film', info: {thumbnail_url: 'mxc://x/still'}}
    expect((await lookedUp({...photo(), content: video}))?.picture).toMatchObject({kind: 'm.video', content: {thumbnail: 'mxc://x/still'}})
    expect((await lookedUp({...photo(), content: {...video, info: {}}}))?.picture, 'the film itself is no picture').toBeNull()
    const sticker = {sender: '@b:x', type: 'm.sticker', content: {body: 'wave', url: 'mxc://x/wave', info: {}}}
    expect(await lookedUp(sticker)).toMatchObject({text: 'Sticker', picture: {kind: 'm.sticker', content: {source: 'mxc://x/wave'}}})
    expect((await lookedUp({...photo(), content: {...video, msgtype: 'm.file'}}))?.picture).toBeNull()
  })
})

describe('an edited original that isn’t loaded', () => {
  const original = (over: object = {}) => ({type: 'm.room.message', event_id: '$q', sender: '@b:x', content: {body: 'at 7'}, unsigned: {'m.relations': {'m.replace': {event_id: '$e'}}}, ...over})
  const edit = (over: object = {}) => ({type: 'm.room.message', event_id: '$e', sender: '@b:x', content: {body: '* at 8', 'm.new_content': {body: 'at 8'}, 'm.relates_to': {rel_type: 'm.replace', event_id: '$q'}}, ...over})
  const verified = {encrypted: true, encryption: JSON.stringify({verification_state_now: 'Verified'})}
  const unsigned = {encrypted: true, encryption: JSON.stringify({verification_state_now: {Unverified: 'UnsignedDevice'}})}
  const restored = {encrypted: true, encryption: JSON.stringify({verification_state_now: {Unverified: {None: 'InsecureSource'}}})}
  const clear = {encrypted: false, encryption: null}
  const look = async (first: object, second: object | null, {how = [verified, verified], encryptedRoom = true}: {how?: {encrypted: boolean; encryption: string | null}[]; encryptedRoom?: boolean} = {}) => {
    const eventSource = vi.fn(async ({event_id}: {event_id: string}) => {
      if (event_id === '$q') return {source: JSON.stringify(first), ...how[0]}
      if (!second) throw new Error('offline')
      return {source: JSON.stringify(second), ...how[1]}
    })
    const {quote, load} = setUp({eventSource, encryptedRoom})
    await load().catch(() => {})
    return {quote: quote(), asked: eventSource.mock.calls.length}
  }

  it('has its words from after the edit', async () => {
    expect((await look(original(), edit())).quote).toEqual({id: '$q', state: 'known', senderName: 'Bea', text: 'at 8', picture: null, trustIssue: null})
    expect((await look(original({unsigned: {}}), edit())).asked, 'one that wasn’t edited is one request').toBe(1)
  })

  it('warns about whichever of the two there’s something to say about', async () => {
    expect((await look(original(), edit(), {how: [verified, unsigned]})).quote).toMatchObject({text: 'at 8', trustIssue: {level: 'warning'}})
    expect((await look(original(), edit(), {how: [unsigned, verified]})).quote).toMatchObject({text: 'at 8', trustIssue: {level: 'warning'}})
  })

  it('doesn’t let the small sign of an old message stand in for a warning about its edit', async () => {
    expect((await look(original(), edit(), {how: [restored, verified]})).quote?.trustIssue?.level).toBe('sign')
    expect((await look(original(), edit(), {how: [verified, restored]})).quote?.trustIssue?.level).toBe('sign')
    expect((await look(original(), edit(), {how: [restored, unsigned]})).quote?.trustIssue?.level).toBe('warning')
    expect((await look(original(), edit(), {how: [unsigned, restored]})).quote?.trustIssue?.level).toBe('warning')
  })

  it.each([
    ['is an edit itself', {content: {body: 'at 7', 'm.relates_to': {rel_type: 'm.replace', event_id: '$z'}}}],
    ['is about the room', {state_key: ''}],
    ['names something odd as its edit', {unsigned: {'m.relations': {'m.replace': {event_id: 3}}}}],
  ])('keeps the words of an original that %s', async (_, over) => {
    expect((await look(original(over), edit())).quote).toMatchObject({state: 'known', text: 'at 7'})
  })

  it('leaves what looks like a quote in the new words', async () => {
    const content = {'m.new_content': {body: '> really?\n\nyes', 'm.relates_to': {'m.in_reply_to': {}}}, 'm.relates_to': {rel_type: 'm.replace', event_id: '$q'}}
    expect((await look(original(), edit({content}))).quote?.text).toBe('> really? yes')
  })

  it.each([
    ['by somebody else', edit({sender: '@c:x'})],
    ['of another message', edit({content: {'m.new_content': {body: 'at 8'}, 'm.relates_to': {rel_type: 'm.replace', event_id: '$other'}}})],
    ['that is something else', edit({content: {body: 'at 8', 'm.new_content': {body: 'at 8'}, 'm.relates_to': {rel_type: 'm.thread', event_id: '$q'}}})],
    ['of another type', edit({type: 'x'})],
    ['of state', edit({state_key: ''})],
    ['without words', edit({content: {'m.new_content': {}, 'm.relates_to': {rel_type: 'm.replace', event_id: '$q'}}})],
    ['that can’t be decrypted', edit({type: 'm.room.encrypted', content: {ciphertext: 'x', 'm.relates_to': {rel_type: 'm.replace', event_id: '$q'}}})],
    ['that’s odd', edit({content: null})],
  ])('ignores an edit %s, which the server may have put there', async (_, wrong) => {
    expect((await look(original(), wrong)).quote).toMatchObject({state: 'known', text: 'at 7'})
  })

  it('ignores one that wasn’t encrypted, unless the original wasn’t either', async () => {
    expect((await look(original(), edit(), {how: [verified, clear]})).quote).toMatchObject({text: 'at 7', trustIssue: null})
    expect((await look(original(), edit(), {how: [clear, clear], encryptedRoom: false})).quote).toMatchObject({text: 'at 8', picture: null, trustIssue: null})
  })

  it('stays gone when the original was deleted, and unknown when the edit can’t be fetched', async () => {
    expect((await look(original({content: {}}), edit())).quote).toMatchObject({state: 'gone'})
    expect((await look(original(), null)).quote).toMatchObject({state: 'unknown'})
  })
})

describe('messages that one links to', () => {
  const linking = (links: readonly string[], over: object = {}) =>
    item('a', {content: {kind: 'message', msgtype: 'text', body: 'look', html: links.map(to => `<a href="https://matrix.to/#/${to}">this</a>`).join(' ')}, ...over})

  it('are shown once looked up, with their own warning', async () => {
    const {linked, loadLinked} = setUp({answer: linking(['!r:x/$q?via=x']), encrypted: false})
    expect(linked()).toMatchObject([{id: '$q', state: 'unknown', text: ''}])
    await loadLinked()
    expect(linked()).toEqual([{id: '$q', state: 'known', senderName: 'Bea', text: 'coming?', picture: null, trustIssue: {text: 'Not encrypted', level: 'warning'}}])
  })

  it('are never those of another room, nor what it answers anyway', () => {
    expect(setUp({answer: linking(['!other:x/$q', '%23r:x/$q', '!r:x'])}).linked()).toEqual([])
    expect(setUp({answer: linking(['!r:x/$q', '!r:x/$z'], {in_reply_to: {event_id: '$q'}})}).linked().map(({id}) => id)).toEqual(['$z'])
  })

  it('are looked up together with what it answers', async () => {
    const {quote, linked, load} = setUp({answer: linking(['!r:x/$z', '!r:x/$a'], {in_reply_to: {event_id: '$q'}})})
    await load()
    expect([quote(), ...linked()].map(each => [each?.id, each?.state]), 'and it doesn’t show itself').toEqual([['$q', 'known'], ['$z', 'known']])
  })

  it('are each there once, and only a few', () => {
    expect(setUp({answer: linking(['1', '1', '2', '3', '4'].map(id => `!r:x/$${id}`))}).linked().map(({id}) => id)).toEqual(['$1', '$2', '$3'])
  })

  it('are never an edit, which can have the words of a deleted message', async () => {
    const {linked, loadLinked} = setUp({answer: linking(['!r:x/$q']), source: {sender: '@b:x', content: {body: '* secret', 'm.relates_to': {rel_type: 'm.replace', event_id: '$z'}}}})
    await loadLinked()
    expect(linked()).toEqual([])
  })
})

const HTML = 'org.matrix.custom.html'
const secret = '<SPAN DATA-MX-SPOILER><b>the butler</b></SPAN>'
/** What the engine makes of text without formatting. */
const plain = (body: string) => (body && `<span data-plain-body="">${body}</span>`)
const said = (body: string, html = plain(body)) => ({kind: 'message', msgtype: 'text', body, html})
const file = (kind: string, filename: string, caption: string | null = null, over: object = {}) => ({kind, filename, caption, html: caption && plain(caption), ...over})
it.each<[string, object, object, string]>([
  ['plain text on one line', {msgtype: 'm.text', body: 'milk\neggs'}, said('milk\neggs'), 'milk eggs'],
  ['three dots', {msgtype: 'm.text', body: '…'}, said('…'), '…'],
  ['words that the sender hid', {msgtype: 'm.text', body: 'who: the butler!', format: HTML, formatted_body: `who: ${secret}!`}, said('who: the butler!', `who: ${secret}!`), 'who: …!'],
  ['nothing but such words', {msgtype: 'm.text', body: 'the butler', format: HTML, formatted_body: secret}, said('the butler', secret), 'Hidden words'],
  ['hidden words in a format with another name', {msgtype: 'm.text', body: 'the butler', format: 'x', formatted_body: secret}, said('the butler', secret), 'Hidden words'],
  ['HTML without a format', {msgtype: 'm.text', body: 'at 8', formatted_body: 'at <b>9</b>'}, said('at 8'), 'at 8'],
  ['HTML with nothing to show', {msgtype: 'm.text', body: 'hello', format: HTML, formatted_body: '<mx-reply>x</mx-reply>'}, said('hello'), 'hello'],
  ['a photo', {msgtype: 'm.image', body: 'IMG_1.jpg'}, file('image', 'IMG_1.jpg'), 'Photo'],
  ['a photo with its name in both places', {msgtype: 'm.image', body: 'IMG_1.jpg', filename: 'IMG_1.jpg', format: HTML, formatted_body: '<b>IMG_1.jpg</b>'}, file('image', 'IMG_1.jpg'), 'Photo'],
  ['a video', {msgtype: 'm.video', body: 'MOV_1.mp4'}, file('video', 'MOV_1.mp4'), 'Video'],
  ['what was written with a photo', {msgtype: 'm.image', body: 'the lake', filename: 'IMG_1.jpg'}, file('image', 'IMG_1.jpg', 'the lake'), 'Photo: the lake'],
  ['a file', {msgtype: 'm.file', body: 'plan.pdf'}, file('file', 'plan.pdf'), 'plan.pdf'],
  ['a file whose words are hidden', {msgtype: 'm.file', body: 'the butler', filename: 'plan.pdf', format: HTML, formatted_body: secret}, file('file', 'plan.pdf', 'the butler', {html: secret}), 'plan.pdf'],
  ['what was written with a file', {msgtype: 'm.file', body: 'for Sunday', filename: 'plan.pdf'}, file('file', 'plan.pdf', 'for Sunday'), 'for Sunday (plan.pdf)'],
  ['a file that its sender hid', {msgtype: 'm.file', body: 'the butler.pdf', 'page.codeberg.everypizza.msc4193.spoiler': true}, file('file', 'the butler.pdf', null, {spoiler: ''}), 'File'],
  ['a voice message', {msgtype: 'm.audio', body: 'voice.ogg', 'org.matrix.msc3245.voice': {}}, file('audio', 'voice.ogg', null, {voice: true}), 'Voice message'],
  ['a sound', {msgtype: 'm.audio', body: 'song.mp3', 'org.matrix.msc3245.voice': null}, file('audio', 'song.mp3'), 'Audio'],
  ['text that claims to be one', {msgtype: 'm.text', body: 'hello', 'org.matrix.msc3245.voice': {}}, said('hello'), 'hello'],
  ['a photo that claims to be one', {msgtype: 'm.image', body: 'IMG_1.jpg', 'org.matrix.msc3245.voice': {}}, file('image', 'IMG_1.jpg'), 'Photo'],
  ['a sticker', {type: 'm.sticker', body: 'a cat'}, {kind: 'sticker', body: 'a cat'}, 'Sticker'],
  ['several files', {msgtype: 'dm.filament.gallery', body: ''}, {kind: 'gallery', body: '', html: ''}, 'Several files'],
  ['what was written with several files', {msgtype: 'dm.filament.gallery', body: 'our trip'}, {kind: 'gallery', body: 'our trip', html: plain('our trip')}, 'our trip'],
])('quotes %s in the same words, loaded or not', async (_, {type = 'm.room.message', ...content}: {type?: string}, loaded, words) => {
  const {quote, load} = setUp({source: {type, sender: '@b:x', content}})
  await load()
  expect(quote()?.text, 'looked up').toBe(words)
  expect(quote([item('q', {content: loaded})])?.text, 'loaded').toBe(words)
})
