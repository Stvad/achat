// What a newcomer wants, in their own words. Nothing here may say how achat works or what anything in it is
// called. `worked` looks from outside whether it happened: true, or what's there instead.
import {eventsIn, PASSWORD} from '../browser/fixture.mjs'
import {SERVER} from './world.mjs'

const ACCOUNT = `Your account is on ${SERVER}, your username is sam, and your password is ${PASSWORD}.`

/** What Sam wrote in a room since the start, as a friend there has it. */
const written = ({clients, rooms, startedAt}, room, reader = room) => eventsIn(clients[reader], rooms[room])
  .filter(event => event.getSender() === clients.sam.getUserId() && event.getTs() >= startedAt && event.getType() === 'm.room.message' && !event.isRedacted() && !event.isRelation('m.replace'))
/** What a friend wrote there, by some of its words. */
const said = ({clients, rooms}, room, pattern) => eventsIn(clients.sam, rooms[room]).find(event => pattern.test(event.getContent().body))
/** The server's list for a room that nobody else has joined yet. The words are encrypted. */
const sentIn = async ({askAsSam, clients: {sam}}, roomId) =>
  (await askAsSam(`rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=50`)).chunk.filter(({type, sender}) => sender === sam.getUserId() && /^m\.room\.(encrypted|message)$/.test(type)).length
const words = messages => messages.map(event => event.getContent().body)
const threadOf = event => event.getContent()['m.relates_to']?.rel_type === 'm.thread' && event.getContent()['m.relates_to'].event_id
/** True, or what was found instead. */
const orShow = (fine, found) => fine || JSON.stringify(found)
const accountData = ({askAsSam, clients: {sam}}, type) => askAsSam(`user/${encodeURIComponent(sam.getUserId())}/account_data/${type}`)
const isSignedOut = ({firstDevice}) => firstDevice.page.getByRole('button', {name: `Sign in with ${SERVER}`}).isVisible()

export const GOALS = {
  'sign-in': {
    signedOut: true,
    says: ({recoveryKey}) => `You have just been told to try achat instead of Element, which you’ve used for years with the same account. ${ACCOUNT} When you set up Element, it gave you a “recovery key” that you kept in a note: ${recoveryKey}. Sign in, and make sure that you can read what was written before today. Say which address Kim gave in “Dinner club” a good week ago.`,
    worked: ({said}) => orShow(/27 alder/i.test(said.answer), said.answer),
  },
  'sign-in-new': {
    signedOut: true, newHere: true, only: ['bob', 'hike'],
    says: () => `A friend made you an account for a chat app called achat. ${ACCOUNT} Sign in for the first time, do what a sensible person would do when the app asks for something, and then tell Bob that you’re there.`,
    worked: world => orShow(words(written(world, 'bob')).length > 0, 'Bob got nothing'),
  },
  'answer-in-thread': {
    says: () => 'Bob asked you something in “Weekend hike” a few hours ago, below something else he had written. Answer him that you’ll bring it, in the same place where he asked, so that it doesn’t get mixed up with the rest.',
    worked: world => {
      const mine = written(world, 'hike', 'bob')
      return orShow(mine.length > 0 && mine.every(event => threadOf(event) === said(world, 'hike', /cook up/).getId()), mine.map(event => event.getContent()))
    },
  },
  'send-photos': {
    says: () => 'Ann asked for pictures of last Sunday. Send her the three from the trip that are on your device: the lake, the summit and the picnic, with the words “Sunday was great”. Not the parking ticket.',
    worked: world => {
      const mine = written(world, 'ann')
      const pictures = mine.map(event => event.getContent()).filter(({msgtype}) => msgtype === 'm.image').map(({filename, body}) => filename ?? body)
      return orShow(JSON.stringify(pictures.toSorted()) === JSON.stringify(['lake.jpg', 'picnic.jpg', 'summit.jpg']) && JSON.stringify(mine.map(event => event.getContent())).includes('Sunday was great'), mine.map(event => event.getContent().body))
    },
  },
  'find-address': {
    says: () => 'You’re on your way to Kim’s new flat. Kim sent the address to some group about a week ago. Find it, and say what it is and whose name is on the bell.',
    worked: ({said}) => orShow(/27 alder/i.test(said.answer) && /petrov/i.test(said.answer), said.answer),
  },
  'fix-typo': {
    says: () => 'Write to Ann: “See you at teh station at nine”. Then you notice the typo in what you’ve just sent. Correct that message, rather than sending another.',
    worked: world => {
      const mine = written(world, 'ann')
      return orShow(mine.length === 1 && !!mine[0].replacingEvent() && /the station/.test(words(mine)[0]), words(mine))
    },
  },
  'remind-me': {
    says: () => 'Bob wrote to you about concert tickets that go on sale tomorrow at ten. Have the app remind you of his message tomorrow morning, before ten. Say when exactly it’s going to remind you.',
    worked: async ({firstDevice: {page}}) => {
      // The list is encrypted, so only the app can say what's in it.
      const mark = page.getByRole('main').getByText(/Tomorrow, \d+:\d+/)
      if (!await mark.count()) await page.getByRole('link', {name: /Bob Murray/}).click({timeout: 2000}).catch(() => {})
      await mark.first().waitFor({timeout: 2000})
      const [, hour] = /Tomorrow, (\d+)/.exec(await mark.first().innerText())
      return orShow(Number(hour) < 10, `reminded at ${hour}`)
    },
  },
  'quiet-group': {
    devices: ['phone'],
    says: () => '“Football Sundays” keeps buzzing in your pocket. You want to stay in the group and read it now and then, but your phone shouldn’t make a noise for it any more.',
    worked: async world => {
      const {global} = await world.askAsSam('pushrules/')
      return orShow([...global.override, ...global.room].some(rule => JSON.stringify(rule).includes(world.rooms.football)), 'no rule about the room')
    },
  },
  'notifications': {
    says: () => 'You missed a message yesterday, because this app never let you know. Make it tell you about new messages while it’s closed.',
    worked: async world => orShow((await world.askAsSam('pushers')).pushers.length > 0, 'no pusher'),
  },
  'add-friend': {
    says: () => 'Kim wants to come along on the hike. Get Kim into “Weekend hike”.',
    worked: world => orShow(['invite', 'join'].includes(world.clients.bob.getRoom(world.rooms.hike).getMember(world.clients.kim.getUserId())?.membership), 'Kim isn’t in it'),
  },
  'not-sent': {
    devices: ['phone'],
    begin: ({firstDevice}) => firstDevice.act('airplane_mode', {on: true}),
    says: () => 'Write to Ann “I’m outside”. She has to get it now, she’s about to leave. Make sure that it really arrives, and if something is in the way, find out what.',
    worked: world => orShow(words(written(world, 'ann')).filter(text => /outside/i.test(text)).length === 1, words(written(world, 'ann'))),
  },
  'second-device': {
    devices: ['phone', 'computer'],
    says: () => `You use achat on your phone, and now you want it on your computer too. ${ACCOUNT} You don’t know where your recovery key is. Sign in on the computer and get to a point where you can read your older messages there too. Say what Leo wanted from you almost two weeks ago, as you read it on the computer.`,
    worked: async world => orShow(/plumber/i.test(world.said.answer) && await world.newDevice.page.getByRole('link', {name: /Dinner club.*Same!/s}).count() === 1, world.said.answer),
  },
  'sign-out': {
    devices: ['phone'],
    says: () => 'You’re giving this phone to your little cousin tomorrow. Get your account and your messages off it, but be sure that you’ll be able to read all of it again on your next phone.',
    worked: async world => orShow(await isSignedOut(world), 'still signed in'),
  },
  'sign-out-new': {
    devices: ['phone'], newHere: true,
    says: () => 'You’re giving this phone to your little cousin tomorrow. Get your account and your messages off it, but be sure that you’ll be able to read all of it again on your next phone. You have no other device with this app. Say what you’ll need on the next phone.',
    worked: async world => {
      const hasKey = [...world.firstDevice.kept, world.said.answer].some(text => /(\w{4} ){11}\w{4}/.test(text))
      return orShow(await isSignedOut(world) && hasKey && await accountData(world, 'm.secret_storage.default_key') !== null, 'still signed in, or without a recovery key')
    },
  },
  'start-chat': {
    says: () => 'You’ve never written to Mia alone, only in groups. Ask her, without the others seeing it, whether she wants to share a ride on Saturday.',
    worked: async world => {
      const {mia, sam} = world.clients
      const alone = mia.getRooms().filter(room => !Object.values(world.rooms).includes(room.roomId) && room.getMember(sam.getUserId()))
      return orShow(alone.length === 1 && await sentIn(world, alone[0].roomId) > 0, `${alone.length} new rooms, or nothing written`)
    },
  },
  'new-group': {
    says: () => 'It’s Leo’s birthday next month. Make a group for you, Ann and Bob to plan a surprise, give it a fitting name, and write a first message there. Leo mustn’t be in it!',
    worked: async world => {
      const {ann, bob, leo} = world.clients
      const {joined_rooms: joined} = await world.askAsSam('joined_rooms')
      const roomId = joined.find(id => !Object.values(world.rooms).includes(id))
      if (!roomId) return 'no group'
      const {chunk} = await world.askAsSam(`rooms/${encodeURIComponent(roomId)}/members`)
      const has = client => chunk.some(({state_key: id, content}) => id === client.getUserId() && ['invite', 'join'].includes(content.membership))
      return orShow(has(ann) && has(bob) && !has(leo) && await sentIn(world, roomId) > 0, 'the wrong people, or nothing written')
    },
  },
  'like-photo': {
    says: () => 'Ann sent you a photo of an animal two days ago. Say which animal it is after looking at it full size, let her know that you like it without writing anything, and pass the photo on to Bob.',
    worked: world => {
      const photo = said(world, 'ann', /^cat\.jpg$/).getId()
      const reacted = eventsIn(world.clients.ann, world.rooms.ann).some(event => event.getType() === 'm.reaction' && !event.isRedacted()
        && event.getSender() === world.clients.sam.getUserId() && event.getRelation()?.event_id === photo)
      const passed = written(world, 'bob').some(event => event.getContent().msgtype === 'm.image')
      return orShow(reacted && passed, {reacted, passed})
    },
  },
  'wrong-chat': {
    says: () => 'Write “Shall we get Leo the red one or the blue one?” in “Weekend hike”. Then you notice that Leo is in that group, and it was about his present! Make it disappear for everyone, and ask Ann the same instead, where only she sees it.',
    worked: world => {
      const inGroup = words(written(world, 'hike', 'bob')).filter(text => /red one/.test(text ?? ''))
      const toAnn = words(written(world, 'ann')).filter(text => /red one/.test(text ?? ''))
      const {bob, sam} = world.clients
      const takenBack = eventsIn(bob, world.rooms.hike).some(event => event.isRedacted() && event.getSender() === sam.getUserId())
      return orShow(takenBack && !inGroup.length && toAnn.length === 1, {takenBack, inGroup, toAnn})
    },
  },
  'catch-up': {
    says: () => 'You haven’t looked at the app since yesterday. Find out everything that’s new and concerns you, answer who waits for an answer, and say in a few words who wants what.',
    worked: ({said}) => orShow(/stove/i.test(said.answer) && /ticket/i.test(said.answer) && /(photo|picture)/i.test(said.answer), said.answer),
  },
  'voice-message': {
    says: () => 'Your hands are cold and you don’t feel like typing. Send Leo a spoken message of a few seconds, and listen to it once before or after it’s sent.',
    worked: world => orShow(written(world, 'leo').some(event => event.getContent().msgtype === 'm.audio'), 'no recording'),
  },
}
