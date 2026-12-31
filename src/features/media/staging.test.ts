import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Message, OutgoingAttachment, PlaceIn} from '@/chat/api'
import {mayInterrupt, unsentHere} from '@/app/stayOpen'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {createThreads} from '@/chat/threads'
import {hide, isHidden} from '../keptFile'
import {savePhotoSize} from './photoSetting'
import {saveVideoSize} from './smaller/setting'
import {Stuck} from './smaller/safari'
import type {Smaller} from './smaller/smaller'
import {createStaging, inDialog} from './staging'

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

it('takes “Send anyway” as it was shown when Send was pressed: unticked is no, also to one that had a yes', async () => {
  const {staging, sent} = setUp()
  staging.add('!a', [file('unclear')])
  await vi.waitFor(() => expect(staging.of('!a').items[0].place).toBe('unclear'))
  staging.setEvenWithPlace('!a', true)
  staging.add('!a', [file('unclear too')])
  await vi.waitFor(() => expect(staging.of('!a').items[1].place).toBe('unclear'))
  const sending = staging.send('!a')
  staging.remove('!a', staging.of('!a').items[1].id)
  await sending
  expect([sent, staging.of('!a').error]).toEqual([[], 'Nothing was sent. First decide about unclear below.'])
})

it('looks at a file again at once if another look at the same one was ended', async () => {
  const look = vi.fn(async (): Promise<PlaceIn> => 'known').mockRejectedValueOnce(new Error('stopped'))
  const staging = createStaging({attachments: {refusal: async () => null, location: {look}} as never, drafts: createDevice().reopen()})
  void staging.add('!a', [file('one')])
  await vi.waitFor(() => expect(staging.of('!a').items).toMatchObject([{place: 'known', isChecked: true}]))
})

it('looks at a file again if it couldn’t the first time', async () => {
  const send = vi.fn(async () => {})
  const checked: boolean[] = []
  const look = vi.fn(async (): Promise<PlaceIn> => {
    checked.push(staging.of('!a').items[0].isChecked)
    return 'unclear'
  }).mockRejectedValueOnce(new Error('busy')).mockRejectedValueOnce(new Error('still busy'))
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
  const {staging, looks, sent} = setUpSlow()
  void staging.add('!a', [file('one'), file('unclear')])
  const sending = staging.send('!a')
  looks[1].found('unclear')
  await vi.waitFor(() => expect(staging.of('!a').items[1].place).toBe('unclear'))
  staging.remove('!a', staging.of('!a').items[1].id)
  looks[0].found()
  await sending
  expect(sent().length).toBe(1)
  expect(staging.of('!a')).toMatchObject({items: [], error: ''})
})

describe('what the dialog says about places', () => {
  type Answer = boolean | 'failed'
  /** Each question whether the room keeps places gets the next of these, or waits for `answer`. */
  const setUp = (...answers: Answer[]) => {
    const waiting: ((answer: Answer) => void)[] = []
    const send = vi.fn<(roomId: string, attachment: OutgoingAttachment) => Promise<void>>(async () => {})
    const keep = vi.fn(async () => {})
    const isKept = vi.fn(async () => {
      const answer = answers.shift() ?? await new Promise<Answer>(resolve => { waiting.push(resolve) })
      if (answer === 'failed') throw new Error('busy')
      return answer
    })
    const look = async ({name}: File): Promise<PlaceIn> => (name === 'unclear' ? 'unclear' : 'known')
    const staging = createStaging({attachments: {refusal: async () => null, location: {look, isKept, keep}, send} as never, drafts: createDevice().reopen()})
    const open = async (...names: string[]) => {
      void staging.add('!a', names.map(file))
      staging.askPlaces('!a')
      await turn()
    }
    const answer = async (answer: Answer) => {
      waiting.shift()!(answer)
      await turn()
    }
    const says = () => staging.of('!a').keepsPlaces
    const sent = () => send.mock.calls.map(([, {file: {name}, withoutPlace, evenWithPlace}]) => [name, {withoutPlace, evenWithPlace}])
    const refuse = (why: string) => send.mockRejectedValueOnce(new Error(why))
    return {staging, open, answer, says, sent, keep, isKept, refuse}
  }
  const turn = () => new Promise(resolve => setTimeout(resolve))
  const UNDECIDED = 'Nothing was sent. First decide about unclear below.'

  it.each([true, false])('is nothing until it’s known, and Send waits for that (%s)', async keeps => {
    const {staging, open, answer, says, sent} = setUp()
    await open('one')
    const sending = staging.send('!a')
    await turn()
    expect([says(), sent(), staging.of('!a').checking]).toEqual([null, [], true])
    await answer(keeps)
    if (keeps) await answer(true) // asked again right before it goes
    await sending
    expect(sent()).toEqual([['one', {withoutPlace: !keeps, evenWithPlace: false}]])
  })

  it('is no if that can’t be found out, and a no holds whatever the chat is set to by then', async () => {
    const {staging, open, says, sent, isKept} = setUp('failed')
    await open('one', 'unclear')
    expect(says()).toBe(false)
    await staging.send('!a')
    expect([sent(), staging.of('!a').error]).toEqual([[], UNDECIDED])
    staging.setEvenWithPlace('!a', true)
    await staging.send('!a')
    expect(sent()).toEqual([['one', {withoutPlace: true, evenWithPlace: false}], ['unclear', {withoutPlace: true, evenWithPlace: true}]])
    expect(isKept, 'nobody asks again').toHaveBeenCalledOnce()
  })

  it.each<Answer>([false, 'failed'])('turns from yes to no if that’s so when it’s to go out (%s)', async by => {
    const {staging, open, says, sent} = setUp(true, by)
    await open('one', 'unclear')
    expect(says()).toBe(true)
    await staging.send('!a')
    expect([says(), sent(), staging.of('!a').error]).toEqual([false, [], UNDECIDED])
    staging.remove('!a', staging.of('!a').items[1].id)
    await staging.send('!a')
    expect(sent()).toEqual([['one', {withoutPlace: true, evenWithPlace: false}]])
  })

  it('turns to no also after a file was refused because of that', async () => {
    const {staging, open, says, refuse} = setUp(true, true, false)
    await open('unclear')
    refuse('unclear may say where it was taken')
    await staging.send('!a')
    await turn()
    expect([says(), staging.of('!a')]).toMatchObject([false, {error: 'unclear may say where it was taken', sending: false}])
  })

  it('is what somebody chose, also if an answer from before that comes later', async () => {
    const {staging, open, answer, says, keep} = setUp()
    await open('one')
    void staging.setKeepsPlaces('!a', false)
    await answer(true)
    expect([says(), keep.mock.calls]).toEqual([false, [['!a', false]]])
  })

  it.each(['cancelled', 'refused'])('isn’t changed by a late answer to a Send that was %s', async how => {
    const {staging, open, answer, says, sent, refuse} = setUp(true)
    await open('one')
    void staging.send('!a')
    await turn()
    if (how === 'refused') {
      refuse('no room left')
      await answer(true)
    }
    staging.clear('!a')
    await open('two') // the question from before is still open
    await answer(false)
    expect(says(), 'nothing is known of this one yet').toBeNull()
    void staging.setKeepsPlaces('!a', true)
    await answer(false)
    expect([says(), sent().filter(([name]) => name === 'two')]).toEqual([true, []])
  })

  it('is found out anew each time the dialog opens, except while files go out', async () => {
    const {staging, open, answer, says, isKept} = setUp(false)
    await open('one')
    staging.askPlaces('!a')
    expect(says(), 'not what was so before').toBeNull()
    await answer(true)
    const sending = staging.send('!a')
    await turn()
    staging.askPlaces('!a')
    expect([says(), isKept.mock.calls.length]).toEqual([true, 3])
    await answer(true)
    await sending
    expect(says(), 'the next files start anew').toBeNull()
  })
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

describe('a video that can be smaller', () => {
  const MB = 1_000_000
  const LIMIT = 100 * MB
  /** 20 s of what a phone writes. */
  const film = (name = 'walk.mov', size = 40 * MB) => Object.defineProperty(new File([name], name, {type: 'video/quicktime'}), 'size', {value: size})
  const setUp = ({device = createDevice(), saysPlace = false, place = 'none' as PlaceIn, readable = true, keepsPlaces = false, limit = async (): Promise<number | null> => LIMIT, answered = (name: string): Promise<unknown> => Promise.resolve(name), look = undefined as Smaller['look'] | undefined} = {}) => {
    const sent: [string, {replyTo?: unknown; caption?: string}][] = []
    /** One for each time that a video was begun. */
    const works: {name: string; height: number; signal: AbortSignal; on: (done: number) => void; make: (size?: number) => Promise<void>; fail: (error?: Error) => Promise<void>}[] = []
    const smaller: Smaller = {
      takes: ({type}) => type === 'video/quicktime',
      look: look ?? (async ({size}) => (readable ? {width: 1920, height: 1080, picturesPerSecond: 30, seconds: Math.min(20, size / (2 * MB)), size, soundBitsPerSecond: 100_000, saysPlace} : null)),
      make: ({name}, plan, _, signal, on) => new Promise((resolve, reject) => {
        on(0)
        signal.addEventListener('abort', () => reject(new Error('stopped')))
        works.push({name, height: plan.height, signal, on, make: async (size = 13 * MB) => { resolve(Object.defineProperty(new File(['x'], `${plan.height}.mp4`, {type: 'video/mp4'}), 'size', {value: size})); await turn() }, fail: async (error = new Error('Decoder failure')) => { reject(error); await turn() }})
      }),
    }
    const looked: string[] = []
    const staging = createStaging({drafts: device.reopen(), attachments: {
      limit, refusal: async ({name, size}: File) => {
        await answered(name)
        return size > LIMIT ? `${name} is too large.` : null
      },
      location: {look: async ({name}: File): Promise<PlaceIn> => { looked.push(name); return place }, isKept: async () => keepsPlaces},
      send: async (_: string, {file: {name}, replyTo, caption}: OutgoingAttachment) => {
        await answered(`${name} sent`)
        sent.push([name, {replyTo, caption}])
      },
    } as never}, smaller)
    const only = () => staging.of('!a').items[0]
    return {staging, sent, works, looked, only, device}
  }
  const turn = () => new Promise(resolve => setImmediate(resolve))
  beforeEach(() => { localStorage.clear(); saveVideoSize('1080'); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => vi.restoreAllMocks())

  it('is made smaller as soon as it’s picked, and goes out in place of the original', async () => {
    const {staging, sent, works, only, looked} = setUp()
    void staging.add('!a', [film()])
    await turn()
    expect(works.map(({height}) => height)).toEqual([1080])
    works[0].on(0.5)
    expect(only().video).toMatchObject({done: 0.5, plan: {height: 1080}})
    expect(mayInterrupt()).toBe(false)
    await works[0].make()
    expect(only()).toMatchObject({isChecked: true, video: {done: null, smaller: {name: '1080.mp4'}}})
    expect(looked, 'the original goes nowhere').toEqual(['1080.mp4'])
    await staging.send('!a')
    expect(sent.map(([name]) => name)).toEqual(['1080.mp4'])
  })

  it('goes on out of the way after Send, and is sent once it’s done, as the answer it was meant to be', async () => {
    const {staging, sent, works} = setUp()
    const [message, answered] = [{eventId: '$1'} as Message, vi.fn()]
    void staging.add('!a', [film()], {body: 'look'})
    const sending = staging.send('!a', message, answered)
    await turn()
    expect(staging.of('!a')).toMatchObject({sending: true, checking: true, behind: 'away'})
    expect(answered).toHaveBeenCalled()
    await works[0].make()
    await sending
    expect(sent).toEqual([['1080.mp4', {replyTo: message, caption: 'look'}]])
    expect(staging.of('!a')).toMatchObject({items: [], behind: null, sending: false})
  })

  it('is still the answer when it’s sent again after something went wrong', async () => {
    const {staging, sent, works} = setUp()
    const message = {eventId: '$1'} as Message
    void staging.add('!a', [film('long.mov', 200 * MB)])
    const sending = staging.send('!a', message)
    await turn()
    await works[0].fail()
    await sending
    expect(staging.of('!a')).toMatchObject({behind: 'away', sending: false, error: expect.stringContaining('Nothing was sent') as string, items: [{refused: 'long.mov is too large.', video: {failed: true}}]})
    staging.setSize('!a', '720')
    await turn()
    await works[1].make()
    await staging.send('!a')
    expect(sent).toEqual([['720.mp4', {replyTo: message, caption: ''}]])
  })

  it('can be another size, also after Send, and what was begun ends', async () => {
    const {staging, sent, works} = setUp()
    void staging.add('!a', [film()])
    const sending = staging.send('!a')
    await turn()
    staging.setSize('!a', '720')
    await turn()
    expect(staging.of('!a').items[0].isChecked).toBe(false)
    expect(works.map(({height, signal}) => [height, signal.aborted])).toEqual([[1080, true], [720, false]])
    staging.setSize('!a', 'original')
    await sending
    expect(works[1].signal.aborted).toBe(true)
    expect(sent.map(([name]) => name)).toEqual(['walk.mov'])
  })

  it('goes out in the size that was chosen last, also where nobody has to ask about places', async () => {
    const {staging, sent, works, only} = setUp({keepsPlaces: true})
    void staging.add('!a', [film()])
    const sending = staging.send('!a')
    await turn()
    staging.setSize('!a', 'original')
    works[0].on(0.7) // said just before it ended
    expect(only().video!.done).toBeNull()
    staging.setSize('!a', '720')
    await turn()
    await works[1].make()
    await sending
    expect(sent.map(([name]) => name)).toEqual(['720.mp4'])
  })

  it('has to be decided about anew in another size', async () => {
    saveVideoSize('original')
    const {staging, sent, only} = setUp({place: 'unclear'})
    void staging.add('!a', [film()])
    await turn()
    staging.setEvenWithPlace('!a', true)
    staging.setSize('!a', '720')
    staging.setSize('!a', 'original')
    await staging.send('!a')
    expect([sent, only().place, staging.of('!a').error]).toEqual([[], 'unclear', 'Nothing was sent. First decide about walk.mov below.'])
  })

  it('keeps its size once it’s on its way', async () => {
    let letGo = () => {}
    const {staging, works, sent} = setUp({answered: name => (name === '1080.mp4 sent' ? new Promise<void>(resolve => { letGo = resolve }) : Promise.resolve())})
    void staging.add('!a', [film()])
    await turn()
    await works[0].make()
    const sending = staging.send('!a')
    await turn()
    staging.setSize('!a', '720')
    expect(staging.of('!a').size).toBe('1080')
    letGo()
    await sending
    expect([sent.length, works.length]).toEqual([1, 1])
  })

  it('isn’t refused by what the server says late about the original', async () => {
    let letGo = () => {}
    saveVideoSize('original')
    const {staging, works, only} = setUp({answered: name => (name === 'long.mov' ? new Promise<void>(resolve => { letGo = resolve }) : Promise.resolve())})
    void staging.add('!a', [film('long.mov', 200 * MB)])
    await turn()
    staging.setSize('!a', '1080')
    letGo()
    await turn()
    expect(only().refused).toBeNull()
    await works[0].make()
    expect(only()).toMatchObject({refused: null, video: {smaller: {name: '1080.mp4'}}})
    staging.clear('!a')
  })

  it('isn’t an answer any more once it was given up, or after the first of several', async () => {
    let fails = true
    const {staging, sent, works} = setUp({answered: async name => { if (name === 'two sent' && fails) throw new Error('no connection') }})
    const message = {eventId: '$1'} as Message
    void staging.add('!a', [film()])
    void staging.send('!a', message)
    await turn()
    staging.bringBack('!a')
    staging.clear('!a')
    await turn()
    void staging.add('!a', [film(), file('two')])
    void staging.send('!a')
    await turn()
    await works[1].make()
    await vi.waitFor(() => expect(staging.of('!a')).toMatchObject({error: 'no connection', behind: 'away'}))
    fails = false
    await staging.send('!a')
    expect(sent.map(([name, {replyTo}]) => [name, replyTo])).toEqual([['1080.mp4', undefined], ['two', undefined]])
  })

  it('is still that answer, or none, when the text box is about something else by then', async () => {
    let fails = true
    const {staging, sent, works} = setUp({answered: async name => { if (/sent$/.test(name) && fails) throw new Error('no connection') }})
    const [first, second] = [{eventId: '$1'}, {eventId: '$2'}] as Message[]
    for (const [i, to] of [first, undefined].entries()) {
      fails = true
      void staging.add('!a', [film()])
      const sending = staging.send('!a', to)
      await turn()
      await works[i].make()
      await sending
      expect(staging.of('!a')).toMatchObject({error: 'no connection', behind: 'away'})
      fails = false
      const answered = vi.fn()
      await staging.send('!a', second, answered)
      expect(answered).not.toHaveBeenCalled()
      expect(sent.at(-1)![1].replyTo).toBe(to)
    }
  })

  it('is still the answer after achat closed', async () => {
    const device = createDevice()
    const short = new File([new Uint8Array(MB)], 'short.mov', {type: 'video/quicktime'})
    const [first, second] = [{roomId: '!a', eventId: '$1', senderId: '@b:x', content: {url: 'secret'}, replyTo: {picture: {content: {source: 'secret'}}}}, {roomId: '!a', eventId: '$2', senderId: '@b:x'}] as unknown as Message[]
    const before = setUp({device})
    await before.staging.add('!a', [short])
    const answered = vi.fn(() => expect(JSON.stringify([...device.reopen().saved('files-answer')]), 'before the text box lets go').toContain('$1'))
    void before.staging.send('!a', first, answered)
    await turn()
    expect(answered).toHaveBeenCalled()
    expect(JSON.stringify([...device.reopen().saved('files-answer')])).not.toContain('secret')
    const after = setUp({device})
    await after.staging.loaded
    await turn()
    await after.works[0].make(1000)
    await after.staging.send('!a', second)
    expect(after.sent.map(([, {replyTo}]) => (replyTo as Message).eventId)).toEqual(['$1'])
    expect(device.reopen().saved('files-answer').size).toBe(0)
    before.staging.bringBack('!a')
    before.staging.clear('!a')
  })

  it('keeps its caption when achat closed and something was added since, which goes without', async () => {
    const device = createDevice()
    const before = setUp({device})
    await before.staging.add('!a', [new File([new Uint8Array(MB)], 'short.mov', {type: 'video/quicktime'})], {body: 'our walk'})
    void before.staging.send('!a')
    await turn()
    await before.staging.add('!a', [file('photo')])
    const after = setUp({device})
    await after.staging.loaded
    await turn()
    const sending = after.staging.send('!a')
    await turn()
    await after.works[0].make(1000)
    await sending
    expect(after.sent.map(([name, {caption}]) => [name, caption])).toEqual([['1080.mp4', 'our walk'], ['photo', undefined]])
    before.staging.bringBack('!a')
    before.staging.clear('!a')
  })

  it('is taken out only from where it’s shown', async () => {
    const {staging} = setUp()
    void staging.add('!a', [film()])
    void staging.send('!a')
    await turn()
    expect(staging.of('!a').behind).toBe('away')
    staging.clear('!a')
    expect(staging.of('!a').items).toHaveLength(1)
    staging.bringBack('!a')
    staging.clear('!a')
    expect(staging.of('!a').items).toEqual([])
  })

  it.each([[null], [{ids: 'x'}], [{ids: [1], to: {eventId: 5}}]])('makes nothing of an answer that can’t be read (%j)', async kept => {
    const device = createDevice()
    device.reopen().save('files-answer', '!a', kept)
    const {staging, sent} = setUp({device})
    await staging.loaded
    void staging.add('!a', [file('one')])
    await staging.send('!a')
    expect(sent.map(([, {replyTo}]) => replyTo)).toEqual([undefined])
    expect(device.reopen().saved('files-answer').size).toBe(0)
  })

  it('takes no answer along to what was added after it, once it’s taken out', async () => {
    const {staging, sent} = setUp()
    const [first, second] = [{eventId: '$1'}, {eventId: '$2'}] as Message[]
    void staging.add('!a', [film()])
    const sending = staging.send('!a', first)
    await turn()
    void staging.add('!a', [file('later')])
    staging.remove('!a', staging.of('!a').items[0].id)
    await sending
    await staging.send('!a', second)
    expect(sent.map(([name, {replyTo}]) => [name, replyTo])).toEqual([['later', second]])
  })

  it('is planned again if it only turns out later what the server takes', async () => {
    let limit: number | null = null
    const {staging, works, sent} = setUp({limit: async () => limit})
    void staging.add('!a', [Object.defineProperty(film('long.mov', 900 * MB), 'size', {value: 900 * MB})])
    await turn()
    limit = LIMIT
    await works[0].make(150 * MB)
    expect(works).toHaveLength(2)
    await works[1].make(80 * MB)
    await staging.send('!a')
    expect(sent.map(([name]) => name)).toEqual([`${works[1].height}.mp4`])
  })

  it('in a thread is made there, and not by the whole chat as well', async () => {
    const device = createDevice()
    const inThread = () => ({reopen: () => createThreads(standIn({drafts: device.reopen()}), () => ({}) as never, {} as never).in('!a', '$t').drafts}) as typeof device
    const short = () => new File([new Uint8Array(MB)], 'short.mov', {type: 'video/quicktime'})
    const before = setUp({device: inThread()})
    void before.staging.add('!a', [short()])
    await turn()
    expect(before.works).toHaveLength(1)
    const whole = setUp({device})
    await whole.staging.loaded
    await turn()
    expect(whole.staging.of('!a $t').items).toHaveLength(1)
    expect(whole.works).toHaveLength(0)
    const after = setUp({device: inThread()})
    await after.staging.loaded
    await turn()
    expect(after.works).toHaveLength(1)
    for (const {staging} of [before, after]) staging.clear('!a') // or it would go on in the next test
  })

  it('that’s too large is only refused as it is', async () => {
    saveVideoSize('original')
    const {staging, works, only, sent} = setUp()
    void staging.add('!a', [film('long.mov', 200 * MB)])
    await turn()
    expect(only().refused).toBe('long.mov is too large.')
    expect(works).toEqual([])
    staging.setSize('!a', '1080')
    await turn()
    expect(only().refused).toBeNull()
    await works[0].make()
    await staging.send('!a')
    expect(sent.map(([name]) => name)).toEqual(['1080.mp4'])
  })

  it('that’s barely too large goes out smaller, however little that saves', async () => {
    const {staging, works, sent} = setUp()
    void staging.add('!a', [film('long.mov', LIMIT + 1)])
    await turn()
    await works[0].make(0.9 * LIMIT)
    await staging.send('!a')
    expect(sent.map(([name]) => name)).toEqual(['1080.mp4'])
  })

  it('goes as it is if that fails, saves little, or can’t be done here', async () => {
    const {staging, works, sent} = setUp()
    void staging.add('!a', [film('1.mov'), film('2.mov')])
    await turn()
    await works[0].fail()
    await works[1].make(39 * MB)
    await staging.send('!a')
    expect(sent.map(([name]) => name)).toEqual(['1.mov', '2.mov'])
    const other = setUp({readable: false})
    void other.staging.add('!a', [film()])
    await other.staging.send('!a')
    expect(other.sent.map(([name]) => name)).toEqual(['walk.mov'])
    expect(other.works).toEqual([])
  })

  it('goes as it is, and says why, where Safari is stuck', async () => {
    const look = vi.fn(() => Promise.reject(new Stuck()))
    const first = setUp({look})
    void first.staging.add('!a', [film()])
    await first.staging.send('!a')
    expect(first.sent.map(([name]) => name)).toEqual(['walk.mov'])
    void first.staging.add('!a', [film('long.mov', 200 * MB)])
    await turn()
    expect(first.only()).toMatchObject({isStuck: true, refused: 'long.mov is too large.', video: null})
    first.staging.clear('!a')
    const second = setUp()
    void second.staging.add('!a', [film()])
    await turn()
    await second.works[0].fail(new Stuck())
    expect(second.only()).toMatchObject({isStuck: true, video: {failed: true}})
    second.staging.setSize('!a', '720')
    expect(second.only().isStuck).toBe(false)
    second.staging.clear('!a')
  })

  it('stays hidden', async () => {
    const {staging, works, only} = setUp()
    void staging.add('!a', [hide(film())])
    await turn()
    await works[0].make()
    expect(isHidden(only().video!.smaller!)).toBe(true)
  })

  it('stops when it’s taken out, and achat may start again', async () => {
    const {staging, works, only} = setUp()
    void staging.add('!a', [film()])
    await turn()
    staging.remove('!a', only().id)
    await turn()
    expect(works[0].signal.aborted).toBe(true)
    expect(mayInterrupt()).toBe(true)
  })

  it('says that it knows the place before it’s made', async () => {
    const {staging, only} = setUp({saysPlace: true})
    void staging.add('!a', [film()])
    await turn()
    expect(only().place).toBe('known')
  })

  it('shows again with what’s added meanwhile, which waits for its own Send', async () => {
    const {staging, sent, works} = setUp()
    void staging.add('!a', [film()])
    const sending = staging.send('!a')
    await turn()
    void staging.add('!a', [file('later')])
    expect(staging.of('!a').behind).toBe('added')
    expect(inDialog(staging.of('!a')).map(({file: {name}}) => name)).toEqual(['later'])
    await works[0].make()
    await sending
    expect(sent.map(([name]) => name)).toEqual(['1080.mp4'])
    expect(staging.of('!a')).toMatchObject({items: [{file: {name: 'later'}}], sending: false})
  })

  it('isn’t tried a third time by itself when achat closed twice while it was made', async () => {
    const device = createDevice()
    const first = setUp({device})
    void first.staging.add('!a', [new File([new Uint8Array(MB)], 'short.mov', {type: 'video/quicktime'})]) // which can really be kept
    await turn()
    expect(first.works).toHaveLength(1)
    const second = setUp({device})
    await second.staging.loaded
    await turn()
    expect(second.works).toHaveLength(1)
    const third = setUp({device})
    await third.staging.loaded
    await turn()
    expect(third.works).toHaveLength(0)
    expect(third.only().video).toMatchObject({failed: true})
    third.staging.setSize('!a', '720')
    await turn()
    await third.works[0].make(1000)
    expect(third.only().video).toMatchObject({failed: false, smaller: {name: '720.mp4'}})
    expect(third.device.reopen().saved('video-tries').size).toBe(0)
  })
})

describe('a photo that can be smaller', () => {
  const photo = (name: string, size = 4_000_000) => Object.defineProperty(new File([name], name, {type: 'image/jpeg'}), 'size', {value: size})
  const setUp = ({device = createDevice(), place = 'none' as PlaceIn, most = Infinity} = {}) => {
    const works: {file: File; signal: AbortSignal; begin: () => void; end: () => void; make: () => Promise<void>; leave: () => Promise<void>}[] = []
    /** `place` is that of the originals. */
    const looks = {placeOf: async ({name}: File): Promise<PlaceIn> => (name.includes(' ') ? 'none' : place)}
    const whileSending = {act: () => {}}
    const looked: string[] = []
    const sent: [string, boolean | undefined][] = []
    const staging = createStaging({drafts: device.reopen(), attachments: {
      smallerPhotos: (file: File, signal: AbortSignal, onWork: (isAtWork: boolean) => void) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('stopped')))
        const answer = (made: object | null) => async () => {
          onWork(false)
          resolve(made)
          await turn()
        }
        works.push({file, signal, begin: () => onWork(true), end: () => onWork(false), make: answer({high: photo(`${file.name} high`, 1_000_000), small: photo(`${file.name} small`, 300_000)}), leave: async () => {
          resolve(null)
          await turn()
        }})
      }),
      refusal: async ({name, size}: File) => (size > most ? `${name} is too large.` : null),
      location: {look: (file: File) => { looked.push(file.name); return looks.placeOf(file) }, isKept: async () => false},
      send: async (_: string, {file: {name}, spoiler}: OutgoingAttachment) => {
        sent.push([name, spoiler])
        whileSending.act()
      },
    } as never})
    return {staging, works, looks, looked, sent, whileSending, items: () => staging.of('!a').items}
  }
  const turn = () => new Promise(resolve => setImmediate(resolve))
  beforeEach(() => localStorage.clear())

  it('goes out in high quality, unless somebody chose another size', async () => {
    const {staging, works, looked, sent} = setUp()
    void staging.add('!a', [photo('one'), photo('two')])
    const sending = staging.send('!a')
    await turn()
    expect(sent, 'they’re still being made').toEqual([])
    expect(staging.of('!a')).toMatchObject({checking: true, behind: null})
    await works[0].make()
    await works[1].make()
    await sending
    expect(sent.map(([name]) => name)).toEqual(['one high', 'two high'])
    expect(looked, 'the originals go nowhere').toEqual(['one high', 'two high'])
    savePhotoSize('small')
    void staging.add('!a', [photo('three')])
    await works[2].make()
    await staging.send('!a')
    expect(sent.at(-1)![0]).toBe('three small')
  })

  it('waits for nothing where the original is chosen, and is made for another size chosen meanwhile', async () => {
    savePhotoSize('original')
    const {staging, works, sent, items} = setUp()
    void staging.add('!a', [photo('one')])
    await staging.send('!a')
    expect(sent).toEqual([['one', false]])
    void staging.add('!a', [photo('two')])
    await turn()
    staging.setPhotoSize('!a', 'small')
    const sending = staging.send('!a')
    await turn()
    expect([works[1].signal.aborted, sent.length]).toEqual([true, 1])
    await works[2].make()
    await sending
    expect(sent.at(-1)![0]).toBe('two small')
    void staging.add('!a', [photo('three')])
    await works[3].make()
    expect(items()[0].photo, 'for the list').not.toBeNull()
  })

  it('changes to another size at once, also after Send, and what’s asked about places is about what goes out', async () => {
    const {staging, works, sent, items} = setUp({place: 'unclear'})
    void staging.add('!a', [photo('one'), photo('two')])
    await works[0].make()
    await works[1].make()
    expect(items().map(({place}) => place)).toEqual(['none', 'none'])
    const sending = staging.send('!a')
    staging.setPhotoSize('!a', 'original')
    expect(items()[0].isChecked).toBe(false)
    await sending
    expect(staging.of('!a').error).toBe('Nothing was sent. First decide about one, two below.')
    expect(works, 'nothing is made anew').toHaveLength(2)
    staging.setPhotoSize('!a', 'small')
    await staging.send('!a')
    expect(sent.map(([name]) => name)).toEqual(['one small', 'two small'])
  })

  it('keeps its size once it’s on its way', async () => {
    const {staging, works, sent, whileSending} = setUp()
    void staging.add('!a', [photo('one'), photo('two')])
    await works[0].make()
    await works[1].make()
    whileSending.act = () => staging.setPhotoSize('!a', 'small')
    await staging.send('!a')
    expect(sent.map(([name]) => name)).toEqual(['one high', 'two high'])
  })

  it('has the place of what goes out, however late it’s known of another size', async () => {
    const {staging, works, looks, sent, items} = setUp()
    const answers: Record<string, (place: PlaceIn) => void> = {}
    looks.placeOf = ({name}) => new Promise(resolve => { answers[name] = resolve })
    void staging.add('!a', [photo('one')])
    await works[0].make()
    staging.setPhotoSize('!a', 'original')
    await turn()
    answers.one('unclear')
    await turn()
    answers['one high']('none')
    await turn()
    expect(items()[0]).toMatchObject({place: 'unclear', isChecked: true})
    await staging.send('!a')
    expect([sent, staging.of('!a').error]).toEqual([[], 'Nothing was sent. First decide about one below.'])
  })

  it('is looked at again if that failed or was ended, before anything goes out', async () => {
    const {staging, works, looks, looked, sent} = setUp()
    const {placeOf} = looks
    looks.placeOf = async () => { throw new Error('stopped') }
    void staging.add('!a', [photo('one')])
    await works[0].make()
    looks.placeOf = async file => (file.name === 'one high' ? 'unclear' : placeOf(file))
    await staging.send('!a')
    expect(looked).toEqual(['one high', 'one high', 'one high'])
    expect([sent, staging.of('!a').error]).toEqual([[], 'Nothing was sent. First decide about one below.'])
  })

  it('that the server won’t take is only refused as it is', async () => {
    const {staging, works, items} = setUp({most: 2_000_000})
    void staging.add('!a', [photo('one')])
    await works[0].make()
    expect(items()[0].refused).toBeNull()
    staging.setPhotoSize('!a', 'original')
    await turn()
    expect(items()[0].refused).toBe('one is too large.')
    staging.setPhotoSize('!a', 'high')
    await turn()
    expect(items()[0].refused).toBeNull()
  })

  it('goes as it is where that’s best, and stays hidden', async () => {
    const {staging, works, sent} = setUp()
    void staging.add('!a', [hide(photo('one')), hide(photo('two')), file('notes')])
    await works[0].leave()
    await works[1].make()
    expect(works).toHaveLength(2)
    await staging.send('!a')
    expect(sent).toEqual([['one', true], ['two high', true], ['notes', false]])
  })

  it('isn’t made any more once it’s taken out, nor a third time by itself when achat closed twice meanwhile', async () => {
    const device = createDevice()
    const first = setUp({device})
    void first.staging.add('!a', [photo('one'), photo('two')])
    await turn()
    first.staging.remove('!a', first.items()[1].id)
    expect(first.works.map(({signal}) => signal.aborted)).toEqual([false, true])
    first.works[0].begin()
    await first.works[0].leave() // given up, but the browser is still at it
    const second = setUp({device})
    await second.staging.loaded
    second.works[0].begin()
    const third = setUp({device})
    await third.staging.loaded
    expect(third.works).toEqual([])
    await third.staging.send('!a')
    expect(third.sent).toEqual([['one', false]])
  })

  it('counts only what never ended', async () => {
    const device = createDevice()
    for (let times = 0; times < 3; times++) {
      const {staging, works} = setUp({device})
      if (times) await staging.loaded
      else await staging.add('!a', [photo('one')])
      expect(works).toHaveLength(1)
      works[0].begin()
      await works[0].make()
    }
  })
})
