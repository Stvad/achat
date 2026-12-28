import {expect, it, vi} from 'vitest'
import type {Message, OutgoingAttachment, PlaceIn} from '@/chat/api'
import {mayInterrupt, unsentHere} from '@/app/stayOpen'
import {createDevice} from '@/chat/drafts.testing'
import {hide} from '../keptFile'
import {createStaging} from './staging'

const file = (name: string) => new File([name], name)
const setUp = (send: (sent: OutgoingAttachment) => Promise<void> = async () => {}, device = createDevice()) => {
  const sent: [string, string | undefined][] = []
  const look = async ({name}: File): Promise<PlaceIn> => (name === 'from Paris' ? 'known' : name.startsWith('unclear') ? 'unclear' : 'none')
  const room = {keeps: false}
  const drafts = device.reopen()
  const staging = createStaging({attachments: {refusal: async () => null, location: {look, isKept: async () => room.keeps}, send: vi.fn(async (_roomId: string, attachment: OutgoingAttachment) => {
    await send(attachment)
    sent.push([attachment.file.name, attachment.caption])
  })} as never, drafts})
  const names = (roomId = '!a') => staging.of(roomId).items.map(({file: {name}}) => name)
  return {staging, sent, names, device, room, drafts}
}

it('sends files in order, with the caption under the last', async () => {
  const {staging, sent, names} = setUp()
  staging.add('!a', [file('one'), file('two')])
  staging.setCaption('!a', ' look ')
  await staging.send('!a')
  expect(sent).toEqual([['one', undefined], ['two', 'look']])
  expect(names()).toEqual([])
})

it('keeps what couldn’t be sent, whatever room is open by then', async () => {
  const {staging, sent, names} = setUp(async ({file: {name}}) => { if (name === 'big') throw new Error('too large') })
  staging.add('!a', [file('one'), file('big'), file('three')])
  staging.setCaption('!a', 'look')
  await staging.send('!a')
  expect(sent.map(([name]) => name)).toEqual(['one'])
  expect(names()).toEqual(['big', 'three'])
  expect(staging.of('!a')).toMatchObject({error: 'too large', caption: 'look', sending: false})
  expect(names('!b')).toEqual([])
})

it('keeps a file added while others go out, and doesn’t send it unasked', async () => {
  let letGo = () => {}
  const held = new Promise<void>(resolve => (letGo = resolve))
  const {staging, sent, names} = setUp(() => held)
  staging.add('!a', [file('one')])
  staging.setCaption('!a', 'look')
  const sending = staging.send('!a')
  staging.add('!a', [file('later')])
  letGo()
  await sending
  expect(sent).toEqual([['one', 'look']])
  expect(names()).toEqual(['later'])
  expect(staging.of('!a')).toMatchObject({caption: '', sending: false})
})

it('keeps the words when the last file is taken out, for the text box', () => {
  const {staging} = setUp()
  staging.add('!a', [file('one')])
  staging.setCaption('!a', 'for the first')
  staging.remove('!a', staging.of('!a').items[0].id)
  expect(staging.of('!a')).toMatchObject({items: [], caption: 'for the first'})
})

it('notices which files say where they were taken', async () => {
  const {staging} = setUp()
  staging.add('!a', [file('from Paris'), file('one')])
  await vi.waitFor(() => expect(staging.of('!a').items.map(({place}) => place)).toEqual(['known', 'none']))
})

it('sends nothing until someone decided about a file that may say where it was taken', async () => {
  const allowed: unknown[] = []
  const {staging, sent, names} = setUp(async ({evenWithPlace}) => { allowed.push(evenWithPlace) })
  staging.add('!a', [file('one'), file('unclear')])
  await staging.send('!a') // before it's even known
  expect(sent).toEqual([])
  expect(names()).toEqual(['one', 'unclear'])
  expect(staging.of('!a')).toMatchObject({sending: false, error: expect.stringContaining('decide about unclear below') as string})
  staging.setEvenWithPlace('!a', true)
  expect(staging.of('!a').error).toBe('')
  // The answer was about that one, not about any other.
  staging.add('!a', [file('unclear too')])
  await staging.send('!a')
  expect(sent).toEqual([])
  expect(staging.of('!a').error).toContain('decide about unclear too below')
  staging.setEvenWithPlace('!a', true)
  await staging.send('!a')
  expect(sent.map(([name]) => name)).toEqual(['one', 'unclear', 'unclear too'])
  expect(allowed).toEqual([false, true, true])
})

it('looks at a file again if it couldn’t the first time', async () => {
  const send = vi.fn(async () => {})
  const checked: boolean[] = []
  const look = vi.fn(async (): Promise<PlaceIn> => {
    checked.push(staging.of('!a').items[0].isChecked)
    return 'unclear'
  }).mockRejectedValueOnce(new Error('busy'))
  const staging = createStaging({attachments: {refusal: async () => null, location: {look, isKept: async () => false}, send} as never, drafts: createDevice().reopen()})
  await staging.add('!a', [file('one')])
  await vi.waitFor(() => expect(staging.of('!a').items.map(({isChecked}) => isChecked)).toEqual([true]))
  await staging.send('!a')
  expect(checked, 'the dialog says so again').toEqual([false])
  expect(send).not.toHaveBeenCalled()
  expect(staging.of('!a').items.map(({place, isChecked}) => [place, isChecked])).toEqual([['unclear', true]])
})

it('doesn’t ask in a room that keeps places', async () => {
  const {staging, sent, room} = setUp()
  room.keeps = true
  staging.add('!a', [file('unclear')])
  await staging.send('!a')
  expect(sent.length).toBe(1)
})

/** Looking through a file takes until `found`. */
const setUpSlow = () => {
  const looks: {name: string; signal: AbortSignal; found: (place?: PlaceIn) => void}[] = []
  const send = vi.fn<(roomId: string, attachment: OutgoingAttachment) => Promise<void>>(async () => {})
  const room = {keeps: false}
  const look = ({name}: File, signal: AbortSignal) => new Promise<PlaceIn>((resolve, reject) => {
    looks.push({name, signal, found: (place = 'none') => resolve(place)})
    signal.addEventListener('abort', () => reject(new Error('stopped')))
  })
  const refusal = async ({name}: File) => (name === 'huge' ? 'huge is too large.' : null)
  const staging = createStaging({attachments: {refusal, location: {look, isKept: async () => room.keeps}, send} as never, drafts: createDevice().reopen()})
  return {staging, looks, room, sent: () => send.mock.calls.map(([, {file: {name}, caption}]) => [name, caption])}
}

it('says at once that a file is too large, without looking through it, and sends nothing until it’s taken out', async () => {
  const {staging, looks, sent} = setUpSlow()
  void staging.add('!a', [file('one'), file('huge')])
  await vi.waitFor(() => expect(staging.of('!a').items.map(({refused}) => refused)).toEqual([null, 'huge is too large.']))
  expect(looks.map(({signal}) => signal.aborted)).toEqual([false, true])
  await vi.waitFor(() => expect(staging.of('!a').items.map(({isChecked}) => isChecked)).toEqual([false, true]))
  await staging.send('!a')
  expect(staging.of('!a')).toMatchObject({sending: false, error: 'Nothing was sent. First take out huge.'})
  expect(sent()).toEqual([])
  staging.remove('!a', staging.of('!a').items[1].id)
  expect(staging.of('!a').error).toBe('')
  looks[0].found()
  await staging.send('!a')
  expect(sent()).toEqual([['one', '']])
})

it.each([false, true])('sends nothing when Send comes before it’s known that a file is too large (in a room that keeps places: %s)', async keeps => {
  const {staging, sent, room} = setUpSlow()
  room.keeps = keeps
  void staging.add('!a', [file('one'), file('huge')])
  await staging.send('!a')
  expect(staging.of('!a')).toMatchObject({sending: false, checking: false, error: 'Nothing was sent. First take out huge.'})
  expect(sent()).toEqual([])
})

it('waits for the server’s limit also after looking through the file failed', async () => {
  let answer: (refused: string) => void = () => {}
  const send = vi.fn(async () => {})
  const refusal = () => new Promise<string>(resolve => { answer = resolve })
  const look = vi.fn(async () => 'none').mockRejectedValueOnce(new Error('busy'))
  const staging = createStaging({attachments: {refusal, location: {look, isKept: async () => false}, send} as never, drafts: createDevice().reopen()})
  void staging.add('!a', [file('huge')])
  await new Promise(resolve => setTimeout(resolve))
  const sending = staging.send('!a')
  await new Promise(resolve => setTimeout(resolve))
  answer('huge is too large.')
  await sending
  expect(send).not.toHaveBeenCalled()
  expect(staging.of('!a')).toMatchObject({sending: false, items: [{refused: 'huge is too large.', isChecked: true}]})
})

it('is still checking a file until the server’s limit is known', async () => {
  let answer: (refused: null) => void = () => {}
  const refusal = () => new Promise<null>(resolve => { answer = resolve })
  const staging = createStaging({attachments: {refusal, location: {look: async () => 'known'}} as never, drafts: createDevice().reopen()})
  void staging.add('!a', [file('one')])
  await vi.waitFor(() => expect(staging.of('!a').items).toMatchObject([{place: 'known', isChecked: false}]))
  await new Promise(resolve => setTimeout(resolve))
  expect(staging.of('!a').items[0].isChecked).toBe(false)
  answer(null)
  await vi.waitFor(() => expect(staging.of('!a').items[0].isChecked).toBe(true))
})

it('can still be cancelled while files are looked through, and then neither sends them nor goes on looking', async () => {
  const {staging, looks, sent} = setUpSlow()
  void staging.add('!a', [file('one'), file('two')])
  staging.setCaption('!a', 'look')
  const sending = staging.send('!a')
  expect(staging.of('!a')).toMatchObject({sending: true, checking: true})
  staging.clear('!a')
  expect(looks.map(({signal}) => signal.aborted)).toEqual([true, true])
  expect(staging.of('!a')).toMatchObject({items: [], caption: 'look', sending: false, checking: false})
  // What's picked next is on its own.
  void staging.add('!a', [file('three')])
  const next = staging.send('!a')
  await sending
  expect(staging.of('!a')).toMatchObject({sending: true, checking: true, error: ''})
  looks[2].found()
  await next
  expect(sent()).toEqual([['three', 'look']])
  expect(staging.of('!a')).toMatchObject({items: [], sending: false, checking: false})
})

it('doesn’t ask about a file that was taken out at the last moment', async () => {
  const asked: ((keeps: boolean) => void)[] = []
  const send = vi.fn(async () => {})
  const isKept = () => new Promise<boolean>(resolve => { asked.push(resolve) })
  const staging = createStaging({attachments: {refusal: async () => null, location: {look: async ({name}: File) => (name === 'unclear' ? 'unclear' : 'none'), isKept}, send} as never, drafts: createDevice().reopen()})
  void staging.add('!a', [file('one'), file('unclear')])
  const sending = staging.send('!a')
  await vi.waitFor(() => expect(asked.length).toBe(1))
  asked[0](false)
  await vi.waitFor(() => expect(asked.length).toBe(2))
  staging.remove('!a', staging.of('!a').items[1].id)
  asked[1](false)
  await sending
  expect(send).toHaveBeenCalledTimes(1)
  expect(staging.of('!a')).toMatchObject({items: [], error: ''})
})

it('sends the others when one is taken out while they’re looked through, with the caption', async () => {
  const {staging, looks, sent} = setUpSlow()
  void staging.add('!a', [file('one'), file('two')])
  staging.setCaption('!a', 'look')
  const sending = staging.send('!a')
  staging.remove('!a', staging.of('!a').items[1].id)
  looks[0].found()
  await sending
  expect(sent()).toEqual([['one', 'look']])
})

it('can’t be cancelled any more once files go out', async () => {
  let letGo = () => {}
  const {staging} = setUp(() => new Promise<void>(resolve => (letGo = resolve)))
  void staging.add('!a', [file('one')])
  const sending = staging.send('!a')
  await vi.waitFor(() => expect(staging.of('!a')).toMatchObject({sending: true, checking: false}))
  letGo()
  await sending
})

it('doesn’t wait for the look in a room that keeps places', async () => {
  const {staging, room, sent} = setUpSlow()
  room.keeps = true
  void staging.add('!a', [file('one')])
  await staging.send('!a')
  expect(sent()).toEqual([['one', '']])
})

it('sends once, however often it’s asked', async () => {
  const {staging, sent} = setUp()
  staging.add('!a', [file('one')])
  await Promise.all([staging.send('!a'), staging.send('!a')])
  expect(sent.length).toBe(1)
})

it('answers a message with the first file only, and says so once that one is in line', async () => {
  const answers: unknown[] = []
  const {staging} = setUp(async ({file: {name}, replyTo}) => {
    if (name === 'refused') throw new Error('too large')
    answers.push(replyTo)
  })
  const [question, answered] = [{id: '1'} as never, vi.fn()]
  staging.add('!b', [file('refused')])
  await staging.send('!b', question, answered)
  expect(answered).not.toHaveBeenCalled()
  staging.add('!a', [file('one'), file('two')])
  await staging.send('!a', question, answered)
  expect(answers).toEqual([question, undefined])
  expect(answered).toHaveBeenCalledTimes(1)
})

it('keeps a caption that came with files added while others go out', async () => {
  let letGo = () => {}
  const held = new Promise<void>(resolve => (letGo = resolve))
  const {staging, sent, names} = setUp(() => held)
  staging.add('!a', [file('one')], {body: 'first'})
  const sending = staging.send('!a')
  staging.add('!a', [file('two')], {body: 'second'})
  expect(staging.of('!a').caption).toBe('first\nsecond')
  letGo()
  await sending
  expect(sent).toEqual([['one', 'first']])
  expect(names()).toEqual(['two'])
  expect(staging.of('!a').caption).toBe('second')
})

/** achat was closed without a word, and opened again. */
const reopened = async (device: ReturnType<typeof createDevice>) => {
  const again = setUp(undefined, device)
  await new Promise(resolve => setTimeout(resolve))
  return again
}

it('brings back files and their caption after achat closed, before those added since', async () => {
  const {staging, device} = setUp()
  staging.add('!a', [file('one'), file('from Paris')])
  staging.setCaption('!a', 'look')
  staging.add('!b', [file('elsewhere')])
  await new Promise(resolve => setTimeout(resolve))
  const again = setUp(undefined, device)
  again.staging.add('!a', [file('new')])
  again.staging.setCaption('!a', 'and this')
  await vi.waitFor(() => expect(again.names()).toEqual(['one', 'from Paris', 'new']))
  expect(again.names('!b')).toEqual(['elsewhere'])
  expect(again.staging.of('!a').caption).toBe('and this\nlook')
  await vi.waitFor(() => expect(again.staging.of('!a').items.map(({place}) => place)).toEqual(['none', 'known', 'none']))
})

it('keeps a file on the device until it’s sent, and not after', async () => {
  const {staging, device} = setUp(async ({file: {name}}) => { if (name === 'big') throw new Error('too large') })
  staging.add('!a', [file('one'), file('big')])
  staging.setCaption('!a', 'look')
  await new Promise(resolve => setTimeout(resolve))
  await staging.send('!a')
  const again = await reopened(device)
  expect(again.names()).toEqual(['big'])
  expect(again.staging.of('!a').caption).toBe('look')
  await again.staging.send('!a')
  expect(device.isEmpty()).toBe(true)
})

it('doesn’t bring back what was taken out', async () => {
  const {staging, device} = setUp()
  staging.add('!a', [file('one'), file('two')])
  staging.setCaption('!a', 'look')
  staging.remove('!a', staging.of('!a').items[0].id)
  await new Promise(resolve => setTimeout(resolve))
  staging.clear('!a')
  staging.add('!a', [file('three')])
  staging.clear('!a') // while it's still being read
  staging.setCaption('!a', '')
  expect((await reopened(device)).names()).toEqual([])
  expect(device.isEmpty()).toBe(true)
})

it.each(['sent', 'taken out', 'cleared'])('says so when a file isn’t on the device, until it’s %s', async how => {
  const {staging, sent, device} = setUp()
  await staging.add('!a', [file('before')])
  device.fill()
  const huge = Object.defineProperty(file('huge'), 'size', {value: 100_000_001})
  const safe = vi.fn()
  void staging.add('!a', [file('photo'), huge]).then(safe)
  await vi.waitFor(() => expect(staging.of('!a').items.map(({unkept}) => unkept)).toEqual([null, 'device', 'size']))
  expect(safe, 'or whoever has another copy would throw it away').not.toHaveBeenCalled()
  expect(mayInterrupt(), 'achat must not start again now').toBe(false)
  if (how === 'sent') await staging.send('!a')
  else if (how === 'cleared') staging.clear('!a')
  else staging.of('!a').items.forEach(({id}) => staging.remove('!a', id))
  await vi.waitFor(() => expect(safe).toHaveBeenCalled())
  expect(mayInterrupt()).toBe(true)
  void staging.add('!a', [file('taken out while that fails')])
  expect(mayInterrupt(), 'it’s still being written').toBe(false)
  staging.clear('!a')
  await vi.waitFor(() => expect(mayInterrupt()).toBe(true))
  expect(sent.length).toBe(how === 'sent' ? 3 : 0)
})

it('hands over only what isn’t on the device, for when achat can’t go on', async () => {
  const {staging, device} = setUp()
  void staging.add('!a', [file('kept')])
  const [saving] = unsentHere.now()
  expect(await saving()).toBeNull()
  await vi.waitFor(() => expect(mayInterrupt()).toBe(true))
  device.fill()
  const [secret, other] = [hide(new File(['abc'], 'lake.jpg', {type: 'image/jpeg'})), file('other')]
  void staging.add('!a', [secret, other])
  const handOvers = unsentHere.now()
  expect(await Promise.all(handOvers.map(handOver => handOver()))).toEqual([{name: 'Hidden photo', file: secret}, {name: 'other', file: other}])
  staging.clear('!a')
  expect(await handOvers[0]()).toBeNull()
  expect(unsentHere.now()).toEqual([])
})

it('says in the room list and in a closed room that a file waits which is too large to keep', async () => {
  const {staging, drafts} = setUp()
  void staging.add('!a', [Object.defineProperty(file('huge'), 'size', {value: 100_000_001})])
  await vi.waitFor(() => expect([...drafts.files.places()]).toEqual(['!a']))
  staging.clear('!a')
  expect([...drafts.files.places()]).toEqual([])
})

it('lets go of a file that was taken out while it couldn’t be written', async () => {
  const {staging, device} = setUp()
  device.fill(true, () => staging.clear('!a'))
  await staging.add('!a', [file('photo')])
  expect(mayInterrupt()).toBe(true)
})

it('says so when a file can’t be read to keep it', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {staging} = setUp()
  void staging.add('!a', [Object.assign(file('gone'), {arrayBuffer: () => Promise.reject(new Error('gone'))})])
  await vi.waitFor(() => expect(staging.of('!a').items[0].unkept).toBe('device'))
  staging.clear('!a')
  vi.restoreAllMocks()
})

it('keeps whom a caption mentions, and says so when it goes out', async () => {
  const [bob, ann] = [{userId: '@bob:x', text: '@Bob'}, {userId: '@ann:x', text: '@Ann'}]
  const {staging, device} = setUp()
  staging.add('!a', [file('one')], {body: '@Bob look', mentions: [bob]})
  staging.add('!a', [file('two')], {body: '@Ann too', mentions: [ann]})
  await new Promise(resolve => setTimeout(resolve))
  const mentions: unknown[] = []
  const again = setUp(async attachment => void mentions.push(attachment.mentions), device)
  await vi.waitFor(() => expect(again.staging.of('!a')).toMatchObject({caption: '@Bob look\n@Ann too', mentions: [ann, bob]}))
  await again.staging.send('!a')
  expect(mentions).toEqual([undefined, [ann, bob]])
})

it('still knows whom a caption mentions if it’s emptied and undo brings it back, but not once it went out', async () => {
  const bob = {userId: '@bob:x', text: '@Bob'}
  const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const answers = [first, second]
  const {staging} = setUp(() => answers.shift()!.promise)
  staging.add('!a', [file('one'), file('two')], {body: '@Bob', mentions: [bob]})
  staging.setCaption('!a', '')
  staging.setCaption('!a', '@Bob')
  expect(staging.of('!a').mentions).toEqual([bob])
  void staging.send('!a', {} as Message)
  first.resolve()
  await vi.waitFor(() => expect(staging.of('!a')).toMatchObject({caption: '', mentions: [], items: [{}]}))
  second.resolve()
})

it('remembers whom somebody picks in a caption, the last one if two have the same name', async () => {
  const [one, other, ann] = [{userId: '@bob:x', text: '@Bob'}, {userId: '@bob:y', text: '@Bob'}, {userId: '@ann:x', text: '@Ann'}]
  const {staging, device} = setUp()
  staging.add('!a', [file('one')], {body: '@Bob @Ann', mentions: [one, ann]})
  staging.mention('!a', other)
  expect(staging.of('!a').mentions).toEqual([other, ann])
  await new Promise(resolve => setTimeout(resolve))
  expect((await reopened(device)).staging.of('!a').mentions).toEqual([other, ann])
})

it.each([[7], [[null, {userId: 1, text: '@Bob'}]]])('keeps a caption without mentions that it can’t read: %j', async kept => {
  const device = createDevice()
  device.reopen().save('caption', '!a', 'look')
  device.reopen().save('caption-mentions', '!a', kept)
  expect((await reopened(device)).staging.of('!a')).toMatchObject({caption: 'look', mentions: []})
})

it('forgets whom a caption mentioned once it’s gone', async () => {
  const {staging, device} = setUp()
  staging.add('!a', [file('one')], {body: '@Bob look', mentions: [{userId: '@bob:x', text: '@Bob'}]})
  await staging.send('!a')
  staging.add('!a', [file('two')], {body: 'typed by hand: @Bob'})
  expect(staging.of('!a').mentions).toEqual([])
  staging.setCaption('!a', '')
  staging.clear('!a')
  await vi.waitFor(() => expect(device.isEmpty()).toBe(true))
})

it('puts the caption under the first file when that answers a message', async () => {
  const {staging, sent} = setUp()
  staging.add('!a', [file('one'), file('two')], {body: 'here you are'})
  await staging.send('!a', {id: '1'} as never)
  expect(sent).toEqual([['one', 'here you are'], ['two', undefined]])
})

it('doesn’t lose a caption whose file couldn’t be kept', async () => {
  const device = createDevice()
  device.reopen().save('caption', '!a', 'look')
  const {staging} = await reopened(device)
  expect(staging.of('!a')).toMatchObject({items: [], caption: 'look'})
  expect((await reopened(device)).staging.of('!a').caption, 'until someone takes it').toBe('look')
  staging.setCaption('!a', '')
  expect(device.isEmpty()).toBe(true)
})

/** Finds what was there before only once it's told to. */
const slowDevice = () => {
  const device = createDevice()
  let look = () => {}
  const looked = new Promise<void>(resolve => (look = resolve))
  const reopen = () => {
    const drafts = device.reopen()
    return {...drafts, files: {...drafts.files, all: (part: string) => looked.then(() => drafts.files.all(part))}}
  }
  return {device, slow: {...device, reopen}, look: async () => {
    look()
    await new Promise(resolve => setTimeout(resolve))
  }}
}

it('keeps a caption from before, although achat closes again before it has found the file', async () => {
  const {device, slow} = slowDevice()
  const {staging} = setUp(undefined, device)
  await staging.add('!a', [file('one')], {body: 'look'})
  await setUp(undefined, slow).staging.add('!a', [file('two')], {body: 'and this'})
  const again = await reopened(device)
  expect(again.names()).toEqual(['one', 'two'])
  expect(again.staging.of('!a').caption).toBe('and this\nlook')
})

it('keeps words whose file couldn’t be kept, although they turn up while another file goes out', async () => {
  const {device, slow, look} = slowDevice()
  device.reopen().save('caption', '!a', 'look')
  let letGo = () => {}
  const {staging, sent} = setUp(() => new Promise(resolve => (letGo = resolve)), slow)
  await staging.add('!a', [file('one')], {body: 'this'})
  const sending = staging.send('!a')
  await look()
  letGo()
  await sending
  expect(sent).toEqual([['one', 'this']])
  expect(staging.of('!a')).toMatchObject({items: [], caption: 'look'})
  expect((await reopened(device)).staging.of('!a').caption).toBe('look')
})

it('leaves alone the words somebody writes in a thread, whose files the whole chat has too', async () => {
  const {device, slow, look} = slowDevice()
  await setUp(undefined, device).staging.add('!a $t', [file('from Paris')], {body: 'old'})
  setUp(undefined, slow) // the whole chat's
  device.reopen().save('caption', '!a $t', 'new') // the thread's
  await look()
  expect(device.reopen().saved('caption').get('!a $t')).toBe('new')
})

it('says that files are safe once each is on the device, sent or taken out', async () => {
  const {staging} = setUp()
  const big = (name: string) => Object.defineProperty(file(name), 'size', {value: 200_000_000})
  const safe: string[] = []
  void staging.add('!a', [file('small')]).then(() => safe.push('small'))
  void staging.add('!a', [big('one'), file('two')]).then(() => safe.push('one, two'))
  void staging.add('!a', [big('three')]).then(() => safe.push('three'))
  await vi.waitFor(() => expect(safe).toEqual(['small']))
  staging.remove('!a', staging.of('!a').items[1].id)
  await vi.waitFor(() => expect(safe).toEqual(['small', 'one, two']))
  await staging.send('!a')
  await vi.waitFor(() => expect(safe).toEqual(['small', 'one, two', 'three']))
})
