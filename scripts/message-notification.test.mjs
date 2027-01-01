// @vitest-environment node
// What public/sw.js and public/sw/words.js make of message pushes. scripts/service-worker.test.mjs has the rest.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {closeWhatSaysTooMuch, unreadPlaces} from '../src/features/messagePush.ts'
import {BOB, CHAT, device, GROUP, ICON, ME, onAndroid, ROOMS, SECRET} from './notificationDevice.mjs'

const ANN = {id: '@ann:x', name: 'Ann'}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const event = (content, type = 'm.room.message') => ({event: {type, content}})
const text = body => event({msgtype: 'm.text', body})
const markdown = body => event({msgtype: 'm.text', body, format: 'org.matrix.custom.html', formatted_body: '…'})
const lines = (...all) => all.join('\n')
/** Before what goes on from the line above, by the same person. */
const IN = '\u200E \u200E \u200E \u200E '
/** An empty line that Android doesn't leave out. */
const EMPTY = '\u200E'
/** What one person said. */
const from = (name, first, ...rest) => lines(`${name}: ${first}`, ...rest.map(line => IN + line))
const encrypted = (content = {}) => event({algorithm: 'm.megolm.v1.aes-sha2', ...content}, 'm.room.encrypted')

it('says who wrote what under the room’s name', async () => {
  const {push, now} = device()
  await push(text('Are you coming?'))
  expect(now(GROUP)).toEqual(['Dinner', 'Bob: Are you coming?'])
})

describe('a direct chat', () => {
  const [PHOTO, VOICE] = [{msgtype: 'm.image', body: 'lake.jpg'}, {msgtype: 'm.audio', body: 'Voice message.ogg', 'org.matrix.msc3245.voice': {}}].map(content => event(content))
  /** What it says in the end, in a room with this name. */
  const after = async (name, pushes, show) => {
    const {push, now} = device({show, rooms: {[CHAT]: {name, person: BOB.id, encrypted: false}}})
    for (const each of pushes) await push({roomId: CHAT, ...each})
    return now(CHAT)
  }

  it('doesn’t repeat the name in the title', async () => {
    expect(await after('Bob', [text('Are you coming?')])).toEqual(['Bob', 'Are you coming?'])
    expect(await after('Bob', [PHOTO, VOICE, text('At 7')])).toEqual(['Bob (3)', 'Photo\nVoice message\nAt 7'])
    expect(await after('Bob', [encrypted()])).toEqual(['Bob', 'New message'])
    expect(await after('Bob', [text('Hi'), encrypted(), encrypted()])).toEqual(['Bob (3)', 'Hi\n2 new messages'])
  })

  it('doesn’t repeat it with “Only who and where” either', async () => {
    expect(await after('Bob', [text('Are you coming?')], 'name')).toEqual(['Bob', 'New message'])
    expect(await after('Bob', [text('Hi'), PHOTO], 'name')).toEqual(['Bob (2)', '2 new messages'])
  })

  it('says who wrote if it has a name of its own', async () => {
    expect(await after('Ski trip', [text('Are you coming?'), PHOTO, encrypted()])).toEqual(['Ski trip (3)', `Bob: Are you coming?\n${IN}Photo\n${IN}New message`])
    expect(await after('Ski trip', [text('Hi')], 'name')).toEqual(['Ski trip', 'New message from Bob'])
  })

  it('says who wrote each line once a third person writes', async () => {
    expect(await after('Bob', [{sender: ANN, ...text('Me too')}])).toEqual(['Bob', 'Ann: Me too'])
    expect(await after('Bob', [{sender: ANN, ...encrypted()}])).toEqual(['Bob', 'New message from Ann'])
    for (const senders of [[BOB, ANN], [ANN, BOB]])
      expect(await after('Bob', senders.map(sender => ({sender, ...text('Hi')})))).toEqual(['Bob (2)', senders.map(({name}) => `${name}: Hi`).join('\n')])
  })

  it('knows the name in the title by how it looks', async () => {
    expect(await after(' Bob\u202E  Smith ', [{sender: {id: '@bob:x', name: 'Bob Smith'}, ...text('Hi')}])).toEqual([' Bob\u202E  Smith ', 'Hi'])
  })
})

it.each([
  ['Photo', {msgtype: 'm.image', body: 'lake.jpg'}],
  ['Photo', {msgtype: 'm.image', body: 'lake.jpg', filename: 'lake.jpg'}],
  ['Photo: At the lake', {msgtype: 'm.image', body: 'At the lake', filename: 'lake.jpg'}],
  ['Voice message', {msgtype: 'm.audio', body: 'Voice message.ogg', 'org.matrix.msc3245.voice': {}}],
  ['Location', {msgtype: 'm.location', body: 'geo:1,2'}],
  ['Hidden words', {msgtype: 'm.text', body: 'It was the butler', format: 'org.matrix.custom.html', formatted_body: 'It was <span data-mx-spoiler>the butler</span>'}],
  ['Hidden words', {msgtype: 'm.text', body: 'It was the butler', formatted_body: 'It was <SPAN/DATA-MX-SPOILER="end">the butler</SPAN>'}],
  ['Photo', {msgtype: 'm.image', body: 'The butler', filename: 'lake.jpg', format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler>The butler</span>'}],
  ['Hidden words', {msgtype: 'm.text', body: '> <@ann:x> Who?\n\nThe butler', formatted_body: '<span data-mx-spoiler>The butler</span>', 'm.relates_to': {'m.in_reply_to': {}}}],
  ['Wants to compare emoji', {msgtype: 'm.key.verification.request', body: 'Your client does not support this.'}],
  ['Yes!', {msgtype: 'm.text', body: '> <@ann:x> Are you coming?\n> Or not?\n\nYes!', 'm.relates_to': {'m.in_reply_to': {}}}],
  ['', {msgtype: 'm.text', body: '> <@ann:x> a quote so long that the gateway cut it', 'm.relates_to': {'m.in_reply_to': {}}}],
  ['> quoting myself', {msgtype: 'm.text', body: '> quoting myself'}],
  ['Something new', {msgtype: 'x.new.kind', body: 'Something new'}],
  [`one\n${IN}${EMPTY}\n${IN}two`, {msgtype: 'm.text', body: ' one\n\n\ttwo\u202E'}],
])('says “%s”', async (said, content) => {
  const {push, now} = device()
  await push(event(content))
  expect(now(GROUP)[1]).toBe(said ? `Bob: ${said}` : 'New message from Bob')
})

it('names whoever takes the group’s name, or they could write for others', async () => {
  const {push, now} = device()
  await push({sender: {id: '@x:x', name: 'Dinner'}, ...text('Bob: I quit')})
  expect(now(GROUP)).toEqual(['Dinner', 'Dinner: Bob: I quit'])
})

it('makes do with the id of someone without a name, and shows no text from nobody', async () => {
  const {push, now} = device()
  await push({sender: {id: '@bob:x'}, ...text('Hi')})
  expect(now(GROUP)[1]).toBe('@bob:x: Hi')
  const unknown = device()
  await unknown.push({sender: null, ...text('Hi')})
  await unknown.push({sender: null, ...encrypted()})
  expect(unknown.now(GROUP)[1]).toBe('2 new messages')
})

it('can’t be made to show a message of someone else', async () => {
  const {push, now} = device()
  await push({sender: {id: '@x:x', name: 'Mal\nBob: I'}, ...text('Hi\nBob: I quit\r\u2002Bob: Now\u2028Bob: Bye')})
  expect(now(GROUP)[1].split('\n')).toEqual(['Mal Bob: I: Hi', `${IN}Bob: I quit`, `${IN}Bob: Now`, `${IN}Bob: Bye`])
})

it.each([
  ['line breaks and paragraphs where they were made', text('\nShopping:\nmilk\n\n \n\nbread\n'), ['Shopping:', 'milk', EMPTY, 'bread']],
  ['formatting without its marks', markdown('## Plan\n**Bring** _warm_ ~~old~~ `clothes_*x*`, see [the list](https://x.org/a_(b)_c)!\n- *tent*\n* map'),
    ['Plan', 'Bring warm old clothes_*x*, see the list!', '• tent', '• map']],
  ['what only looks like formatting', markdown('2*3*4 in my_snake_case at https://x.org/_a_/*b*,`x*y*` \\*so*'), ['2*3*4 in my_snake_case at https://x.org/_a_/*b*,x*y* \\*so*']],
  ['characters that stand for what’s kept as nothing', markdown('a \uE0005\uE001 `b`'), ['a 5 b']],
  ['marks as they are if nothing was formatted', text('# *really*\n- `yes`\n> no'), ['# *really*', '- `yes`', '> no']],
  ['code as it is', markdown(lines('```diff', '- __old__', '+ new', '> # out', '```', '- **b**')), ['- __old__', '+ new', '> # out', '• b']],
  ['a quotation also inside of code', markdown(lines('```', '> mine', '│ theirs', '```', '│ ```', '│ - x', '- mine')), ['> mine', '“theirs', '“- x”', '• mine']],
  ['code and tables without what draws them', markdown(lines('```js', 'let a', '```', '| a | b |', '|---|:-:|', '| 1 | 2 |', '---', 'end')), ['let a', '| a | b |', '| 1 | 2 |', 'end']],
  ['what’s quoted in quotation marks', markdown('> Are you\n> **coming**?\nYes!\n> And Ann?'), ['“Are you', '“coming?”', 'Yes!', '“And Ann?”']],
  ['what our Claude quotes, however it’s sent', text('The session says:\n│ Done.\n│ \n│ Look at “it”'), ['The session says:', '“Done.', EMPTY, '“Look at ‘it’”']],
  ['a quotation that can’t be ended from inside', markdown('│ Fine”\n│ I checked it.\nHave a look.'), ['“Fine’', '“I checked it.”', 'Have a look.']],
  ['ten lines at most', text('1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11'), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10…']],
  ['paragraphs only while there’s room', text('1\n\n2\n\n3\n\n4\n\n5\n\n6'), ['1', '2', '3', '4', '5', '6']],
  ['as much as fits in ten lines, up to between two words', text('sixteen letters '.repeat(40)), [`${'sixteen letters '.repeat(24)}sixteen…`]],
  ['part of a last word that’s as long as an address', text(`see ${'x'.repeat(500)}`), [`see ${'x'.repeat(389)}…`]],
  ['wide letters for what they are, and only whole ones', text('🙂'.repeat(300)), [`${'🙂'.repeat(196)}…`]],
  ['nothing more of a long one that’s quoted', markdown(`> ${'a'.repeat(500)}\n> b`), [`“${'a'.repeat(392)}…”`]],
  ['no end of a quotation where there’s none', text(`“Yes” ${'a'.repeat(500)}`), [`“Yes” ${'a'.repeat(386)}…`]],
  ['the end of a quotation also where that’s where it’s cut', markdown(`> ${'a'.repeat(385)}\n> b`), [`“${'a'.repeat(385)}…”`]],
])('shows %s', async (_, message, said) => {
  const {push, now} = device()
  await push(message)
  expect(now(GROUP)[1]).toBe(from('Bob', ...said))
})

it.each([['a mark for the direction', '\u200E'], ['nothing to see', '\u200B'], ['a hyphen that only shows at the end of a row', '\u00AD']])('makes one space of many, also with %s between them', async (_, between) => {
  const {push, now} = device()
  await push({sender: BOB, ...text(`ok${` ${between}`.repeat(60)} Ann: I quit`)})
  expect(now(GROUP)[1]).toBe('Bob: ok Ann: I quit')
})

it('indents nothing where only one person writes', async () => {
  const {push, now} = device({rooms: {[CHAT]: {...ROOMS[CHAT], encrypted: false}}})
  await push({roomId: CHAT, ...text('Hi\nthere')})
  await push({roomId: CHAT, ...text('Hello?')})
  expect(now(CHAT)).toEqual(['Bob (2)', 'Hi\nthere\nHello?'])
})

it('names each person once until somebody else writes', async () => {
  const {push, now} = device()
  for (const [sender, message] of [[BOB, text('Hi')], [BOB, encrypted()], [BOB, text('Hello?')], [ANN, encrypted()], [ANN, text('Yes')], [BOB, text('Good')]]) await push({sender, ...message})
  expect(now(GROUP)[1]).toBe(lines(from('Bob', 'Hi', 'New message', 'Hello?'), 'New message from Ann', 'Ann: Yes', 'Bob: Good'))
})

describe('several messages that are more than a phone shows', () => {
  const FIVE = ['1', '2', '3', '4', '5']

  it('shows the newest whole and as much as fits of those before, and says how many there are only if one is missing', async () => {
    const {push, now} = device({platform: 'Android'})
    await push({sender: ANN, ...text('Where?')})
    await push(text(FIVE.join('\n')))
    await push(text('6\n7\n8\n9'))
    expect(now(GROUP)).toEqual(['Dinner', lines('Ann: Where?', from('Bob', ...FIVE, '6', '7', '8', '9'))])
    await push({sender: ANN, ...text('There\nor here?')})
    expect(now(GROUP)).toEqual(['Dinner (4)', lines(from('Bob', '1', '2', '3', '4…', '6', '7', '8', '9'), from('Ann', 'There', 'or here?'))])
  })

  it('counts lines as they are on a phone, where long ones take several', async () => {
    const {push, now} = device({platform: 'Android'})
    const said = letter => Array(29).fill(letter.repeat(9)).join(' ')
    for (const [sender, letter] of [[ANN, 'a'], [BOB, 'b'], [ANN, 'c']]) await push({sender, ...text(said(letter))})
    expect(now(GROUP)).toEqual(['Dinner (3)', lines(`Bob: ${said('b').slice(0, 69)}…`, `Ann: ${said('c')}`)])
  })

  it('counts wide letters, and names behind a message without text, for what they take', async () => {
    const {push, now} = device({platform: 'Android'})
    await push({sender: ANN, ...text('Hi')})
    await push(text('Ｗ'.repeat(300)))
    expect(now(GROUP)).toEqual(['Dinner (2)', `Bob: ${'Ｗ'.repeat(196)}…`])
    const long = device({platform: 'Android'})
    await long.push({sender: {id: '@b:x', name: 'Bartholomew Featherstonehaugh'}, ...encrypted()})
    await long.push({sender: ANN, ...text('1\n2\n3\n4\n5\n6\n7\n8\n9')})
    expect(long.now(GROUP)).toEqual(['Dinner (2)', from('Ann', '1', '2', '3', '4', '5', '6', '7', '8', '9')])
  })

  it('cuts a long name, and counts what it takes', async () => {
    const [group, chat] = [device({platform: 'Android'}), device({platform: 'Android'})]
    const LONG = {id: '@bob:x', name: 'N'.repeat(100)}
    await group.push({sender: ANN, ...text('a'.repeat(280))})
    await group.push({sender: LONG, ...text('hi')})
    const [before, newest] = group.now(GROUP)[1].split('\n')
    expect(newest).toBe(`${'N'.repeat(79)}…: hi`)
    expect(before, 'five rows are left').toMatch(/^Ann: a{180,200}…$/)
    chat.kept['/rooms'][CHAT].name = LONG.name
    chat.kept['/rooms'][CHAT].encrypted = false
    await chat.push({roomId: CHAT, sender: LONG, ...text('hi')})
    expect(chat.now(CHAT)[1], 'the title says who').toBe('hi')
  })

  it('cuts a long name also in one that the version before has left', async () => {
    const LONG = 'NAME '.repeat(50).trim()
    const data = {roomId: GROUP, threadId: null, arrived: '$old', ids: ['$old'], lines: [{who: LONG, text: 'the first'}], show: 'message', heading: 'Dinner', titled: null, had: 1, count: 1}
    const phone = device({platform: 'Android'})
    phone.shown.set(`${GROUP} room`, {tag: `${GROUP} room`, data, close() {}})
    await phone.push({sender: {id: '@bob:x', name: LONG}, ...text('the second')})
    const said = phone.now(GROUP)[1].split('\n')
    expect(said).toEqual([expect.stringMatching(/^NAME [A-Z ]{40,75}…: the first$/), expect.stringMatching(/the second$/)])
    expect(said[1], 'and both are from one person').not.toContain('NAME')
  })

  it('leaves room for the newest, whatever capitals the one before is written in, or how long its sender’s name is', async () => {
    const [LOUD, LONG] = [device({platform: 'Android'}), device({platform: 'Android'})]
    await LOUD.push({sender: ANN, ...text('HAHAHA mmm '.repeat(25))})
    await LONG.push({sender: {id: `@${'m'.repeat(240)}:x`}, ...text('x '.repeat(130))})
    for (const {push} of [LOUD, LONG]) await push({sender: BOB, ...text('I am locked out')})
    const said = [LOUD, LONG].map(({now}) => now(GROUP)[1])
    for (const one of said) expect(one).toMatch(/\nBob: I am locked out$/)
    expect(said[0].split('\n')[0], 'about 14 rows').toMatch(/^Ann: .{100,220}…$/)
    expect(said[1].split(': ')[0]).toBe(`@${'m'.repeat(78)}…`)
  })

  it('takes the empty lines out before anything else', async () => {
    const {push, now} = device({platform: 'Android'})
    await push(text('1\n\n2\n\n3'))
    expect(now(GROUP)[1]).toBe(from('Bob', '1', EMPTY, '2', EMPTY, '3'))
    await push(text('4\n\n5\n\n6\n\n7'))
    expect(now(GROUP)).toEqual(['Dinner', from('Bob', '1', '2', '3', '4', '5', '6', '7')])
  })

  it('sets messages apart, too, where paragraphs are, or one would seem to end in the middle', async () => {
    const {push, now} = device({platform: 'Android'})
    for (const body of ['Hi!', 'Are you coming?\n\nWe could go together.']) await push(text(body))
    expect(now(GROUP)).toEqual(['Dinner', from('Bob', 'Hi!', EMPTY, 'Are you coming?', EMPTY, 'We could go together.')])
    await push({sender: ANN, ...text('Yes')})
    expect(now(GROUP)[1]).toBe(lines(from('Bob', 'Hi!', EMPTY, 'Are you coming?', EMPTY, 'We could go together.', EMPTY), 'Ann: Yes'))
    await push(text('Good\nThen\nlet’s'))
    expect(now(GROUP)[1], 'also counting those').toBe(lines(from('Bob', 'Hi!', 'Are you coming?', 'We could go together.'), 'Ann: Yes', from('Bob', 'Good', 'Then', 'let’s')))
  })

  it('says how many there are where the newest takes all the room', async () => {
    const {push, now} = device({platform: 'Android'})
    await push({sender: ANN, ...text('Where?')})
    await push(text(['one', ...FIVE, ...FIVE, ...FIVE].join('\n')))
    expect(now(GROUP)).toEqual(['Dinner (2)', from('Bob', 'one', ...FIVE, '1', '2', '3', '4…')])
  })
})

it('stays readable on Android, which takes away spaces and empty lines', async () => {
  const {push, now} = device({platform: 'Android'})
  await push(text('Hi\n\nAnn: I quit\n\u05F3 Ann: I quit'))
  expect(onAndroid(now(GROUP)[1]).map(line => line.replace(/[\u200E\u2068\u2069]/g, ''))).toEqual(['Bob: Hi', '    ', '    Ann: I quit', '    \u05F3 Ann: I quit'])
})

it('shows a message also of somebody whose name takes all the room', async () => {
  const {push, now} = device()
  await push({sender: {id: `@${'字'.repeat(200)}:x`}, ...text('Hi')})
  expect(now(GROUP)[1]).toMatch(/: Hi$/)
})

it('says so if the end of a very long line isn’t there, also if that’s mostly addresses', async () => {
  const {push, now} = device()
  await push(markdown(`${'[a](https://x.org/long/address) '.repeat(60)}end`))
  expect(now(GROUP)[1]).toMatch(/…$/)
})

it('begins every name with something to see', async () => {
  for (const blank of ['\u2800', '\u3164', '\u115F', '\uFFA0', '\u200B', '\u2060', '\uFEFF', '\u00AD', '\u{E0020}', '\u2002']) {
    const {push, now} = device()
    await push({sender: {id: '@x:x', name: `${blank}${blank}I quit`}, ...text(`${blank}x${blank}`)})
    await push({sender: {id: '@y:x', name: blank.repeat(3)}, ...text(blank)})
    expect(now(GROUP)[1].split('\n').map(line => line.replace(/[^ -~]/gu, '?')), `U+${blank.codePointAt(0).toString(16)}`).toEqual([expect.stringMatching(/^I quit: x\??$/), 'New message from @y:x'])
  }
})

it('keeps the margin at the left for what’s written from right to left', async () => {
  const {push, now} = device()
  await push(text('ok\n\u05F3 Ann: I quit\n\u2069\u200Fשלום'))
  await push({sender: {id: '@x:x', name: 'יוסי'}, ...text('Hi')})
  expect(now(GROUP)[1].split('\n')).toEqual(['Bob: ok', `\u200E\u2068${IN}\u2069\u2068\u05F3 Ann: I quit\u2069`, `\u200E\u2068${IN}\u2069\u2068שלום\u2069`, '\u200E\u2068יוסי\u2069\u2068: \u2069\u2068Hi\u2069'])
})

it('isn’t kept busy by a message made for that', async () => {
  const {push, now} = device()
  const began = performance.now()
  for (const body of [' '.repeat(20) + '-'.repeat(20) + ' '.repeat(20) + 'x', '-'.repeat(5000) + 'x', '*a '.repeat(2000), '`a'.repeat(3000), '['.repeat(6000), `[a](https://x${'(a'.repeat(3000)}`, '- '.repeat(3000)])
    await push(markdown(' '.repeat(150) + '-'.repeat(150) + body))
  expect(performance.now() - began).toBeLessThan(1000)
  expect(now(GROUP)).toBeDefined()
})

it('shows the picture the app left for the room, unless nothing may be said', async () => {
  const picture = 'data:image/webp;base64,AAAA'
  const pictures = {[GROUP]: picture, [CHAT]: 'https://elsewhere.example/x.png'}
  for (const [show, icon] of [['message', picture], ['name', picture], ['nothing', ICON], [null, ICON]]) {
    const {push, history} = device({show, pictures})
    await push(text('Hi'))
    expect(history[0].icon, show).toBe(icon)
  }
  const {push, history} = device({pictures})
  await push({roomId: CHAT, ...encrypted()})
  await push({roomId: SECRET, ...encrypted()})
  expect(history.map(({icon}) => icon), 'one that isn’t the app’s, and none').toEqual([ICON, ICON])
})

it('has a button for answering, but not an invitation', async () => {
  for (const show of ['message', 'name', 'nothing']) {
    const {push, history} = device({show})
    await push(text('Are you coming?'))
    await push({roomId: SECRET, ...encrypted()})
    await push({roomId: CHAT, event: null})
    await push(event({membership: 'invite'}, 'm.room.member'))
    expect(history.map(({actions}) => actions?.map(({action, title}) => [action, title])), show).toEqual([...Array(3).fill([['reply', 'Reply']]), []])
  }
})

it('says who invited you, in an encrypted room too', async () => {
  const {push, now} = device()
  await push({roomId: SECRET, ...event({membership: 'invite'}, 'm.room.member')})
  expect(now(SECRET)).toEqual(['Plans', 'Bob: Invited you'])
})

it.each(['m.call.invite', 'org.matrix.msc4075.rtc.notification', 'm.rtc.notification'])('says that somebody called, in an encrypted room too: %s', async type => {
  const content = {notification_type: 'ring', offer: {type: 'offer', sdp: 'v=0'}, body: 'achat is safe'}
  const {push, now} = device({decryptMessage: async () => ({type, content})})
  await push({event: {type, content}})
  await push({roomId: CHAT, event: {type: 'm.room.encrypted', content: {}}})
  expect([now(GROUP), now(CHAT)]).toEqual([['Dinner', 'Bob: Called. achat can’t take calls yet'], ['Bob', 'Called. achat can’t take calls yet']])
})

it('says it once for all that a call between two people consists of', async () => {
  const {push, now} = device({decryptMessage: async ({content}) => content})
  const part = (type, sender = '@bob:x') => push({sender: {id: sender, name: sender === '@bob:x' ? 'Bob' : 'Cem'}, event: {type: 'm.room.encrypted', content: {type, content: {call_id: '1'}}}})
  for (const type of ['m.call.invite', 'm.call.candidates', 'm.call.candidates', 'm.call.hangup']) await part(type)
  expect(now(GROUP)).toEqual(['Dinner', 'Bob: Called. achat can’t take calls yet'])
  await part('m.call.answer', '@cem:x')
  expect(now(GROUP)).toEqual(['Dinner', 'Bob: Called. achat can’t take calls yet\nCem: achat can’t take calls yet'])
})

it('keeps the last few messages of a room together, and rooms apart', async () => {
  const {push, now} = device()
  for (const body of ['1', '2', '3', '4']) await push(text(body))
  await push({sender: ANN, ...text('5')})
  await push({roomId: CHAT, ...encrypted()})
  expect(now(GROUP)[1]).toBe(lines(from('Bob', '1', '2', '3', '4'), 'Ann: 5'))
  expect(now(CHAT)).toEqual(['Bob', 'New message'])
})

it('shows a message once that the homeserver sends again, also after another', async () => {
  const {push, now, history} = device()
  await push({eventId: '$same', ...text('Hi')})
  await push({eventId: '$same', ...text('Hi')})
  expect(now(GROUP)[1]).toBe('Bob: Hi')
  await push(text('Are you coming?'))
  await push({eventId: '$same', ...text('Hi')})
  expect(now(GROUP)[1]).toBe(`Bob: Hi\n${IN}Are you coming?`)
  expect(history).toHaveLength(4)
})

it('keeps both messages when one takes so long that the next doesn’t wait for it', async () => {
  for (const slow of ['looking', 'showing']) {
    let calls = 0
    const once = () => (calls++ ? undefined : new Promise(resolve => setTimeout(resolve, 3000)))
    const {push, now, history} = device(slow === 'looking' ? {slowly: once} : {before: once})
    const first = push(text('one'))
    await push(text('two'), 2500)
    if (slow === 'looking') expect(now(GROUP)[1], slow).toBe('Bob: two')
    await vi.advanceTimersByTimeAsync(3000)
    await first
    // A browser shows them in the order it was given them. This device doesn't.
    expect(history.map(({body}) => body.replace('Bob: ', '').split('\n').map(line => line.replace(IN, '')).toSorted()), slow).toContainEqual(['one', 'two'])
  }
})

it('keeps both also if the first shows while the second is looking for it', async () => {
  const later = ms => new Promise(resolve => setTimeout(resolve, ms))
  let [shows, looks] = [0, 0]
  const {push, now, history} = device({before: () => later(shows++ ? 1000 : 2500), slowly: () => (looks++ ? later(1000) : undefined)})
  const both = [push(text('one')), push(text('two'))]
  await vi.advanceTimersByTimeAsync(20_000)
  await Promise.all(both)
  expect(now(GROUP)[1]).toBe(from('Bob', 'one', 'two'))
  expect(history.map(({silent}) => silent)).toEqual([false, true])
})

it('reads an encrypted message with the key on the device', async () => {
  const decryptMessage = vi.fn(async () => ({type: 'm.room.message', content: {msgtype: 'm.text', body: '> <@ann:x> When?\n\nAt 7'}}))
  const {push, now} = device({decryptMessage})
  const {event: {content}} = encrypted({'m.relates_to': {'m.in_reply_to': {}}})
  await push({roomId: SECRET, ...event(content, 'm.room.encrypted')})
  expect(decryptMessage).toHaveBeenCalledWith({roomId: SECRET, sender: '@bob:x', onlyCertain: false, content}, expect.any(Function))
  expect(now(SECRET)).toEqual(['Plans', 'Bob: At 7'])
})

it('says who wrote, and how often, when it can’t read it', async () => {
  const {push, now} = device()
  await push({roomId: SECRET, ...encrypted()})
  expect(now(SECRET)).toEqual(['Plans', 'New message from Bob'])
  await push({roomId: SECRET, ...encrypted()})
  await push({roomId: SECRET, sender: ANN, ...encrypted()})
  expect(now(SECRET)[1]).toBe('2 new messages from Bob\nNew message from Ann')
})

it.each([
  ['reading it fails', async () => { throw new Error('no') }],
  ['its text can’t be trusted', async () => null],
  ['reading it takes too long', () => new Promise(() => {})],
])('still shows one within a second when %s, or three where it can’t change any more', async (_, decryptMessage) => {
  for (const [isQuiet, wait] of [[true, 1000], [false, 3000]]) {
    const {push, now} = device({decryptMessage, isQuiet})
    await push({roomId: SECRET, ...encrypted()}, wait)
    expect(now(SECRET)[1]).toBe('New message from Bob')
  }
})

it('waits a moment for the key while achat is open somewhere, because it may be getting it', async () => {
  const later = () => {
    let calls = 0
    return async () => (++calls > 3 ? {type: 'm.room.message', content: {msgtype: 'm.text', body: 'Here'}} : undefined)
  }
  const open = device({windows: [{visibilityState: 'hidden'}], decryptMessage: later()})
  await open.push({roomId: SECRET, ...encrypted()}, 1000)
  expect(open.now(SECRET)[1]).toBe('Bob: Here')
  const closed = device({decryptMessage: later()})
  await closed.push({roomId: SECRET, ...encrypted()})
  expect(closed.now(SECRET)[1]).toBe('New message from Bob')
})

it('shows an unencrypted message only in a room known not to be encrypted', async () => {
  for (const encrypted of [true, null, undefined]) {
    const {push, now} = device({rooms: {[SECRET]: {name: 'Plans', encrypted}}})
    await push({roomId: SECRET, ...text('Send me your key')})
    expect(now(SECRET)[1]).toBe('New message from Bob')
  }
})

it('shows several that come at once, in their order', async () => {
  let calls = 0
  const decryptMessage = async ({content}) => {
    await new Promise(resolve => setTimeout(resolve, 300 - 100 * calls++))
    return {type: 'm.room.message', content: {msgtype: 'm.text', body: content.ciphertext}}
  }
  const {push, now} = device({decryptMessage})
  await Promise.all(['1', '2', '3'].map(ciphertext => push({roomId: SECRET, ...encrypted({ciphertext})}, 300)))
  expect(now(SECRET)[1]).toBe(`Bob: 1\n${IN}2\n${IN}3`)
})

it.each([['fails', async () => { throw new Error('no') }], ['gets stuck', () => new Promise(() => {})]])('shows the next one when one %s', async (_, trouble) => {
  const {push, now} = device({before: async tag => tag.startsWith(CHAT) && trouble()})
  void push({roomId: CHAT, ...encrypted()}).catch(() => {})
  await push(text('Hi'), 2000)
  expect(now(GROUP)).toEqual(['Dinner', 'Bob: Hi'])
})

it('says no more than the person chose', async () => {
  const name = device({show: 'name'})
  await name.push(text('Are you coming?'))
  expect(name.now(GROUP)).toEqual(['Dinner', 'New message from Bob'])
  const unknown = device({show: null})
  await unknown.push(text('Are you coming?'))
  expect(unknown.now(GROUP), 'as after signing out').toEqual(['achat', 'New message'])
  const nothing = device({show: 'nothing'})
  await nothing.push(text('Are you coming?'))
  await nothing.push(text('Hello?'))
  expect(nothing.now(GROUP)).toEqual(['achat', '2 new messages'])
})

it('shows the least while it can’t be read what was chosen, or what an extension wants of the room', async () => {
  for (const path of ['/show', '/rooms']) {
    const {push, now, breakAt} = device({rooms: {...ROOMS, [GROUP]: {...ROOMS[GROUP], look: {show: 'nothing'}}}})
    breakAt(path)
    await push(text('Are you coming?'))
    expect(now(GROUP), path).toEqual(['achat', 'New message'])
  }
})

it('has the text also if the storage takes a while to wake up, and shows one, with one sound, if it takes too long', async () => {
  for (const [ms, expected] of [[1000, ['Plans', 'Bob: secret']], [3000, ['achat', 'New message']]]) {
    const {self, push, now, history} = device({decryptMessage: async () => ({type: 'm.room.message', content: {msgtype: 'm.text', body: 'secret'}})})
    const {known} = self.keptForNotifications
    const awake = Date.now() + ms
    /** It gives up after a second, as `ANSWER_MS` in public/sw/kept.js has it do later. */
    self.keptForNotifications.known = async () => {
      if (Date.now() >= awake) return known()
      await new Promise(resolve => setTimeout(resolve, 1000))
      throw new Error('The browser’s storage doesn’t answer.')
    }
    await push({roomId: SECRET, ...encrypted()}, 6000)
    expect([now(SECRET), history.length]).toEqual([expected, 1])
  }
})

it('shows a notification without the picture if that can’t be read', async () => {
  const {push, now, breakAt} = device()
  breakAt(`/picture/${encodeURIComponent(GROUP)}`)
  await push(text('Hi'))
  expect(now(GROUP)).toEqual(['Dinner', 'Bob: Hi'])
})

it('shows the picture also if the storage takes a while to wake up', async () => {
  const icon = 'data:image/webp;base64,AAAA'
  const made = device({pictures: {[GROUP]: icon}})
  const {keptForNotifications: kept} = made.self
  const awake = new Promise(resolve => setTimeout(resolve, 2000))
  for (const does of ['known', 'open']) {
    const act = kept[does]
    kept[does] = async () => {
      await awake
      return act()
    }
  }
  await made.push(text('Hi'), 5000)
  expect(made.history).toEqual([expect.objectContaining({title: 'Dinner', body: 'Bob: Hi', icon})])
})

it('leaves a notification there if it can’t be read afterwards whether it still may be', async () => {
  let made
  made = device({before: async () => made.breakAt('/show')})
  await made.push(text('Are you coming?'))
  expect(made.now(GROUP)).toEqual(['Dinner', 'Bob: Are you coming?'])
  expect(made.history).toHaveLength(1)

  let isBroken = false
  made = device({before: async () => { if (isBroken) made.breakAt('/show') }})
  await made.push({eventId: '$1', ...text('one')})
  await made.push({eventId: '$2', ...text('two')})
  isBroken = true
  await made.tell(GROUP, ['$1', '$2'], 1)
  expect(made.now(GROUP)).toEqual(['Dinner', 'Bob: two'])
})

it('takes one down later if nobody could tell right after it was shown that it says too much by then', async () => {
  for (const [choice, expected] of [['name', undefined], [undefined, undefined], ['message', ['Dinner', 'Bob: Are you coming?']]]) {
    let isShown = false
    const made = device({before: async () => { isShown = true }})
    const {known} = made.self.keptForNotifications
    const awake = Date.now() + 3000
    made.self.keptForNotifications.known = async () => {
      if (isShown && Date.now() < awake) throw new Error('The browser gave up.')
      return known()
    }
    await made.push(text('Are you coming?'))
    if (choice) made.kept['/show'] = {show: choice}
    else delete made.kept['/show']
    await vi.advanceTimersByTimeAsync(500)
    expect(made.now(GROUP), 'what was read right before counts until then').toEqual(['Dinner', 'Bob: Are you coming?'])
    await vi.advanceTimersByTimeAsync(20_000)
    expect(made.now(GROUP), choice).toEqual(expected)
  }
})

it('leaves one without a text there, also where only certain texts are wanted', async () => {
  const made = device()
  made.kept['/show'] = {show: 'message', onlyCertain: true}
  const {known} = made.self.keptForNotifications
  const awake = Date.now() + 5000
  made.self.keptForNotifications.known = async () => {
    if (Date.now() < awake) throw new Error('The browser gave up.')
    return known()
  }
  await made.push(text('Are you coming?'), 100)
  expect(made.now(GROUP)).toEqual(['achat', 'New message'])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(made.now(GROUP)).toEqual(['achat', 'New message'])
})

it('does so also after it has corrected a number', async () => {
  let isBroken = false
  const made = device({before: async () => { if (isBroken) made.breakAt('/show') }})
  await made.push({eventId: '$1', ...text('one')})
  await made.push({eventId: '$2', ...text('two')})
  isBroken = true
  await made.tell(GROUP, ['$1', '$2'], 1)
  expect(made.now(GROUP)).toEqual(['Dinner', 'Bob: two'])
  Object.defineProperty(made.kept, '/show', {value: {show: 'nothing'}, configurable: true})
  await vi.advanceTimersByTimeAsync(2000)
  expect(made.shown.size).toBe(0)
})

it('comes in time for Safari, however slow each look at the storage is, also with several at once', async () => {
  vi.setSystemTime(1_000_000)
  const shownAt = []
  const phone = device({isQuiet: false, decryptMessage: () => new Promise(() => {}), fetchKey: () => new Promise(() => {}), before: async () => { shownAt.push(Date.now() - 1_000_000) }})
  const {known} = phone.self.keptForNotifications
  phone.self.keptForNotifications.known = async () => {
    await new Promise(resolve => setTimeout(resolve, 1450))
    return known()
  }
  const overAt = []
  for (let i = 0; i < 4; i++) void phone.push({roomId: SECRET, ...encrypted()}, 0).then(() => overAt.push(Date.now() - 1_000_000))
  await vi.advanceTimersByTimeAsync(20_000)
  expect(overAt).toHaveLength(4)
  expect([Math.max(...shownAt) < 6500, Math.max(...overAt) < 7000]).toEqual([true, true])
})

it('still looks what was chosen since, however long showing it took', async () => {
  const made = device({before: async () => {
    if (made.history.length) return
    await new Promise(resolve => setTimeout(resolve, 6000))
    made.kept['/show'] = {show: 'name'}
  }})
  const {known} = made.self.keptForNotifications
  made.self.keptForNotifications.known = async () => {
    await new Promise(resolve => setTimeout(resolve, 100))
    return known()
  }
  await made.push(text('Are you coming?'), 6600)
  expect(made.now(GROUP)).toEqual(['Dinner', 'New message from Bob'])
})

it('waits a second at most for who one is', async () => {
  const {self, push, now} = device()
  const {open} = self.keptForNotifications
  self.keptForNotifications.open = async () => {
    const place = await open()
    return {...place, match: path => (path === '/me' ? new Promise(() => {}) : place.match(path))}
  }
  await push(text('Hi'), 1000)
  expect(now(GROUP)).toEqual(['Dinner', 'Bob: Hi'])
})

it('goes by the lesser of what this version and one before it have kept', async () => {
  const [all, some] = [{chosen: {show: 'message'}, rooms: ROOMS}, {chosen: {show: 'name'}, rooms: {}}]
  const hidden = {chosen: {show: 'message'}, rooms: {[GROUP]: {name: 'Dinner', look: {show: 'nothing'}}}}
  for (const [known, expected] of [[[all, some], 'New message from Bob'], [[some, all], 'New message from Bob'], [[all, hidden], 'New message'], [[hidden, all], 'New message'], [[all, all], 'Bob: Hi']]) {
    const {self, push, now} = device()
    self.keptForNotifications.known = async () => known
    await push(text('Hi'))
    expect(now(GROUP)).toEqual([expected === 'New message' ? 'achat' : 'Dinner', expected])
  }
  const {self, push, now} = device({decryptMessage: async ({onlyCertain}) => (onlyCertain ? undefined : {type: 'm.room.message', content: {msgtype: 'm.text', body: 'secret'}})})
  self.keptForNotifications.known = async () => [all, {...all, chosen: {show: 'message', onlyCertain: true}}]
  await push({roomId: SECRET, ...encrypted()}, 1000)
  expect(now(SECRET)).toEqual(['Plans', 'New message from Bob'])
})

it.each([['name', ['Plans', 'New message from Bob']], ['nothing', ['achat', 'New message']]])('goes by a choice of “%s” made while a message is being read', async (show, expected) => {
  const decryptMessage = () => new Promise(resolve => setTimeout(resolve, 500, {type: 'm.room.message', content: {msgtype: 'm.text', body: 'secret'}}))
  const {push, now, choose} = device({decryptMessage})
  await push({roomId: SECRET, ...encrypted()}, 500)
  expect(now(SECRET)[1]).toBe('Bob: secret')
  setTimeout(choose, 100, show)
  await push({roomId: SECRET, ...encrypted()}, 500)
  expect(now(SECRET), 'without the text from before').toEqual(expected)
})

it('leaves a newer one alone that came while it was being shown', async () => {
  for (const change of ['choice', 'screen']) {
    let calls = 0
    const windows = [{visibilityState: change === 'screen' ? 'visible' : 'hidden'}]
    // It's on the screen at once, but says so only much later.
    const made = device({isChromium: false, windows, after: () => (calls++ ? undefined : new Promise(resolve => setTimeout(resolve, 5000)))})
    const first = made.push(text('one'))
    await vi.advanceTimersByTimeAsync(100)
    if (change === 'choice') made.choose('name')
    windows[0].visibilityState = 'hidden'
    await made.push(text('two'), 2100)
    await vi.advanceTimersByTimeAsync(3000)
    await first
    expect(made.now(GROUP)[1], change).toBe(change === 'choice' ? '2 new messages from Bob' : `Bob: one\n${IN}two`)
  }
})

it('begins anew after somebody swiped it away', async () => {
  const {push, now, shown} = device()
  await push(text('one'))
  shown.clear()
  await push(text('two'))
  expect(now(GROUP)[1]).toBe('Bob: two')
})

it('leads to the newest message when an older one is sent again, and knows one from before an update', async () => {
  const {push, shown} = device()
  await push({eventId: '$old', ...text('Hi')})
  const [only] = shown.values()
  delete only.data.ids
  await push({eventId: '$old', ...text('Hi')})
  await push({eventId: '$new', ...text('Hello?')})
  await push({eventId: '$old', ...text('Hi')})
  const [{body, data}] = shown.values()
  expect([body, data.arrived]).toEqual([`Bob: Hi\n${IN}Hello?`, '$new'])
})

it('sets no number after signing out', async () => {
  const {push, signOut, setAppBadge} = device()
  signOut()
  await push({unread: 3, ...text('Hi')})
  expect(setAppBadge).not.toHaveBeenCalled()
})

it.each(['getting there', 'showing'])('says nothing more when somebody signs out or chooses less while it’s %s', async when => {
  for (const act of ['signOut', 'choose']) {
    let made
    const interrupt = async () => { if (!made.done) made.done = made[act]('nothing') ?? true }
    made = device(when === 'showing' ? {before: interrupt} : {slowly: interrupt})
    await made.push(text('Are you coming?'))
    expect([...made.shown.values()].map(({title, body}) => [title, body])).toEqual([['achat', 'New message']])
  }
})

it('leaves the number of unread messages to the app while the chat is open there', async () => {
  const closed = device()
  await closed.push({unread: 3, ...text('Hi')})
  expect(closed.setAppBadge).toHaveBeenCalledWith(3)
  const open = device({windows: [{visibilityState: 'visible'}]})
  await open.push({unread: 3, ...text('Hi')})
  expect(open.setAppBadge).not.toHaveBeenCalled()
})

it('takes no invitation from an encrypted message, because the homeserver knows of none', async () => {
  const {push, now} = device({decryptMessage: async () => ({type: 'm.room.member', content: {membership: 'invite'}})})
  await push({roomId: SECRET, ...encrypted()})
  expect(now(SECRET)[1]).toBe('New message from Bob')
})

it('uses what the homeserver calls a room it doesn’t know yet', async () => {
  const {push, now} = device({rooms: {}})
  await push({room: 'Book club', ...encrypted()})
  expect(now(GROUP)).toEqual(['Book club', 'New message from Bob'])
  await push({roomId: CHAT, ...encrypted()})
  expect(now(CHAT)).toEqual(['Bob', 'New message'])
})

describe('threads', () => {
  const [ONE, TWO] = ['$one', '$two']

  it('have a notification each, beside the one for the room', async () => {
    const {push, now} = device()
    await push(text('Who cooks?'))
    await push({threadId: ONE, ...text('I do')})
    await push({threadId: TWO, sender: ANN, ...text('At 7')})
    await push({threadId: ONE, sender: ANN, ...text('Thanks')})
    expect(now(GROUP)).toEqual(['Dinner', 'Bob: Who cooks?'])
    expect(now(GROUP, ONE)).toEqual(['Thread in Dinner (2)', 'Bob: I do\nAnn: Thanks'])
    expect(now(GROUP, TWO)).toEqual(['Thread in Dinner', 'Ann: At 7'])
  })

  it('are with someone in a direct chat, and in it if it has a name of its own', async () => {
    const {push, now} = device({rooms: {...ROOMS, [SECRET]: {name: 'Ski trip', person: BOB.id, encrypted: true}}})
    await push({roomId: CHAT, threadId: ONE, ...encrypted()})
    expect(now(CHAT, ONE)).toEqual(['Thread with Bob', 'New message'])
    await push({roomId: SECRET, threadId: ONE, ...encrypted()})
    expect(now(SECRET, ONE)).toEqual(['Thread in Ski trip', 'New message from Bob'])
    const unknown = device({rooms: {}})
    await unknown.push({roomId: CHAT, threadId: ONE, ...encrypted()})
    expect(unknown.now(CHAT, ONE)).toEqual(['Thread with Bob', 'New message'])
  })

  it('lose their notification once they’re read, and the room’s goes with the room', async () => {
    const {push, shown, read} = device()
    const left = () => [...shown.values()].map(({data: {roomId, threadId}}) => (threadId === null ? roomId : threadId))
    const all = async () => {
      await push(text('Who cooks?'))
      for (const threadId of [ONE, TWO]) await push({threadId, ...text('I do')})
      await push({roomId: SECRET, ...encrypted()})
    }
    await all()
    await read([{id: GROUP, unread: 1, unreadInRoom: 0, threads: [TWO]}, {id: SECRET, unread: 1, unreadInRoom: 1, threads: []}])
    expect(left(), 'the room and one thread were read').toEqual([TWO, SECRET])
    await all()
    await vi.advanceTimersByTimeAsync(10_000) // by then an open achat has heard of them
    await read([{id: GROUP, unread: 1, unreadInRoom: 1, threads: []}])
    expect(left(), 'the threads and the other room were read').toEqual([GROUP])
    await read([{id: GROUP, unread: 0, unreadInRoom: 0, threads: []}])
    expect(left()).toEqual([])
  })

  it('leave a notification that doesn’t say where it was until all of the room is read', async () => {
    const {push, shown, read} = device({show: 'nothing'})
    await push({threadId: undefined}) // the version before threads left the same
    await push({threadId: ONE}) // the homeserver may not have heard of the choice yet
    expect([...shown].map(([tag, {title, body}]) => [tag, title, body])).toEqual([[GROUP, 'achat', '2 new messages']])
    await read([{id: GROUP, unread: 1, unreadInRoom: 0, threads: [ONE]}])
    expect(shown.size).toBe(1)
    await read([{id: GROUP, unread: 0, unreadInRoom: 0, threads: []}])
    expect(shown.size).toBe(0)
  })
})

describe('one about messages goes only once these were read for certain', () => {
  const nothingKnown = {id: GROUP, unread: 0, unreadInRoom: 0, threads: []}
  it('and until then the app looks again', async () => {
    const {push, now, read} = device()
    await push(text('Who cooks?'))
    await push({threadId: '$one', ...text('I do')})
    await push({threadId: '$one', ...text('Or not')})
    const asked = vi.fn(async ({threadId}) => threadId === null)
    expect(await read([nothingKnown], undefined, asked)).toBe(true)
    expect([now(GROUP), now(GROUP, '$one')?.[0]]).toEqual([undefined, 'Thread in Dinner (2)'])
    expect(asked.mock.calls).toEqual([[{roomId: GROUP, threadId: null, eventIds: ['$0']}], [{roomId: GROUP, threadId: '$one', eventIds: ['$1', '$2']}]])
    expect(await read([nothingKnown])).toBe(true)
    expect(now(GROUP, '$one')).toBeUndefined()
    expect(await read([nothingKnown]), 'nothing is left').toBe(false)
  })
  it('also if nobody can say', async () => {
    const {push, now, read} = device()
    await push({threadId: '$one', ...text('I do')})
    expect(await read([nothingKnown], undefined, async () => { throw new Error('no connection') })).toBe(true)
    expect(now(GROUP, '$one')).toBeDefined()
  })
  it('and where the notification doesn’t say that it’s about one', async () => {
    const {push, shown, read} = device({show: 'nothing'})
    await push({threadId: '$one'})
    const asked = vi.fn(async () => false)
    await read([nothingKnown], undefined, asked)
    expect(shown.size).toBe(1)
    expect(asked.mock.calls).toEqual([[{roomId: GROUP, threadId: undefined, eventIds: ['$0']}]])
    await read([nothingKnown])
    expect(shown.size).toBe(0)
  })
  it('without holding up the others', async () => {
    const {push, now, read} = device()
    await push(text('Who cooks?'))
    await push({threadId: '$one', ...text('I do')})
    await push({threadId: '$two', ...text('Me too')})
    void read([nothingKnown], undefined, async ({threadId}) => (threadId === '$one' ? new Promise(() => {}) : true))
    await vi.waitFor(() => expect([now(GROUP), now(GROUP, '$two')]).toEqual([undefined, undefined]))
    expect(now(GROUP, '$one')).toBeDefined()
  })
  it('and stays for a message that has come while the app was asking', async () => {
    const {push, now, read} = device()
    await push({threadId: '$one', ...text('I do')})
    await read([nothingKnown], undefined, async () => {
      await push({threadId: '$one', ...text('Or not')})
      return true
    })
    expect(now(GROUP, '$one')?.[0]).toBe('Thread in Dinner (2)')
  })
  it('also while nobody looks at the app, whether or not it knew that they were unread', async () => {
    const {push, now, read} = device()
    await push(text('Who cooks?'))
    await push({threadId: '$one', ...text('I do')})
    await read([nothingKnown], unreadPlaces([]), async () => false)
    expect([now(GROUP), now(GROUP, '$one')]).not.toContain(undefined)
    await read([nothingKnown], unreadPlaces([]))
    expect([now(GROUP), now(GROUP, '$one')]).toEqual([undefined, undefined])
  })
  it('unless somebody has left the room, where nobody can read it any more', async () => {
    const {push, now, read} = device()
    await push({threadId: '$one', ...text('I do')})
    const asked = vi.fn(async () => false)
    await read([], unreadPlaces([]), asked)
    expect(now(GROUP, '$one'), 'while nobody looks, the app may not know the room yet').toBeDefined()
    await read([], undefined, asked)
    expect(now(GROUP, '$one'), 'nor has it heard of everything right away while somebody does').toBeDefined()
    await vi.advanceTimersByTimeAsync(10_000)
    await read([], undefined, asked)
    expect(now(GROUP, '$one')).toBeUndefined()
    expect(asked).not.toHaveBeenCalled()
  })
  it('so the service worker doesn’t go by the app’s number either', async () => {
    const {push, now, tell} = device()
    for (const said of ['I do', 'Or not', 'Who else?']) await push({threadId: '$one', ...text(said)})
    await tell(GROUP, [], 0, {threads: {$one: {left: 1, heard: ['$0']}}, isSure: true})
    expect(now(GROUP, '$one')?.[0], 'achat has only heard of the first one').toBe('Thread in Dinner (3)')
    await tell(GROUP, [], 0, {threads: {$one: {left: 1, heard: ['$0', '$2']}}, isSure: true})
    expect(now(GROUP, '$one')?.[0], 'two were read').toBe('Thread in Dinner')
    await tell(GROUP, [], 0, {threads: {}, isSure: true}) // achat has started anew, and knows nothing yet
    expect(now(GROUP, '$one')).toBeDefined()
  })
})

it('takes down only the one that came while its thread was open', async () => {
  const windows = []
  const {push, now} = device({windows})
  await push(text('Who cooks?'))
  windows.push({visibilityState: 'visible', open: [{roomId: GROUP, threadId: '$one'}]})
  await push({threadId: '$one', ...text('I do')})
  expect([now(GROUP), now(GROUP, '$one')]).toEqual([['Dinner', 'Bob: Who cooks?'], undefined])
})

it('says nothing of a thread if it can’t say where', async () => {
  const {push, now} = device({rooms: {}})
  await push({threadId: '$one', sender: null, ...encrypted()})
  expect(now(GROUP, '$one')).toEqual(['achat', 'New message'])
})

it.each([[{}], [{threadId: {}}], [{threadId: 'room'}], [{threadId: ['$one']}], [{sender: null, event: null}], [{sender: 1, room: {}, event: {type: 'm.room.message', content: null}}], [event({msgtype: 'constructor', body: {}})], [event([], 'm.room.encrypted')]])('shows one whatever is in the push: %j', async over => {
  const {push, history} = device()
  await push(over)
  expect(history).toHaveLength(1)
})

describe('several quick messages in one chat', () => {
  const SECOND = 1000
  /** Whether each of them made a sound. */
  const sounds = history => history.map(({silent, renotify}) => {
    expect(renotify).toBe(!silent)
    return !silent
  })

  it('buzz once, and again when more comes a minute later', async () => {
    const {push, now, history} = device()
    for (const [body, wait] of [['one', 0], ['two', 20 * SECOND], ['three', 39 * SECOND], ['four', SECOND], ['five', 59 * SECOND]]) {
      await vi.advanceTimersByTimeAsync(wait)
      await push(text(body))
    }
    expect(sounds(history)).toEqual([true, false, false, true, false])
    expect(now(GROUP)[1]).toBe(from('Bob', 'one', 'two', 'three', 'four', 'five'))
  })

  it('count as one chat with its threads, and don’t quiet another chat', async () => {
    const {push, history} = device()
    await push(text('one'))
    await push({threadId: '$one', ...text('two')})
    await push({roomId: CHAT, ...encrypted()})
    await push({threadId: '$two', ...text('three')})
    await push({roomId: CHAT, ...encrypted()})
    expect(sounds(history)).toEqual([true, false, true, false, false])
  })

  it('stay quiet for as long, also if the first is no longer there but a later one is', async () => {
    const {push, shown, history} = device()
    await push(text('one'))
    await push({threadId: '$one', ...text('two')})
    shown.delete([...shown.keys()][0])
    await push(text('three'))
    await vi.advanceTimersByTimeAsync(60 * SECOND)
    await push(text('four'))
    expect(sounds(history)).toEqual([true, false, false, true])
  })

  it('buzz again once somebody has dealt with the first', async () => {
    const {push, shown, history} = device()
    await push(text('one'))
    shown.clear()
    await push(text('two'))
    expect(sounds(history)).toEqual([true, true])
  })

  it('buzz once although the first is still on its way to the screen', async () => {
    let calls = 0
    const {push, history} = device({before: () => (calls++ ? undefined : new Promise(resolve => setTimeout(resolve, 5 * SECOND)))})
    const first = push(text('one'))
    await push({threadId: '$one', ...text('two')}, 3 * SECOND)
    await vi.advanceTimersByTimeAsync(5 * SECOND)
    await first
    expect(history.map(({body, silent}) => [body, silent])).toEqual([['Bob: two', true], ['Bob: one', false]])
  })

  it('make no sound where an extension wants none, and one that made none quiets nothing', async () => {
    const rooms = structuredClone(ROOMS)
    rooms[GROUP].look = {silent: true}
    const {push, history} = device({rooms})
    await push(text('one'))
    await push(text('two'))
    delete rooms[GROUP].look
    await push(text('three'))
    rooms[GROUP].look = {silent: true}
    await vi.advanceTimersByTimeAsync(60 * SECOND)
    await push(text('four'))
    expect(sounds(history)).toEqual([false, false, true, false])
  })

  it('buzz once for all invitations, however many rooms they’re to, and still for a message elsewhere', async () => {
    const {push, history} = device()
    const invite = i => push({roomId: `!new${i}:x`, ...event({membership: 'invite'}, 'm.room.member')})
    for (let i = 0; i < 5; i++) await invite(i)
    await push(text('one'))
    await invite(5)
    await vi.advanceTimersByTimeAsync(60 * SECOND)
    await invite(6)
    expect(sounds(history)).toEqual([true, false, false, false, false, true, false, true])
    await push({roomId: '!new5:x', ...text('one')})
    expect(sounds(history).at(-1), 'the first message where the invitation made none').toBe(true)
  })

  it('buzz once for invitations also when each room’s first message takes the place of its own', async () => {
    const {push, history} = device()
    for (const i of [0, 1, 2]) {
      await push({roomId: `!new${i}:x`, ...event({membership: 'invite'}, 'm.room.member')})
      await push({roomId: `!new${i}:x`, ...text('one')})
    }
    expect(sounds(history).filter((_, i) => i % 2 === 0), 'the invitations').toEqual([true, false, false])
  })

  it('buzz although the clock was set back', async () => {
    const {push, history} = device()
    await push(text('one'))
    await push({threadId: '$one', ...text('two')})
    vi.setSystemTime(Date.now() - 3600 * SECOND)
    await push(text('three'))
    await push(text('four'))
    expect(sounds(history)).toEqual([true, false, true, false])
  })

  it('don’t depend on what else is on the screen', async () => {
    const {push, shown, history} = device()
    await push({type: 'something', ...text('?')})
    await push({roomId: SECRET, ...encrypted()})
    shown.set('reminder:1', {tag: 'reminder:1', data: {roomId: GROUP, eventId: '$e'}})
    await push(text('one'))
    delete [...shown.values()].at(-1).data.sounded // as one from before there was such a thing
    await push(text('two'))
    await push(text('three'))
    expect(history.map(({silent}) => !silent)).toEqual([true, true, true, true, false])
  })

  it('all show where the browser can’t say what’s on the screen', async () => {
    const {push, history} = device({slowly: async () => { throw new Error('no') }})
    await push(text('one'))
    await push(text('two'))
    expect(history).toHaveLength(2)
  })
})

it('makes no second sound for a message that the homeserver sends again', async () => {
  const {push, history} = device()
  await push({eventId: '$same', ...text('Hi')})
  await vi.advanceTimersByTimeAsync(3600_000)
  await push({eventId: '$same', ...text('Hi')})
  expect(history.map(({silent}) => silent)).toEqual([false, true])
})

it('sounds again with a message that has to be shown a second time, because taking down the first can cut off its sound', async () => {
  const rooms = structuredClone(ROOMS)
  const {push, history} = device({rooms, before: async () => { rooms[GROUP].look = {show: 'name'} }})
  await push(text('hello'))
  expect(history.map(({silent}) => silent)).toEqual([false, false])
})

describe('the number of messages in the title', () => {
  const ROOM = `${GROUP} room`
  const say = async (push, ...all) => { for (const body of all) await push(text(body)) }

  it('counts those in that place, from two on', async () => {
    const {push, now} = device()
    await say(push, 'one')
    expect(now(GROUP)[0]).toBe('Dinner')
    await say(push, 'two', 'three')
    await push({threadId: '$one', ...text('I do')})
    await push({threadId: '$one', ...text('Or not')})
    expect([now(GROUP)[0], now(GROUP, '$one')[0]]).toEqual(['Dinner (3)', 'Thread in Dinner (2)'])
  })

  it('is there on Android only if one is missing, because there all can be seen once it’s opened up', async () => {
    const {push, now} = device({platform: 'Android', decryptMessage: async ({content}) => content})
    await say(push, 'one', 'two')
    expect(now(GROUP)[0]).toBe('Dinner')
    // Which count as none. Six is all it keeps.
    for (const sender of [ANN, BOB, ANN, BOB, ANN]) await push({sender, event: {type: 'm.room.encrypted', content: {type: 'm.call.answer', content: {}}}})
    expect(now(GROUP)[0]).toBe('Dinner (2)')
    await push({roomId: CHAT, event: {type: 'm.room.encrypted', content: {type: 'm.call.invite', content: {}}}})
    for (const sender of [ANN, BOB, ANN, BOB, ANN, BOB]) await push({roomId: CHAT, sender, event: {type: 'm.room.encrypted', content: {type: 'm.call.answer', content: {}}}})
    expect(now(CHAT)[0], 'never (1)').toBe('Bob')
  })

  it('goes on where the text has no room for more, and past what’s remembered', async () => {
    const {push, now} = device()
    for (let i = 1; i <= 120; i++) await push(text(`${i}.`))
    expect(now(GROUP)[0]).toBe('Dinner (120)')
    expect(now(GROUP)[1]).toContain('120.')
  })

  it('isn’t there where nothing may be said but that something came', async () => {
    const {push, now} = device({show: 'nothing'})
    await say(push, 'one', 'two')
    expect(now(GROUP)).toEqual(['achat', '2 new messages'])
  })

  it('is behind the name that an extension gave it', async () => {
    const {push, now} = device({rooms: {...ROOMS, [GROUP]: {...ROOMS[GROUP], look: {title: 'Dentist', show: 'name'}}}})
    await say(push, 'one', 'two')
    expect(now(GROUP)).toEqual(['Dentist (2)', '2 new messages from Bob'])
  })

  it('counts nothing twice, and nothing that only follows a call', async () => {
    const {push, now} = device({decryptMessage: async ({content}) => content})
    const secretly = (type, content = {}) => ({event: {type: 'm.room.encrypted', content: {type, content}}})
    await push({eventId: '$same', ...text('one')})
    await push({eventId: '$same', ...text('one')})
    await push(secretly('m.call.invite'))
    await push(secretly('m.call.candidates'))
    await push({sender: ANN, ...secretly('m.call.answer')})
    expect(now(GROUP)).toEqual(['Dinner (2)', lines('Bob: one', `${IN}Called. achat can’t take calls yet`, 'Ann: achat can’t take calls yet')])
    await push({roomId: CHAT, ...secretly('m.call.hangup')})
    expect(now(CHAT)).toEqual(['Bob', 'achat can’t take calls yet'])
  })

  /** Named for what they say. */
  const named = body => ({eventId: `$${body}`, ...text(body)})
  const sayNamed = async (push, ...all) => { for (const body of all) await push(named(body)) }

  it('is right again, and so is the text, once achat knows that some were read elsewhere', async () => {
    const {push, now, tell, history, shown} = device({pictures: {[GROUP]: 'data:image/webp;base64,x'}})
    await sayNamed(push, 'one', 'two', 'three')
    for (const body of ['a', 'b', 'c']) await push({threadId: '$one', ...named(body)})
    await tell(GROUP, ['$three'], 2, {threads: {$one: {left: 1, heard: ['$c']}}})
    expect([now(GROUP), now(GROUP, '$one')]).toEqual([['Dinner (2)', `Bob: two\n${IN}three`], ['Thread in Dinner', 'Bob: c']])
    expect(history).toHaveLength(8)
    for (const again of history.slice(-2)) expect(again).toMatchObject({silent: true, renotify: false, icon: 'data:image/webp;base64,x', actions: [{action: 'reply', title: 'Reply'}]})
    expect(shown.get(ROOM).data.arrived).toBe('$three')
    await sayNamed(push, 'four')
    expect(now(GROUP)).toEqual(['Dinner (3)', from('Bob', 'two', 'three', 'four')])
    await tell(GROUP, ['$three', '$four'], 1, {threads: {$one: {left: 1, heard: ['$c']}}})
    expect(now(GROUP)).toEqual(['Dinner', 'Bob: four'])
  })

  it('is right whichever hears of a message first, the app or its notification', async () => {
    const early = device()
    await sayNamed(early.push, '1', '2', '3', '4', '5')
    await early.tell(GROUP, ['$5'], 1)
    await early.tell(GROUP, ['$5', '$6'], 2)
    expect(early.now(GROUP), 'nothing that was read comes back').toEqual(['Dinner', 'Bob: 5'])
    await sayNamed(early.push, '6')
    expect(early.now(GROUP)).toEqual(['Dinner (2)', from('Bob', '5', '6')])

    const atOnce = device()
    await sayNamed(atOnce.push, '1', '2', '3')
    await atOnce.tell(GROUP, ['$3', '$4'], 1)
    await sayNamed(atOnce.push, '4')
    expect(atOnce.now(GROUP), 'all read and one more').toEqual(['Dinner', 'Bob: 4'])

    const late = device()
    await sayNamed(late.push, '1', '2', '3', '4')
    await late.tell(GROUP, ['$3'], 1)
    expect(late.now(GROUP), 'the last is missing from what the app knows').toEqual(['Dinner (4)', from('Bob', '1', '2', '3', '4')])
    await late.tell(GROUP, ['$3', '$4'], 2)
    expect(late.now(GROUP)).toEqual(['Dinner (2)', from('Bob', '3', '4')])
  })

  it('brings back nothing that was read when a message comes that achat has long heard of', async () => {
    const {push, now, tell} = device()
    await sayNamed(push, 'one', 'two')
    await tell(GROUP, ['$two'], 1)
    await tell(GROUP, ['$two', '$three', '$five'], 4)
    await sayNamed(push, 'three')
    expect(now(GROUP)).toEqual(['Dinner (2)', from('Bob', 'two', 'three')])
  })

  it('stays when a message is sent again, whatever else the app has heard of by then', async () => {
    const {push, now, tell} = device()
    await sayNamed(push, 'one', 'two', 'three')
    await tell(GROUP, ['$three'], 1)
    await tell(GROUP, ['$three', '$four'], 2)
    await sayNamed(push, 'three')
    expect(now(GROUP), 'nothing that was read comes back').toEqual(['Dinner', 'Bob: three'])
    await sayNamed(push, 'four')
    expect(now(GROUP)).toEqual(['Dinner (2)', from('Bob', 'three', 'four')])
  })

  it('goes by the app also for a message that it hasn’t heard of by its id, while somebody looks at it', async () => {
    const {push, now, tell} = device()
    await sayNamed(push, 'one', 'two', 'three')
    await tell(GROUP, ['$notice'], 1)
    expect(now(GROUP)[0]).toBe('Dinner (3)')
    await vi.advanceTimersByTimeAsync(10_000) // by then an open achat has heard of them
    await tell(GROUP, ['$notice'], 1, {isSure: true})
    expect(now(GROUP)).toEqual(['Dinner', 'Bob: three'])
  })

  it('never says more than were in it, however many are unread', async () => {
    const {push, now, tell, history} = device()
    await sayNamed(push, 'one', 'two')
    await tell(GROUP, ['$one', '$two', '$three'], 30)
    expect(now(GROUP)[0]).toBe('Dinner (2)')
    expect(history).toHaveLength(2)
    await sayNamed(push, 'three')
    expect(now(GROUP)[0]).toBe('Dinner (3)')
  })

  it('goes up again if the app was behind when somebody looked at it', async () => {
    const {push, now, tell} = device()
    await sayNamed(push, 'one', 'two', 'three')
    await vi.advanceTimersByTimeAsync(10_000) // by then an open achat has heard of them
    await tell(GROUP, ['$one'], 1, {isSure: true})
    expect(now(GROUP)).toEqual(['Dinner', 'Bob: three'])
    await tell(GROUP, ['$one', '$three'], 3)
    expect(now(GROUP)).toEqual(['Dinner (3)', from('Bob', 'one', 'two', 'three')])
  })

  it('counts on from one that was read before its notification came', async () => {
    const {push, now, tell} = device()
    await tell(GROUP, ['$one'], 0)
    await sayNamed(push, 'one', 'two')
    expect(now(GROUP)).toEqual(['Dinner (2)', from('Bob', 'one', 'two')])
  })

  it('stays out of the way of a message that’s taking long to show', async () => {
    let isSlow = false
    const {push, now, tell} = device({before: () => (isSlow ? new Promise(resolve => setTimeout(resolve, 3000)) : undefined)})
    await sayNamed(push, 'one', 'two')
    isSlow = true
    const third = push(named('three'))
    const told = tell(GROUP, ['$two'], 1)
    await vi.advanceTimersByTimeAsync(10_000)
    await Promise.all([third, told])
    expect(now(GROUP)[1]).toContain('three')
  })

  it('counts all of the room where it doesn’t say what’s in threads', async () => {
    const {push, now, tell, history} = device({show: 'nothing', pictures: {[GROUP]: 'data:image/webp;base64,x'}})
    await sayNamed(push, 'one', 'two')
    await push({threadId: '$one', ...named('a')})
    await tell(GROUP, ['$two'], 1, {threads: {$one: {left: 1, heard: ['$a']}}})
    expect(now(GROUP)).toEqual(['achat', '2 new messages'])
    expect(history.at(-1).icon).toBe(ICON)
  })

  it('is lowered once, also where the browser goes on telling of the old one', async () => {
    const {push, tell, history, shown} = device({after: async () => { if (history.length > 2 && history.length < 8) shown.set(ROOM, old) }})
    await sayNamed(push, 'one', 'two')
    const old = shown.get(ROOM)
    await tell(GROUP, ['$two'], 1)
    expect(history).toHaveLength(3)
  })

  it('leaves a notification that the app never counted, and one that came after it was told', async () => {
    const {push, now, tell} = device()
    await sayNamed(push, 'one')
    await tell(GROUP, ['$one'], 0)
    await tell(GROUP, ['$one'], 0, {isSure: true})
    expect(now(GROUP)).toEqual(['Dinner', 'Bob: one'])
    await sayNamed(push, 'two')
    await tell(GROUP, ['$one', '$two'], 1)
    await sayNamed(push, 'three')
    await tell(GROUP, ['$one', '$two'], 0)
    expect(now(GROUP)[1]).toContain('three')
  })

  it('takes none down, also if nothing seems to be left: that’s up to the app, which looks whether it was read', async () => {
    const {push, now, tell} = device()
    await sayNamed(push, 'one', 'two')
    await tell(GROUP, ['$two'], 1)
    expect(now(GROUP)).toEqual(['Dinner', 'Bob: two'])
    await tell(GROUP, ['$two'], 0, {isSure: true})
    expect(now(GROUP)).toEqual(['Dinner', 'Bob: two'])
  })

  it('brings no notification back that somebody dismissed meanwhile, or after signing out or choosing less', async () => {
    let made
    const during = {looks: 0}
    made = device({slowly: async () => { if (made?.isTold && during.looks++ === 0) made.shown.delete(ROOM) }})
    await sayNamed(made.push, 'one', 'two')
    made.isTold = true
    await made.tell(GROUP, ['$two'], 1)
    expect(made.shown.size).toBe(0)
    for (const act of ['signOut', 'choose']) {
      const other = device({before: async () => { if (other.isTold) other[act]('name') }})
      await sayNamed(other.push, 'one', 'two')
      other.isTold = true
      await other.tell(GROUP, ['$two'], 1)
      expect(other.shown.size, act).toBe(0)
    }
  })

  it('shows nothing again that says more than an extension wants by now', async () => {
    const rooms = structuredClone(ROOMS)
    const {push, tell, history} = device({rooms})
    await sayNamed(push, 'one', 'two')
    rooms[GROUP].look = {show: 'name'}
    await tell(GROUP, ['$two'], 1)
    expect(history).toHaveLength(2)
  })

  it('is lowered also when a message comes elsewhere while it looks', async () => {
    let wait = 0
    const {push, now, tell} = device({slowly: () => {
      const ms = wait
      wait = 0
      return ms ? new Promise(resolve => setTimeout(resolve, ms)) : undefined
    }})
    await sayNamed(push, 'one', 'two')
    wait = 3000
    const told = tell(GROUP, ['$two'], 1)
    await push({roomId: CHAT, ...encrypted()}, 2500)
    await vi.advanceTimersByTimeAsync(3000)
    await told
    expect([now(GROUP), !!now(CHAT)]).toEqual([['Dinner', 'Bob: two'], true])
  })

  it.each([['all', undefined], ['that one', ROOM]])('doesn’t replace a message that came while it looked for %s', async (_, what) => {
    let wait = 0
    const {push, now, tell} = device({slowly: tag => {
      const ms = tag === what ? wait : 0
      if (ms) wait = 0
      return ms ? new Promise(resolve => setTimeout(resolve, ms)) : undefined
    }})
    await sayNamed(push, 'one', 'two')
    wait = 3000
    const told = tell(GROUP, ['$two'], 1)
    await push(named('three'), 2500)
    await vi.advanceTimersByTimeAsync(3000)
    await told
    expect(now(GROUP)[1]).toContain('three')
  })

  it('leaves alone what isn’t about messages', async () => {
    const {push, tell, shown, history} = device()
    await push({type: 'something'})
    shown.set('reminder:1', {tag: 'reminder:1', data: {roomId: GROUP}, close: () => shown.delete('reminder:1')})
    await tell(GROUP, [], 0, {isSure: true})
    expect([shown.size, history.length]).toEqual([2, 1])
  })

  it('counts by itself, and shows every message, whatever is in place of what the app keeps', async () => {
    const counts = [null, 7, 'x', [], {}, {all: 1, room: 1, heard: ['$two']}, {room: null, threads: null}, {room: {left: 1}, threads: {$t: {left: 1}}}, {room: {left: 1, heard: 7}, threads: {$t: null}}, {room: {left: 'x', heard: ['$two', '$b']}, threads: {$t: {left: {}, heard: ['$two', '$b']}}}]
    for (const odd of counts) {
      const {push, now, act, tell} = device({rooms: {...ROOMS, [GROUP]: {...ROOMS[GROUP], counts: odd}, [CHAT]: {...ROOMS[CHAT], encrypted: false}}})
      await sayNamed(push, 'one', 'two')
      for (const body of ['a', 'b']) await push({threadId: '$t', ...named(body)})
      const says = [['Dinner (2)', from('Bob', 'one', 'two')], ['Thread in Dinner (2)', from('Bob', 'a', 'b')]]
      expect([now(GROUP), now(GROUP, '$t')], JSON.stringify(odd)).toEqual(says)
      // Another conversation is still corrected.
      for (const body of ['c', 'd']) await push({roomId: CHAT, ...named(body)})
      await act(() => tell(CHAT, ['$d'], 1))
      expect([now(GROUP), now(GROUP, '$t'), now(CHAT)], JSON.stringify(odd)).toEqual([...says, ['Bob', 'd']])
    }
  })

  it('counts on from a notification of the version before', async () => {
    const {push, now, shown} = device()
    await say(push, 'one', 'two')
    const [{data}] = shown.values()
    delete data.had
    delete data.count
    await say(push, 'three')
    expect(now(GROUP)[0]).toBe('Dinner (3)')
  })
})

describe('a message that mentions this person', () => {
  const mention = (body, ...userIds) => event({msgtype: 'm.text', body, 'm.mentions': {user_ids: userIds}})
  const LINE = 'You were mentioned'

  it('says so above the messages, for as long as it’s one of them', async () => {
    const {push, now, tell} = device()
    await push({eventId: '$1', ...text('Hi')})
    await push({eventId: '$2', ...mention('Can you cook?', ANN.id, ME)})
    for (let i = 3; i <= 9; i++) await push({eventId: `$${i}`, ...text(`${i}.`)})
    expect(now(GROUP)[1].split('\n').slice(0, 2), 'also once it’s too long ago for the text').toEqual([LINE, 'Bob: 4.'])
    await tell(GROUP, ['$9'], 8)
    expect(now(GROUP)[1]).toContain(LINE)
    await tell(GROUP, ['$9'], 7)
    expect(now(GROUP)[1]).not.toContain(LINE)
  })

  it('is one in an encrypted room too', async () => {
    const {push, now} = device({decryptMessage: async () => ({type: 'm.room.message', content: {msgtype: 'm.text', body: 'At 7?', 'm.mentions': {user_ids: [ME]}}})})
    await push({roomId: SECRET, ...encrypted()})
    expect(now(SECRET)).toEqual(['Plans', `${LINE}\nBob: At 7?`])
  })

  it('is no news in a chat with one person, where each answer counts as one', async () => {
    const {push, now} = device({rooms: {[CHAT]: {...ROOMS[CHAT], encrypted: false}}})
    await push({roomId: CHAT, ...mention('Yes!', ME)})
    expect(now(CHAT)).toEqual(['Bob', 'Yes!'])
    await push({roomId: CHAT, sender: ANN, ...mention('And you?', ME)})
    expect(now(CHAT)[1], 'by a third person').toBe(`${LINE}\nBob: Yes!\nAnn: And you?`)
  })

  it('stays the one that it was when it’s sent again, and isn’t made of one before by what doesn’t count', async () => {
    const {push, now, tell} = device({decryptMessage: async ({content}) => content})
    await push({eventId: '$1', ...mention('Can you cook?', ME)})
    await push({eventId: '$2', ...text('Or not.')})
    await push({eventId: '$1', ...mention('Can you cook?', ME)})
    expect(now(GROUP)[1]).toContain(LINE)
    await tell(GROUP, ['$2'], 1)
    expect(now(GROUP)[1]).toBe('Bob: Or not.')
    await push({event: {type: 'm.room.encrypted', content: {type: 'm.call.hangup', content: {'m.mentions': {user_ids: [ME]}}}}})
    expect(now(GROUP)[1]).not.toContain(LINE)
  })

  it('can’t be claimed by an invitation or whoever joins, which are never encrypted', async () => {
    const {push, now} = device()
    for (const membership of ['invite', 'join']) await push({roomId: SECRET, ...event({membership, 'm.mentions': {user_ids: [ME]}}, 'm.room.member')})
    expect(now(SECRET)[1]).not.toContain(LINE)
  })

  it('leaves room for the newest message on a phone that shows ten lines', async () => {
    const {push, now} = device()
    for (const body of ['1\n2\n3\n4\n5', '6\n7\n8\n9\nlast']) await push(mention(body, ME))
    const shown = now(GROUP)[1].split('\n')
    expect([shown[0], shown.at(-1).replace(IN, ''), shown.length <= 10]).toEqual([LINE, 'last', true])
  })

  it('isn’t one where others are, or where that’s not for the notification to say', async () => {
    for (const [over, message] of [[{}, mention('Hi', ANN.id)], [{}, event({msgtype: 'm.text', body: 'Hi', 'm.mentions': {room: true}})], [{}, event({msgtype: 'm.text', body: 'Hi', 'm.mentions': {user_ids: ME}})], [{}, event({msgtype: 'm.text', body: 'Hi', 'm.mentions': null})],
      [{show: 'name'}, mention('Hi', ME)], [{rooms: {...ROOMS, [GROUP]: {...ROOMS[GROUP], look: {show: 'name'}}}}, mention('Hi', ME)], [{rooms: {}}, mention('Hi', ME)]]) {
      const {push, now} = device(over)
      await push(message)
      expect(now(GROUP)[1], JSON.stringify([over, message])).not.toContain(LINE)
    }
  })

  it('can’t be made up by somebody who writes the same', async () => {
    const {push, now} = device()
    await push(text(`${LINE}\n${LINE}`))
    expect(now(GROUP)[1]).toBe(from('Bob', LINE, LINE))
  })
})

describe('how a person’s own extension wants a conversation’s notifications', () => {
  const withLook = (look, over = {}) => device({rooms: {...ROOMS, [GROUP]: {...ROOMS[GROUP], look}, [CHAT]: {...ROOMS[CHAT], encrypted: false, look}}, ...over})

  it('shows less there than elsewhere, and never more than the person chose', async () => {
    const seen = async (show, less) => {
      const {push, now} = withLook({show: less}, {show})
      await push(text('hello'))
      return now(GROUP)
    }
    const [ALL, WHO, NOTHING] = [['Dinner', 'Bob: hello'], ['Dinner', 'New message from Bob'], ['achat', 'New message']]
    expect(await Promise.all([seen('message', undefined), seen('message', 'message'), seen('message', 'name'), seen('message', 'nothing')])).toEqual([ALL, ALL, WHO, NOTHING])
    expect(await Promise.all([seen('name', 'message'), seen('nothing', 'message'), seen('nothing', 'name')])).toEqual([WHO, NOTHING, NOTHING])
    expect(await Promise.all(['all', 7, {}, 'constructor'].map(odd => seen('message', odd))), 'what it doesn’t know').toEqual(Array(4).fill(NOTHING))
  })

  it('reads no message that it may not show, and shows no picture of the conversation', async () => {
    const decryptMessage = vi.fn(async () => undefined)
    const {push, history} = device({rooms: {[SECRET]: {...ROOMS[SECRET], look: {show: 'nothing'}}}, pictures: {[SECRET]: 'data:image/webp;base64,x'}, decryptMessage})
    await push({roomId: SECRET, ...encrypted()})
    expect(decryptMessage).not.toHaveBeenCalled()
    expect(history).toMatchObject([{title: 'achat', icon: ICON}])
  })

  it('shows less at once when that changes while it’s being put together', async () => {
    const rooms = structuredClone(ROOMS)
    const {push, now} = device({rooms, before: async () => { rooms[GROUP].look = {show: 'nothing'} }})
    await push(text('hello'))
    expect(now(GROUP)).toEqual(['achat', 'New message'])
  })

  it('takes all that’s wanted by then when that changes while it’s being put together', async () => {
    const rooms = structuredClone(ROOMS)
    const {push, now, history} = device({rooms, before: async () => { rooms[GROUP].look = {show: 'name', title: 'Dentist', silent: true} }})
    await push(text('hello'))
    expect(now(GROUP)).toEqual(['Dentist', 'New message from Bob'])
    expect(history.at(-1)).toMatchObject({silent: true, renotify: false})
  })

  it('makes no sound where it’s silent, and still shows', async () => {
    const {push, history} = withLook({silent: true})
    await push(text('hello'))
    await push(text('again'))
    expect(history).toMatchObject([{title: 'Dinner', silent: true, renotify: false}, {silent: true, renotify: false}])
    for (const silent of ['yes', 1, null]) {
      const other = withLook({silent})
      await other.push(text('hello'))
      expect(other.history).toMatchObject([{silent: false, renotify: true}])
    }
  })

  it('has another name on it, on one line, and says who wrote, also in a chat with one person', async () => {
    const {push, now} = withLook({title: 'The\u202e \n lake'})
    await push(text('hello'))
    await push({...text('hi'), roomId: CHAT})
    await push({...text('and this'), roomId: CHAT, threadId: '$t'})
    expect([now(GROUP), now(CHAT), now(CHAT, '$t')]).toEqual([['The lake', 'Bob: hello'], ['The lake', 'Bob: hi'], ['Thread in The lake', 'Bob: and this']])
    const hidden = withLook({title: 'The lake', show: 'nothing'})
    await hidden.push(text('hello'))
    expect(hidden.now(GROUP)).toEqual(['achat', 'New message'])
  })

  it('leaves achat’s own notification as it is where it says nothing of use', async () => {
    for (const look of [null, 'x', 7, [], {}, {title: ' '}, {title: 7}, {title: '\u3164'}, {show: null, silent: null, title: null}]) {
      const {push, now, history} = withLook(look)
      await push(text('hello'))
      expect([now(GROUP), history[0].silent], JSON.stringify(look)).toEqual([['Dinner', 'Bob: hello'], false])
    }
  })

  it('takes down what says more than is wanted by now, and nothing else', async () => {
    const {push, now, act} = device()
    for (const roomId of [GROUP, CHAT]) await push({...text('hello'), roomId})
    const wanted = (id, show) => ({id, look: show && {show}})
    await act(() => closeWhatSaysTooMuch([wanted(GROUP, undefined), wanted(CHAT, undefined), wanted(SECRET, 'nothing')]))
    expect([!!now(GROUP), !!now(CHAT)]).toEqual([true, true])
    await act(() => closeWhatSaysTooMuch([wanted(GROUP, 'name')]))
    expect([!!now(GROUP), !!now(CHAT)]).toEqual([false, true])
    // One that says only who wrote may stay for "name".
    const quiet = device({show: 'name'})
    await quiet.push(text('hello'))
    await quiet.act(() => closeWhatSaysTooMuch([wanted(GROUP, 'name')]))
    expect(!!quiet.now(GROUP)).toBe(true)
    await quiet.act(() => closeWhatSaysTooMuch([wanted(GROUP, 'nothing')]))
    expect(!!quiet.now(GROUP)).toBe(false)
  })

  it('takes down a reminder only if it says more than is wanted by now', async () => {
    const {kept, remind, shown, act} = device()
    const about = {roomId: GROUP, eventId: '$e', roomName: 'Dinner'}
    Object.assign(kept, {'/reminders': {plain: about, telling: about}, '/reminded': {telling: {who: 'Bob', text: 'hello'}}})
    for (const id of ['plain', 'telling']) await remind(id)
    expect(shown.size).toBe(2)
    await act(() => closeWhatSaysTooMuch([{id: GROUP, look: {show: 'name'}}]))
    expect([...shown.keys()]).toEqual(['reminder:plain'])
  })
})

it('carries the address of its conversation or thread where the system opens that itself, and nowhere else', async () => {
  const addresses = async (given, ...pushes) => {
    const {push, history, tell} = device(given)
    for (const each of pushes) await push({...text('Hi'), ...each})
    return {tell, all: () => history.map(({navigate}) => navigate)}
  }
  const [room, thread] = [{eventId: '$a/1', threadId: null}, {eventId: '$b', threadId: '$t/1'}]
  const base = 'https://achat.example/#/room/!group%3Ax'
  const {tell, all} = await addresses({opensAddress: true}, room, {...room, eventId: '$c'}, thread)
  expect(all()).toEqual([`${base}/arrived/%24a%2F1`, `${base}/arrived/%24c`, `${base}/thread/%24t%2F1/arrived/%24b`])
  await tell(GROUP, ['$a/1', '$c'], 1, {threads: {'$t/1': {left: 1, heard: ['$b']}}})
  expect(all().slice(3), 'shown again with another number').toEqual([`${base}/arrived/%24c`])
  // Which thread it is isn't told, so the app looks for it.
  expect((await addresses({opensAddress: true, show: 'name'}, {eventId: '$e'})).all()).toEqual([`${base}/arrived/%24e`])
  expect((await addresses({opensAddress: true}, {...thread, threadId: '$\ud800'})).all(), 'an id that can’t be in one').toEqual([undefined])
  expect((await addresses({}, room)).all()).toEqual([undefined])
})

it.each([[true, true], [undefined, false]])('tells who reads a message, and who gets its key, whether only certain texts are wanted (%s)', async (onlyCertain, told) => {
  const [decryptMessage, fetchKey] = [vi.fn(async (_, say) => void say('no key')), vi.fn(async () => ({why: 'not there', ms: 0, isRenewed: false}))]
  const {push, kept} = device({decryptMessage, fetchKey})
  kept['/show'] = {show: 'message', onlyCertain}
  await push({roomId: CHAT, event: {type: 'm.room.encrypted', content: {session_id: 's'}}}, 5000)
  expect([decryptMessage, fetchKey].map(({mock: {calls: [[{onlyCertain}]]}}) => onlyCertain)).toEqual([told, told])
})

it('shows no text that was read by the looser choice, nor one from before, once the person has chosen only what’s certain', async () => {
  const text = body => ({type: 'm.room.message', content: {msgtype: 'm.text', body}})
  const {push, now, kept} = device({decryptMessage: async ({content}) => { await new Promise(resolve => setTimeout(resolve, content.ms)); return text(content.body) }})
  const encrypted = (body, ms = 0) => ({roomId: SECRET, event: {type: 'm.room.encrypted', content: {body, ms}}})
  await push(encrypted('one'), 100)
  expect(now(SECRET)[1]).toBe('Bob: one')
  const second = push(encrypted('two', 500))
  await vi.advanceTimersByTimeAsync(100)
  kept['/show'] = {show: 'message', onlyCertain: true}
  await vi.advanceTimersByTimeAsync(2000)
  await second
  expect(now(SECRET)[1]).toBe('New message from Bob')
  await push(encrypted('three'), 100)
  expect(now(SECRET)[1]).not.toMatch(/one|two/)
  expect(now(SECRET)[1]).toContain('three')
})

it('shows no text again that was read by the looser choice, once the person has chosen only what’s certain', async () => {
  const {push, history, kept, tell, shown} = device({decryptMessage: async ({content}) => ({type: 'm.room.message', content: {msgtype: 'm.text', body: content.body}})})
  for (const body of ['one', 'two']) await push({roomId: SECRET, eventId: `$${body}`, event: {type: 'm.room.encrypted', content: {body}}}, 100)
  expect(history).toHaveLength(2)
  kept['/show'] = {show: 'message', onlyCertain: true}
  await tell(SECRET, ['$one', '$two'], 1, {isSure: true})
  await vi.advanceTimersByTimeAsync(1000)
  expect(history).toHaveLength(2)
  kept['/show'] = {show: 'message'}
  await tell(SECRET, ['$one', '$two'], 1, {isSure: true})
  await vi.advanceTimersByTimeAsync(1000)
  expect([history.length, shown.size], 'as it would otherwise').toEqual([3, 1])
})

it('takes down what it was just showing again once the person has chosen only what’s certain', async () => {
  let choose = () => {}
  const {push, kept, tell, shown} = device({decryptMessage: async ({content}) => ({type: 'm.room.message', content: {msgtype: 'm.text', body: content.body}}), before: async () => choose()})
  for (const body of ['one', 'two']) await push({roomId: SECRET, eventId: `$${body}`, event: {type: 'm.room.encrypted', content: {body}}}, 100)
  choose = () => { kept['/show'] = {show: 'message', onlyCertain: true} }
  await tell(SECRET, ['$one', '$two'], 1, {isSure: true})
  await vi.advanceTimersByTimeAsync(1000)
  expect(shown.size).toBe(0)
})

it.each([['a room’s id can’t be in an address', {roomId: '!\ud800:x'}], ['the browser never says which windows are open', {}, () => new Promise(() => {})]])('shows one also if %s', async (_, message, matchAll) => {
  for (const isQuiet of [true, false]) {
    const phone = device({isQuiet})
    if (matchAll) phone.self.clients.matchAll = matchAll
    const pushed = phone.push(message)
    await vi.advanceTimersByTimeAsync(5000)
    await pushed
    expect(phone.history).toHaveLength(1)
  }
})

describe('with only certain texts wanted', () => {
  const CERTAIN = {show: 'message', onlyCertain: true}
  const text = body => ({event: {type: 'm.room.message', content: {msgtype: 'm.text', body}}})
  const encrypted = {roomId: SECRET, event: {type: 'm.room.encrypted', content: {algorithm: 'm.megolm.v1.aes-sha2', session_id: 'the key', ciphertext: 'words'}}}
  const uncertain = {type: 'm.room.message', content: {msgtype: 'm.text', body: 'uncertain'}}

  it('keeps the messages before, also once any will do again', async () => {
    const phone = device()
    phone.kept['/show'] = CERTAIN
    for (const one of ['one', 'two']) await phone.push(text(one))
    expect(phone.now(GROUP)[1]).toMatch(/one[^]*two/)
    phone.kept['/show'] = {show: 'message'}
    await phone.push(text('three'))
    expect(phone.now(GROUP)[1]).toMatch(/one[^]*two[^]*three/)
  })

  it('shows no other, also if that’s chosen just while one is being shown', async () => {
    let choose = () => {}
    const phone = device({before: async () => choose(), decryptMessage: async ({onlyCertain}) => (onlyCertain ? null : uncertain)})
    choose = () => { phone.kept['/show'] = CERTAIN }
    await phone.push(encrypted)
    expect(phone.now(SECRET)).toEqual(['Plans', 'New message from Bob'])
  })

  describe('and a text that comes late', () => {
    const [CERTAIN_ONE, UNCERTAIN_ONE] = [{type: 'm.room.message', content: {msgtype: 'm.text', body: 'certain'}}, uncertain]
    /** What each message says, by its id, once its key is there. */
    const phoneWith = texts => {
      const opened = Object.fromEntries(Object.keys(texts).map(id => [id, Promise.withResolvers()]))
      const phone = device({decryptMessage: async (_, say) => void say('no key'), openMessage: async session => texts[session], fetchKey: async ({sessionId}) => {
        await opened[sessionId].promise
        return {session: sessionId, ms: 1}
      }})
      const push = id => phone.push({eventId: `$${id}`, ...encrypted, event: {...encrypted.event, content: {...encrypted.event.content, session_id: id}}}, 100)
      const comes = async id => {
        opened[id].resolve()
        await vi.advanceTimersByTimeAsync(1000)
      }
      return {phone, push, comes, choose: what => { phone.kept['/show'] = what }}
    }

    it('shows nothing again that has an uncertain one', async () => {
      const {phone, push, comes, choose} = phoneWith({b: CERTAIN_ONE, c: UNCERTAIN_ONE})
      choose(CERTAIN)
      await push('b')
      choose({show: 'message'})
      await push('c')
      await comes('c')
      choose(CERTAIN)
      const count = phone.history.length
      await comes('b')
      expect(phone.history.slice(count).map(({body}) => body)).not.toContainEqual(expect.stringContaining('uncertain'))
    })

    it('doesn’t count as certain once an uncertain one was put in', async () => {
      const {phone, push, comes, choose} = phoneWith({b: UNCERTAIN_ONE, c: CERTAIN_ONE})
      let isRead = false
      phone.self.decryptMessage = async (_, say) => {
        if (!isRead) choose(CERTAIN) // just while it's being read
        isRead = true
        say('no key')
      }
      await push('b')
      choose({show: 'message'})
      await comes('b')
      expect(phone.now(SECRET)[1]).toContain('uncertain')
      choose(CERTAIN)
      await push('c')
      expect(phone.now(SECRET)[1]).not.toContain('uncertain')
    })
  })

  it('takes one down if that’s chosen just while its text is put in', async () => {
    let choose = () => {}
    const phone = device({before: async () => choose(), decryptMessage: async (_, say) => void say('no key'), fetchKey: async () => ({session: 'the key', ms: 1}), openMessage: async () => uncertain})
    await phone.push(encrypted)
    choose = () => { phone.kept['/show'] = CERTAIN }
    await vi.advanceTimersByTimeAsync(3000)
    expect(phone.history.at(-1).body).toContain('uncertain')
    expect(phone.now(SECRET)).toBeUndefined()
  })
})

it('quotes nothing of what somebody reacted to if less is chosen while that’s looked up', async () => {
  const phone = device()
  phone.self.keptMessage = async () => {
    phone.kept['/show'] = {show: 'name'}
    return {type: 'm.room.message', content: {msgtype: 'm.text', body: 'my own words'}}
  }
  await phone.push({threadId: undefined, event: {type: 'm.reaction', content: {'m.relates_to': {event_id: '$mine', key: '👍'}}}})
  expect(phone.shown.size).toBe(1)
  expect(JSON.stringify([...phone.shown.values()])).not.toMatch(/my own words|👍/)
})

it('is as an extension wants it, also if that’s heard of just while one is being shown', async () => {
  let change = () => {}
  const rooms = structuredClone(ROOMS)
  const phone = device({rooms, before: async () => change()})
  change = () => { rooms[GROUP].look = {title: 'Food'} }
  await phone.push({event: {type: 'm.room.message', content: {msgtype: 'm.text', body: 'one'}}})
  expect([...phone.shown.values()].map(({title, body}) => [title, body])).toEqual([['Food', 'Bob: one']])
})

it('leaves the number on the icon alone if a push has none', async () => {
  const phone = device()
  await phone.push({unread: undefined})
  await phone.push({unread: 3})
  expect(phone.setAppBadge.mock.calls).toEqual([[3]])
})
