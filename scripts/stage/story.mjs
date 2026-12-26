// Ten days in the life of an invented person, Ada, who uses the app, and four invented friends.
import {device, encryption, sendVoice, setUpRecovery, until, plainText} from '../browser/fixture.mjs'

const PEOPLE = {ada: ['Ada Winter', '#8a5a44'], mika: ['Mika Oduya', '#2f6f8f'], jonas: ['Jonas Feld', '#8f6a2f'], priya: ['Priya Nair', '#7a3f7f'], theo: ['Theo Marsh', '#3f7f52']}
/** Quiet rooms that make the list as long as people's are. */
const QUIET = ['Bike repairs', 'Film night', 'Recipes', 'Garden share', 'Board games', 'Choir', 'Neighbours', 'Ski trip 2025', 'Old flat', 'Birthday for Theo', 'Running', 'Photo swap']

const draw = async (browser, html, width, height) => {
  const page = await browser.newPage({viewport: {width, height}})
  await page.setContent(`<body style="margin:0">${html}</body>`)
  const png = await page.screenshot()
  await page.close()
  return png
}
const face = (letters, colour) => `<svg width="256" height="256"><rect width="256" height="256" fill="${colour}"/><circle cx="128" cy="104" r="48" fill="#f2d9c0"/><ellipse cx="128" cy="236" rx="86" ry="72" fill="#f4efe6"/><path d="M80 96a48 48 0 0 1 96 0c-20-22-70-22-96 0z" fill="#3a2a22"/></svg>`
const lake = (sky, water) => `<svg width="1200" height="800"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="#ffe9c9"/></linearGradient></defs><rect width="1200" height="800" fill="url(#s)"/><circle cx="880" cy="230" r="60" fill="#fff4d6"/><path d="M0 430 260 200 430 380 640 160 900 420 1200 260V500H0z" fill="#5a6b7a"/><path d="M0 480 300 380 700 470 1200 400V560H0z" fill="#3f5a48"/><rect y="520" width="1200" height="280" fill="${water}"/><path d="M120 600h300M500 660h420M200 720h260M760 590h240" stroke="#fff" stroke-opacity=".4" stroke-width="6"/></svg>`

export const tellStory = async ({homeserver, browser, setClock, open}) => {
  const now = Date.now()
  const DAY = 86_400_000
  /** Days ago and a time of day. */
  const on = (days, time) => { const date = new Date(now - days * DAY); date.setHours(...time.split(':').map(Number), 0, 0); return date.getTime() }
  const ago = minutes => now - minutes * 60_000
  await setClock(on(11, '09:00'))

  const clients = Object.fromEntries(await Promise.all(Object.keys(PEOPLE).map(async who => [who, await device(homeserver, who, {register: true})])))
  const keys = Object.fromEntries(await Promise.all(Object.keys(PEOPLE).map(async who => [who, await setUpRecovery(clients[who], who)])))
  for (const [who, [name, colour]] of Object.entries(PEOPLE)) {
    await clients[who].setDisplayName(name)
    if (who === 'theo') continue // someone without a picture
    const {content_uri: url} = await clients[who].uploadContent(await draw(browser, face(name, colour), 256, 256), {type: 'image/png', name: 'me.png'})
    await clients[who].setAvatarUrl(url)
  }
  const {ada, mika, jonas, priya, theo} = clients
  const make = async (by, others, options = {}, encrypted = true) => {
    const {room_id: id} = await clients[by].createRoom({invite: others.map(who => clients[who].getUserId()), preset: options.is_direct ? 'trusted_private_chat' : 'private_chat', initial_state: encrypted ? [encryption] : [], ...options})
    for (const who of others) await clients[who].joinRoom(id)
    await Promise.all([by, ...others].map(who => until(`${who} to see the room`, () => clients[who].getRoom(id)?.getJoinedMemberCount() === others.length + 1)))
    return id
  }
  const rooms = {}
  for (const name of QUIET) rooms[name] = await make('ada', ['theo'], {name}, false)
  for (const [i, name] of QUIET.entries()) await plainText(theo, rooms[name], ['See you there', 'Thanks!', 'I put it in the shed', 'Maybe next month then', 'ok 👍'][i % 5])
  await setClock(on(10, '08:00'))
  rooms.mika = await make('mika', ['ada'], {is_direct: true})
  rooms.jonas = await make('ada', ['jonas'], {is_direct: true})
  rooms.priya = await make('priya', ['ada'], {is_direct: true})
  await ada.setAccountData('m.direct', {[mika.getUserId()]: [rooms.mika], [jonas.getUserId()]: [rooms.jonas], [priya.getUserId()]: [rooms.priya]})
  rooms.lake = await make('ada', ['mika', 'jonas', 'priya'], {name: 'Lake weekend', topic: 'Two nights by the water, 9 to 11 January'})
  rooms.books = await make('priya', ['ada', 'theo', 'jonas'], {name: 'Book club'})

  const pages = await open({user: 'ada', recoveryKey: keys.ada, room: /Lake weekend/})
  const adaDevices = pages.length + 1
  await Promise.all([mika, jonas, priya, theo].map(client => until('friends to know Ada’s devices', async () => {
    const known = (await client.getCrypto().getUserDeviceInfo([ada.getUserId()], true)).get(ada.getUserId())
    return known?.size >= adaDevices
  }, 20_000)))

  const events = {} // by the name a line gave its message
  const send = async (who, room, content, {thread, reply, as} = {}) => {
    const relation = thread ? {rel_type: 'm.thread', event_id: events[thread], is_falling_back: !reply, 'm.in_reply_to': {event_id: events[reply ?? thread]}} : reply ? {'m.in_reply_to': {event_id: events[reply]}} : null
    const {event_id: id} = await clients[who].sendEvent(rooms[room], 'm.room.message', {...content, ...(relation && {'m.relates_to': relation})})
    if (as) events[as] = id
    return id
  }
  const text = (body, html) => ({msgtype: 'm.text', body, ...(html && {format: 'org.matrix.custom.html', formatted_body: html})})
  const upload = async (who, bytes, type, name) => (await clients[who].uploadContent(bytes, {type, name})).content_uri
  const photo = async (who, room, name, colours, options) => {
    const png = await draw(browser, lake(...colours), 1200, 800)
    return send(who, room, {msgtype: 'm.image', body: name, url: await upload(who, png, 'image/png', name), info: {mimetype: 'image/png', size: png.length, w: 1200, h: 800}}, options)
  }
  const react = (who, room, to, key) => clients[who].sendEvent(rooms[room], 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: events[to], key}})
  const edit = (who, room, to, body) => clients[who].sendEvent(rooms[room], 'm.room.message', {...text(`* ${body}`), 'm.new_content': text(body), 'm.relates_to': {rel_type: 'm.replace', event_id: events[to]}})
  const remove = (who, room, which) => clients[who].redactEvent(rooms[room], events[which])
  const readAll = async room => {
    const last = ada.getRoom(rooms[room]).getLiveTimeline().getEvents().at(-1)
    if (last) await ada.setRoomReadMarkers(rooms[room], last.getId(), last)
  }

  const mention = who => `<a href="https://matrix.to/#/${clients[who].getUserId()}">${PEOPLE[who][0]}</a>`
  const lines = [
    [on(9, '09:12'), () => send('mika', 'mika', text('morning! did the parcel ever turn up?'))],
    [on(9, '09:20'), () => send('ada', 'mika', text('it did, two doors down. of course'))],
    [on(9, '09:21'), () => send('mika', 'mika', text('😂'))],
    [on(8, '18:40'), () => send('mika', 'mika', text('This is the one I meant: https://en.wikipedia.org/wiki/Canoe'), {as: 'canoe'})],
    [on(8, '18:41'), () => react('ada', 'mika', 'canoe', '❤️')],
    [on(8, '19:02'), () => send('ada', 'mika', text('looks lovely. how much would two of them be for a weekend? I can ask at the hire place by the station on my way home tomorrow, they were nice about the bikes last summer and I think they do boats as well'))],
    [on(8, '19:05'), () => send('mika', 'mika', text('no idea, please ask!'))],
    [on(7, '12:00'), () => send('jonas', 'lake', text('Right. Who’s bringing what?'), {as: 'what'})],
    [on(7, '12:04'), () => send('ada', 'lake', text('Stove and the big pot.'), {thread: 'what', as: 'stove'})],
    [on(7, '12:06'), () => send('priya', 'lake', text('Two tents, and I still have the tarp'), {thread: 'what'})],
    [on(7, '12:30'), () => send('mika', 'lake', text('Coffee. Serious coffee.'), {thread: 'what'})],
    [on(6, '20:15'), () => send('jonas', 'lake', text('Plan so far:\n1. Meet Friday 16:00\n2. Drive up\n3. Swim before dark', '<p><strong>Plan so far</strong>:</p><ol><li>Meet Friday 16:00</li><li>Drive up</li><li>Swim before dark</li></ol>'), {as: 'plan'})],
    [on(6, '20:16'), () => react('priya', 'lake', 'plan', '👍')],
    [on(6, '20:17'), () => react('ada', 'lake', 'plan', '👍')],
    [on(6, '20:18'), () => react('mika', 'lake', 'plan', '🏊')],
    [on(5, '08:30'), () => send('priya', 'books', text('Next one is The Summer Book. Short, for once.'), {as: 'book'})],
    [on(5, '08:45'), () => send('theo', 'books', text('Finally one I can finish'))],
    [on(5, '09:00'), () => send('ada', 'books', text('I have a spare copy if anyone needs it'))],
    [on(4, '13:10'), () => send('ada', 'jonas', text('are you still ok to pick me up on Friday?'))],
    [on(4, '13:44'), () => send('jonas', 'jonas', text('yes! 15:30 at yours'))],
    [on(4, '13:45'), () => send('ada', 'jonas', text('perfect, thank you'))],
    [on(3, '10:00'), () => send('priya', 'priya', text('here’s the booking confirmation'))],
    [on(3, '10:01'), async () => send('priya', 'priya', {msgtype: 'm.file', body: 'booking-lakeside-cabin.pdf', url: await upload('priya', Buffer.from('%PDF-1.4 an invented file'), 'application/pdf', 'booking.pdf'), info: {mimetype: 'application/pdf', size: 182_044}})],
    [on(3, '10:09'), () => send('ada', 'priya', text('got it, thanks!'))],
    [on(2, '17:20'), () => photo('mika', 'mika', 'IMG_2041.png', ['#7fb2d6', '#3f7f9f'], {as: 'photo'})],
    [on(2, '17:21'), () => send('mika', 'mika', text('from the last time we went'))],
    [on(2, '17:40'), () => send('ada', 'mika', text('that light!'), {reply: 'photo'})],
    [on(2, '17:41'), () => send('ada', 'mika', text('typo here'), {as: 'typo'})],
    [on(2, '17:42'), () => edit('ada', 'mika', 'typo', 'we should go back to that exact spot')],
    [on(2, '21:00'), () => sendVoice(mika, rooms.mika)],
    [on(2, '21:05'), () => send('mika', 'mika', text('oops wrong chat'), {as: 'oops'})],
    [on(2, '21:06'), () => remove('mika', 'mika', 'oops')],
    ...Array.from({length: 14}, (_, i) => [on(1, `19:${String(10 + i * 2)}`), () => send(i % 3 === 1 ? 'ada' : 'mika', 'mika', text(['what should we cook on the first night?', 'something in one pot', 'chili?', 'yes. chili', 'Jonas doesn’t do beans', 'chili without beans is just sauce', 'sauce with bread then', 'deal', 'I’ll get the bread', 'the good one from the corner', 'obviously', 'and something for breakfast', 'eggs travel badly', 'porridge it is'][i]))]),
    [on(1, '21:00'), async () => { for (const room of [...QUIET, 'mika', 'jonas', 'priya', 'lake', 'books']) await readAll(room) }],
    // From here on Ada was away.
    [on(1, '22:30'), () => send('jonas', 'lake', text('Weather says sun on Saturday ☀️'), {as: 'sun'})],
    [on(1, '22:31'), () => react('mika', 'lake', 'sun', '🎉')],
    [on(1, '22:40'), () => send('priya', 'lake', text('Is there a lock on the shed? I’d rather not carry the tents twice'), {as: 'shed'})],
    [on(1, '22:44'), () => send('jonas', 'lake', text('There is, code is on the booking'), {thread: 'shed'})],
    [on(1, '22:45'), () => send('priya', 'lake', text('Great'), {thread: 'shed'})],
    [ago(230), () => photo('jonas', 'lake', 'IMG_0388.png', ['#f0b48a', '#6a7f9f'], {as: 'evening'})],
    [ago(228), () => send('jonas', 'lake', text('this is what we’re driving five hours for'))],
    [ago(200), () => send('mika', 'lake', text('Do we need a second stove?'), {thread: 'what'})],
    [ago(190), () => send('priya', 'lake', {...text('Ada Winter can you check if yours still works?', `${mention('ada')} can you check if yours still works?`), 'm.mentions': {user_ids: [ada.getUserId()]}}, {thread: 'what'})],
    [ago(150), () => send('priya', 'lake', text('Also, I found the old map'))],
    [ago(149), () => send('priya', 'lake', text('https://www.openstreetmap.org/#map=13/46.45/6.90'))],
    [ago(120), () => send('theo', 'books', text('Chapter three is wonderful'))],
    [ago(95), () => send('mika', 'mika', text('the hire place called back'))],
    [ago(94), () => send('mika', 'mika', text('two canoes, 80 for the weekend, but we have to say yes by tonight'), {as: 'deadline'})],
    [ago(93), () => send('mika', 'mika', text('are you in?'))],
    [ago(30), async () => { rooms.invite = (await theo.createRoom({invite: [ada.getUserId()], is_direct: true, preset: 'trusted_private_chat', initial_state: [encryption]})).room_id }],
  ].sort(([a], [b]) => a - b)
  let last = 0
  for (const [at, what] of lines) {
    if (at > last + 30_000) await setClock(last = at)
    await what()
  }
  await setClock(Date.now())
  // Ada’s apps have heard of everything once they show the last of it.
  await Promise.all(pages.map(page => page.getByText('are you in?').first().waitFor({timeout: 30_000})))
  return {...clients, rooms, events, send: (who, room, body, options) => send(who, room, typeof body === 'string' ? text(body) : body, options), react, edit, remove, photo, people: PEOPLE, keys}
}
