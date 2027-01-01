import {describe, expect, it, vi} from 'vitest'
import {createDevice} from '@/chat/drafts.testing'
import type {Message} from '@/chat/api'
import {createComposers, type ComposerMode} from './composers'

const message = {id: '1', eventId: '$1', roomId: 'a', senderId: '@b:x', content: {source: 'with a key'}, replyTo: {id: '$0', picture: {content: {source: 'with a key'}}}, linked: [{id: '$2', picture: {content: {source: 'with a key'}}}]} as unknown as Message
const mode = (id: string, more: Partial<ComposerMode> = {}): ComposerMode => ({id, message, label: id, ...more})
const reply = mode('reply', {replyTo: message, quote: 'what they said'})
const edit = mode('edit', {text: 'old words', mentions: []})
const arrives = async () => {}
const fails = () => Promise.reject(new Error('offline'))
const never = () => new Promise<void>(() => {})

it('keeps a draft for each room', () => {
  const composers = createComposers()
  composers.setText('a', 'half a thought')
  expect(composers.read('a').text).toBe('half a thought')
  expect(composers.read('b')).toMatchObject({text: '', mode: null})
})

it('puts the draft aside while a mode brings its own text, then gives it back', () => {
  const composers = createComposers()
  composers.setText('a', 'half a thought')
  composers.start('a', edit)
  composers.start('a', mode('edit', {text: 'other words'}))
  expect(composers.read('a').text).toBe('other words')
  composers.finish('a')
  expect(composers.read('a')).toMatchObject({text: 'half a thought', mode: null})
})

it('goes on with what is typed when a mode brings no text, and starts empty after sending', async () => {
  const composers = createComposers()
  composers.setText('a', ' half a thought ')
  composers.start('a', reply)
  expect(composers.read('a').text).toBe(' half a thought ')
  const act = vi.fn(arrives)
  await composers.send('a', act)
  expect(act).toHaveBeenCalledWith({body: 'half a thought', mentions: []}, reply)
  expect(composers.read('a')).toMatchObject({text: '', mode: null})
  await composers.send('a', act)
  expect(act, 'nothing to send').toHaveBeenCalledOnce()
})

it('tells listeners about each change', () => {
  const composers = createComposers()
  const listener = vi.fn()
  const stop = composers.subscribe(listener)
  composers.setText('a', 'x')
  stop()
  composers.setText('a', 'y')
  expect(listener).toHaveBeenCalledTimes(1)
})

it('remembers who is mentioned in a draft, also while something else is being edited', async () => {
  const composers = createComposers()
  const [ann, bob] = [{userId: '@ann:x', text: '@Ann'}, {userId: '@bob:x', text: '@Bob'}]
  composers.setText('a', 'ask @Ann')
  composers.mention('a', ann)
  composers.start('a', mode('edit', {text: 'hi @Bob', mentions: [bob]}))
  expect(composers.read('a').mentions, 'one text’s mentions are not the other’s').toEqual([bob])
  await composers.send('a', arrives)
  expect(composers.read('a')).toMatchObject({text: 'ask @Ann', mentions: [ann]})
  const failing = composers.send('a', fails)
  expect(composers.read('a').mentions).toEqual([])
  await expect(failing).rejects.toThrow('offline')
  expect(composers.read('a')).toMatchObject({text: 'ask @Ann', mentions: [ann]})
})

it('gives back what didn’t send, without losing what was typed since', () => {
  const composers = createComposers()
  composers.setText('a', 'typed since')
  composers.restore('a', {body: 'didn’t send'}, null)
  expect(composers.read('a').text).toBe('didn’t send\ntyped since')

  composers.setText('a', 'my draft')
  composers.restore('a', {body: 'new words'}, edit)
  expect(composers.read('a')).toMatchObject({text: 'new words', mode: edit})
  composers.finish('a')
  expect(composers.read('a').text).toBe('my draft')

  composers.start('a', edit)
  composers.restore('a', {body: 'didn’t send'}, null)
  expect(composers.read('a').text).toBe('old words')
  composers.finish('a')
  expect(composers.read('a').text).toBe('didn’t send\nmy draft')
})

it('keeps everything in the box when a reply is cancelled after something didn’t send', () => {
  const composers = createComposers()
  composers.restore('a', {body: 'my answer'}, reply)
  expect(composers.read('a')).toMatchObject({text: 'my answer', mode: reply})
  composers.finish('a')
  expect(composers.read('a')).toMatchObject({text: 'my answer', mode: null})

  composers.start('a', reply)
  composers.setText('a', 'typed since')
  composers.restore('a', {body: 'didn’t send'}, null)
  composers.finish('a')
  expect(composers.read('a').text).toBe('didn’t send\ntyped since')
})

it('brings a change under way back as that change, when a swipe started a reply', () => {
  const composers = createComposers()
  composers.setText('a', 'my draft')
  composers.start('a', edit)
  composers.setText('a', 'new words')
  composers.start('a', reply)
  expect(composers.read('a')).toMatchObject({text: 'my draft', mode: reply})
  composers.finish('a')
  expect(composers.read('a')).toMatchObject({text: 'new words', mode: edit})
  composers.finish('a')
  expect(composers.read('a')).toMatchObject({text: 'my draft', mode: null})
})

describe('a change that was begun', () => {
  const begin = () => {
    const composers = createComposers()
    composers.setText('a', 'my draft')
    composers.start('a', edit)
    composers.setText('a', 'new words')
    return composers
  }
  it('goes on when it’s begun again, and goes out once', async () => {
    const composers = begin()
    composers.start('a', edit)
    expect(composers.read('a')).toMatchObject({text: 'new words', mode: edit})
    await composers.send('a', arrives)
    expect(composers.read('a')).toMatchObject({text: 'my draft', mode: null})
  })

  it('goes on after something else was begun, also a second time', async () => {
    const composers = begin()
    const other = mode('edit', {message: {...message, eventId: '$2'}, text: 'another'})
    for (const between of [reply, other]) {
      composers.start('a', between)
      composers.start('a', edit)
      expect(composers.read('a')).toMatchObject({text: 'new words', mode: edit})
    }
    await composers.send('a', arrives)
    expect(composers.read('a')).toMatchObject({text: 'my draft', mode: reply})
  })

  it('makes room for words that somebody else puts in for the same message, and comes back', () => {
    const composers = begin()
    composers.start('a', {...edit, text: ''})
    expect(composers.read('a').text).toBe('')
    composers.setText('a', 'refused words')
    composers.finish('a')
    expect(composers.read('a')).toMatchObject({text: 'new words', mode: edit})
  })
})

it('brings an answer back as that answer, when a message was changed in between', async () => {
  const composers = createComposers()
  composers.start('a', reply)
  composers.setText('a', 'yes')
  composers.start('a', edit)
  await composers.send('a', arrives)
  expect(composers.read('a')).toMatchObject({text: 'yes', mode: reply})
})

it('shows what was written for an answer when someone goes back to it from a change', () => {
  const composers = createComposers()
  composers.start('a', reply)
  composers.setText('a', 'yes')
  composers.start('a', edit)
  composers.start('a', reply)
  expect(composers.read('a')).toMatchObject({text: 'yes', mode: reply})
  composers.finish('a')
  expect(composers.read('a'), 'once').toMatchObject({text: 'yes', mode: null})
})

it('doesn’t send an answer that failed to somebody else, who is being answered by then', async () => {
  const composers = createComposers()
  const other = mode('reply', {message: {...message, eventId: '$2'}, label: 'someone else'})
  composers.start('a', reply)
  composers.setText('a', 'yes')
  const failing = composers.send('a', fails)
  composers.start('a', other)
  composers.setText('a', 'no')
  await failing.catch(() => {})
  expect(composers.read('a')).toMatchObject({text: 'no', mode: other})
  await composers.send('a', arrives)
  expect(composers.read('a')).toMatchObject({text: 'yes', mode: reply})
})

it('brings back an answer that failed as an answer, once a change to another message is done', async () => {
  const composers = createComposers()
  composers.start('a', reply)
  composers.setText('a', 'yes')
  const failing = composers.send('a', fails)
  composers.start('a', edit)
  await failing.catch(() => {})
  expect(composers.read('a').text).toBe('old words')
  composers.finish('a')
  expect(composers.read('a')).toMatchObject({text: 'yes', mode: reply})
})

// From here on: what's there after achat closed at that moment, without a word.

it('brings back the text, whom it mentions, and the message it answers', () => {
  const device = createDevice()
  const composers = createComposers(device.reopen())
  const ann = {userId: '@ann:x', text: '@Ann'}
  composers.start('a', reply)
  composers.setText('a', 'yes @Ann')
  composers.mention('a', ann)
  composers.setText('b', 'half a thought')
  const again = createComposers(device.reopen())
  expect(again.read('a')).toMatchObject({text: 'yes @Ann', mentions: [ann], mode: {id: 'reply', label: 'reply', quote: 'what they said'}})
  expect(again.read('a').mode!.replyTo).toMatchObject({eventId: '$1', senderId: '@b:x', content: {}})
  expect(JSON.stringify(again.read('a')), 'nor of a picture that it’s about').not.toContain('with a key')
  expect(again.read('b')).toMatchObject({text: 'half a thought', mode: null})
})

it('brings back a change to a message, and the draft beside it', async () => {
  const device = createDevice()
  const composers = createComposers(device.reopen())
  composers.setText('a', 'my draft')
  composers.start('a', edit)
  composers.setText('a', 'new words')
  const again = createComposers(device.reopen())
  const act = vi.fn(arrives)
  await again.send('a', act)
  expect(act).toHaveBeenCalledWith({body: 'new words', mentions: []}, expect.objectContaining({id: 'edit', message: expect.objectContaining({eventId: '$1'})}))
  expect(createComposers(device.reopen()).read('a')).toMatchObject({text: 'my draft', mode: null})
})

it('brings back what was on its way out, unless it’s known to have got there', async () => {
  const device = createDevice()
  const composers = createComposers(device.reopen())
  composers.setText('a', 'on its way')
  composers.start('a', reply)
  void composers.send('a', never)
  composers.setText('a', 'typed since')
  expect(composers.read('a').text).toBe('typed since')
  expect(createComposers(device.reopen()).read('a')).toMatchObject({text: 'on its way\ntyped since', mode: {id: 'reply'}})
  composers.setText('b', 'first')
  void composers.send('b', never)
  composers.setText('b', 'second')
  void composers.send('b', never)
  composers.setText('b', 'third')
  expect(createComposers(device.reopen()).read('b').text).toBe('first\nsecond\nthird')
  composers.setText('c', 'gone')
  await composers.send('c', arrives)
  composers.setText('d', 'came back')
  await composers.send('d', fails).catch(() => {})
  expect(createComposers(device.reopen()).read('d').text, 'once').toBe('came back')
  expect(createComposers(device.reopen()).read('c').text).toBe('')
})

it('leaves nothing on the device once there’s nothing left to send', async () => {
  const device = createDevice()
  const composers = createComposers(device.reopen())
  composers.setText('a', 'x')
  composers.setText('a', '')
  composers.start('a', reply)
  composers.finish('a')
  composers.setText('b', 'y')
  await composers.send('b', arrives)
  expect(device.isEmpty()).toBe(true)
})

it('makes the best of what another version of achat kept', () => {
  const device = createDevice()
  const drafts = device.reopen()
  drafts.save('text', 'a', {text: 'words', mode: {id: 'edit', message: null}, aside: {text: 'draft'}, mentions: [{userId: 1}, 7]})
  drafts.save('text', 'b', 'not even an object')
  drafts.save('text', 'c', {text: 5, leaving: [null, {text: 'sent?'}]})
  const composers = createComposers(device.reopen())
  expect(composers.read('a')).toMatchObject({text: 'words\ndraft', mode: null, mentions: []})
  expect(composers.read('b')).toMatchObject({text: '', mode: null})
  expect(composers.read('c')).toMatchObject({text: 'sent?', mode: null})
})

it('keeps a room’s text apart from each of its threads’, also after achat was closed', () => {
  const device = createDevice()
  const composers = createComposers(device.reopen())
  composers.setText('a', 'for the room')
  composers.in('$1').start('a', reply)
  composers.in('$1').setText('a', 'for the thread ')
  composers.in('$2').setText('a', ' ')
  const again = createComposers(device.reopen())
  expect([again.read('a').text, again.in('$1').read('a').text]).toEqual(['for the room', 'for the thread '])
  expect([again.read('a').mode, again.in('$1').read('a').mode?.label]).toEqual([null, 'reply'])
  const drafts = again.inThreads('a')
  expect(drafts).toEqual(new Map([['$1', 'for the thread']]))
  expect(again.inThreads('a'), 'or what shows them would never stop drawing').toBe(drafts)
  expect(again.inThreads('b')).toEqual(new Map())
})

it('sends from a thread what’s written there, and puts it back there if that fails', async () => {
  const composers = createComposers()
  const thread = composers.in('$1')
  thread.setText('a', 'yes')
  composers.setText('a', 'no')
  await expect(thread.send('a', fails)).rejects.toThrow('offline')
  expect(thread.read('a').text).toBe('yes')
  const act = vi.fn(arrives)
  await thread.send('a', act)
  expect(act).toHaveBeenCalledWith(expect.objectContaining({body: 'yes'}), null)
  expect([thread.read('a').text, composers.read('a').text]).toEqual(['', 'no'])
})

it('gives the same drafts in threads until something is written, for all the messages that ask', () => {
  const composers = createComposers()
  composers.in('$t').setText('a', 'in a thread')
  const before = composers.inThreads('a')
  expect([...before]).toEqual([['$t', 'in a thread']])
  composers.setText('a', 'not in a thread')
  expect(composers.inThreads('a')).toBe(before)
  composers.in('$t').setText('a', 'more')
  expect([...composers.inThreads('a')]).toEqual([['$t', 'more']])
})

it('takes all the words that wait along to another room, for no message, above what’s written there', () => {
  const device = createDevice()
  const composers = createComposers(device.reopen())
  const ann = {userId: '@ann:x', text: '@Ann'}
  composers.setText('a', 'for nobody')
  composers.start('a', mode('edit', {text: 'old words'}))
  composers.setText('a', 'new words')
  composers.start('a', reply)
  composers.setText('a', `${composers.read('a').text}\nan answer to @Ann`)
  composers.mention('a', ann)
  composers.setText('b', 'begun there')
  expect(composers.unsent('a').split('\n').toSorted()).toEqual(['an answer to @Ann', 'for nobody', 'new words'])
  expect([...composers.rooms()]).toEqual(['a', 'b'])
  composers.carry('a', 'b')
  for (const now of [composers, createComposers(device.reopen())]) {
    expect(now.read('b').text.split('\n')).toHaveLength(4)
    expect(now.read('b').text).toMatch(/begun there$/)
    expect(now.read('b')).toMatchObject({mode: null, mentions: [ann]})
    expect([now.read('a').text, now.read('a').mode, now.unsent('a')]).toEqual(['', null, ''])
    expect([...now.rooms()]).toEqual(['b'])
  }
})

it('leaves behind a change that nobody made anything of, and a thread takes only its own words', () => {
  const composers = createComposers()
  composers.start('a', edit)
  expect([composers.unsent('a'), composers.rooms().size]).toEqual(['', 0])
  composers.carry('a', 'b')
  expect(composers.read('b').text).toBe('')
  composers.setText('a', 'in the room')
  composers.in('$t').setText('a', 'in the thread')
  expect([...composers.rooms()]).toEqual(['a'])
  composers.in('$t').carry('a', 'b')
  expect([composers.read('b').text, composers.read('a').text, composers.in('$t').read('a').text]).toEqual(['in the thread', 'in the room', ''])
})

it('answers and changes nothing of another conversation, or what’s written here would go there', () => {
  const composers = createComposers(createDevice().reopen())
  const about = (roomId: string) => ({id: 'reply', label: 'Reply', message: {id: '1', eventId: '$1', roomId} as Message})
  expect(() => composers.start('!a:x', about('!b:x'))).toThrow('another conversation')
  expect(() => composers.start('!a:x', {...about('!a:x'), replyTo: about('!b:x').message})).toThrow('another conversation')
  expect(() => composers.in('$t').start('!a:x', about('!b:x'))).toThrow('another conversation')
  composers.in('$t').start('!a:x', about('!a:x'))
  expect(composers.in('$t').read('!a:x').mode?.id).toBe('reply')
  expect(composers.read('!a:x').mode).toBeNull()
})

describe('an answer to a message that isn’t here yet', () => {
  const other = mode('reply', {message: {...message, eventId: '$2'}})
  it('takes along what was begun, for no message or for another one, once it’s here', () => {
    for (const before of [null, other]) {
      const composers = createComposers()
      if (before) composers.start('a', before)
      composers.setText('a', 'half a')
      composers.answer('a', '$1')
      expect(composers.read('a')).toMatchObject({text: 'half a', mode: null, answers: '$1'})
      composers.setText('a', 'half a thought')
      composers.start('a', reply)
      expect(composers.read('a')).toMatchObject({text: 'half a thought', mode: reply, answers: null})
    }
  })

  it('leaves a begun change alone, which comes back after sending, cancelling or leaving', async () => {
    for (const end of ['send', 'finish', 'start'] as const) {
      const composers = createComposers()
      composers.setText('a', 'a draft')
      composers.start('a', edit)
      composers.setText('a', 'new words')
      composers.answer('a', '$1')
      expect(composers.read('a')).toMatchObject({text: 'a draft', mode: null})
      if (end === 'send') await composers.send('a', arrives)
      if (end === 'finish') composers.finish('a')
      if (end === 'start') {
        composers.start('a', reply)
        expect(composers.read('a')).toMatchObject({text: 'a draft', mode: reply})
        await composers.send('a', arrives)
      }
      expect(composers.read('a')).toMatchObject({text: 'new words', mode: edit, answers: null})
      composers.finish('a')
      expect(composers.read('a')).toMatchObject({text: end === 'finish' ? 'a draft' : '', mode: null})
    }
  })

  it('doesn’t lose what didn’t send meanwhile if a change is begun instead', async () => {
    const composers = createComposers()
    composers.answer('a', '$1')
    composers.setText('a', 'for one')
    let fail = () => {}
    const sending = composers.send('a', () => new Promise((_, reject) => { fail = () => reject(new Error('offline')) })).catch(() => {})
    composers.answer('a', '$2')
    fail()
    await sending
    composers.start('a', edit)
    composers.finish('a')
    expect(composers.read('a').text).toBe('for one')
  })

  it('is never an answer to another one, also if it didn’t send itself, or achat closed', async () => {
    for (const end of ['closes', 'fails'] as const) {
      const device = createDevice()
      let composers = createComposers(device.reopen())
      composers.start('a', other)
      composers.setText('a', 'for two')
      let fail = () => {}
      const sending = composers.send('a', () => new Promise((_, reject) => { fail = () => reject(new Error('offline')) })).catch(() => {})
      composers.answer('a', '$1')
      fail()
      await sending
      composers.setText('a', 'for one')
      if (end === 'closes') composers = createComposers(device.reopen())
      else await composers.send('a', fails).catch(() => {})
      expect(composers.read('a')).toMatchObject({text: 'for two', mode: {message: {eventId: '$2'}}})
      await composers.send('a', arrives)
      expect(composers.read('a')).toMatchObject({text: 'for one', mode: null})
    }
  })

  it('keeps a begun change also if achat closes before it’s here', () => {
    const device = createDevice()
    const composers = createComposers(device.reopen())
    composers.start('a', edit)
    composers.setText('a', 'new words')
    composers.answer('a', '$1')
    expect(createComposers(device.reopen()).read('a')).toMatchObject({text: 'new words', mode: {id: 'edit'}, answers: null})
  })

  it('doesn’t lose a draft that lay aside while an answer that didn’t send was in the box', async () => {
    const composers = createComposers()
    composers.start('a', reply)
    composers.setText('a', 'didn’t send')
    const sending = composers.send('a', fails).catch(() => {})
    composers.answer('a', '$2')
    await sending
    composers.setText('a', 'a draft')
    composers.finish('a')
    expect(composers.read('a')).toMatchObject({text: 'didn’t send', mode: reply})
    composers.answer('a', '$2')
    composers.start('a', edit)
    composers.finish('a')
    expect(composers.read('a').text).toBe('didn’t send\na draft')
  })

  it('ends a change that nothing was changed of', () => {
    const composers = createComposers()
    composers.start('a', edit)
    composers.answer('a', '$1')
    composers.finish('a')
    expect(composers.read('a')).toMatchObject({text: '', mode: null})
  })

  it('gets nothing of an answer or a change that didn’t send meanwhile, nor of one from before achat closed', async () => {
    for (const failed of [edit, other]) {
      const device = createDevice()
      const composers = createComposers(device.reopen())
      composers.start('a', failed)
      composers.setText('a', 'for another')
      let fail = () => {}
      const sending = composers.send('a', () => new Promise((_, reject) => { fail = () => reject(new Error('offline')) })).catch(() => {})
      composers.answer('a', '$1')
      composers.setText('a', 'for this')
      fail()
      await sending
      expect(composers.read('a')).toMatchObject({text: 'for this', mode: null, answers: '$1'})
      expect(createComposers(device.reopen()).unsent('a').split('\n').toSorted()).toEqual(['for another', 'for this'])
      await composers.send('a', arrives)
      expect(composers.read('a')).toMatchObject({text: 'for another', mode: failed})
    }
  })
})
