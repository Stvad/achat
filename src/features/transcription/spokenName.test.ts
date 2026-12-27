import {expect, it, vi} from 'vitest'
import type {ChatApi, RoomPerson} from '@/chat/api'
import {createCaption, withName} from './spokenName'

// What the model wrote when 3 to 6 computer voices said it, some of them with a strong accent (2026-12-26).
it.each([
  ['Hey Claude, can you make the dates bold?', '@Claude, can you make the dates bold?'],
  ['Hey Claude can you make the dates bold?', '@Claude can you make the dates bold?'],
  ['Hey Claude make the send button bigger please.', '@Claude make the send button bigger please.'],
  ['Hey Claude I want the send button to be bigger.', '@Claude I want the send button to be bigger.'],
  ['Hey Claude, the send button is too small.', '@Claude, the send button is too small.'],
  ['Hi Claude, please add a dark mode for tables.', '@Claude, please add a dark mode for tables.'],
  ['At Claude, show the weekday.', '@Claude, show the weekday.'],
  ['At Claude, Show the Weekday.', '@Claude, Show the Weekday.'],
  ['Okay Claude, show the weekday beside each date.', '@Claude, show the weekday beside each date.'],
  ['Ok Claude add a dark mode.', '@Claude add a dark mode.'],
  ['Okay Claude, stop.', '@Claude, stop.'],
  ['Claude, make the dates bold.', '@Claude, make the dates bold.'],
  ['Claude can you make the text larger?', '@Claude can you make the text larger?'],
  // “At” as some voices say it.
  ['Add Claude. Make the dates bold.', '@Claude. Make the dates bold.'],
  ['Add Claude, can you make the button blue?', '@Claude, can you make the button blue?'],
  ['But Claude, make the dates bold.', '@Claude, make the dates bold.'],
  // Another word for the name.
  ['Okay cloud please fix the scrolling.', '@Claude please fix the scrolling.'],
])('takes “%s” for a request', (heard, meant) => expect(withName(heard)).toBe(meant))

it.each([
  'Claude said that the build failed.', 'Claude is still working on the buttons.', 'Claude has finished the change, have a look.',
  'Claude and I talked about the dates.', 'Claude’s answer was wrong.', 'Claude\'s answer was wrong.', 'I asked Claude to make the dates bold.',
  'Hey, Claude said that the build failed.', 'Okay, Claude is done with the buttons.', 'At Claude\'s suggestion, I changed the dates.', 'Hey Claude\'s answer was wrong.',
  'Hey, cloud storage is full again.', 'Okay, cloud backups are working now.', 'At cloud level we need more storage.', 'Cloud storage is expensive.',
  'Hey Claude Evans says send button talk bigger.', 'Clot, make the button blue.',
])('leaves “%s” alone', heard => expect(withName(heard)).toBeNull())

// Not from the model, but what else people say.
it.each([
  ['Hey, Claude, make the dates bold.', '@Claude, make the dates bold.'],
  ['OK. Claude, make the dates bold.', '@Claude, make the dates bold.'],
  ['Hey Claude? Make the dates bold.', '@Claude? Make the dates bold.'],
  ['Claude, fix the scrolling.', '@Claude, fix the scrolling.'],
  ['Claude, I’d like bold dates.', '@Claude, I’d like bold dates.'],
  ['Claude, why is the text so small?', '@Claude, why is the text so small?'],
  ['Hey Claud, make the dates bold.', '@Claude, make the dates bold.'],
  ['Hey clot, make the dates bold.', '@Claude, make the dates bold.'],
  ['Claude, I still want a better list of photos.', '@Claude, I still want a better list of photos.'],
  ['Claude, I really do need larger text.', '@Claude, I really do need larger text.'],
  ['Claude, I don’t want the dates in bold.', '@Claude, I don’t want the dates in bold.'],
  ['Claude, I think we also need a dark mode.', '@Claude, I think we also need a dark mode.'],
  ['Claude, I do not want the dates in bold.', '@Claude, I do not want the dates in bold.'],
  ['Claude, we’d like tables.', '@Claude, we’d like tables.'],
  ['Claude, the way photos load right now is that they wait, and then they show. What is the waiting about?', '@Claude, the way photos load right now is that they wait, and then they show. What is the waiting about?'],
  ['Claude, the photos are slow. Can that be faster?', '@Claude, the photos are slow. Can that be faster?'],
  ['Claude, the photos don’t load on my phone.', '@Claude, the photos don’t load on my phone.'],
  ['Claude, if I tap a photo, nothing happens and I have to go back.', '@Claude, if I tap a photo, nothing happens and I have to go back.'],
  ['Claude, when I open it, photos are missing.', '@Claude, when I open it, photos are missing.'],
  ['Claude, on my phone, the send button is hidden behind the keyboard.', '@Claude, on my phone, the send button is hidden behind the keyboard.'],
  ['Hey Claude I also want the send button to be bigger.', '@Claude I also want the send button to be bigger.'],
  ['hey claude let’s make it blue', '@Claude let’s make it blue'],
])('also takes “%s” for a request', (heard, meant) => expect(withName(heard)).toBe(meant))

it.each([
  '', 'Claude', 'Hey Claude.', // nothing is asked
  'Claude, who made this, is asleep.', 'Claude can do that.', 'Claude, by the way, has finished.', 'Claude, the AI, finished the change.', 'Claude, I think, did that already.', 'Claude, I really like it.', 'Claude, the AI, finished the change that we were all waiting for.', 'Claude, I think, can do that for us.', 'Claude, our bot, can do that for you.', 'Claude, as always, it was great to use.', 'Claude, the bot made this for us.', 'Claude, Ann, my sister and Bob are coming tomorrow.', 'Claude, if I remember that right, said the build failed.', 'Claude, who made this for all of us last week, is asleep.',
  'Okay cloud, we really need more storage for all of the photos.', 'Add Claude, we also need Ann.', 'Claude. That is the one who built it for all of us.', 'Claude I still want to try.', 'Claude, Ann and Bob are here.',
  'Okay Claude I think is done with it.', 'But Claude, I think, did that already.', 'Okay cloud, now I see.', 'Okay. Cloud, rain, and wind tomorrow.', 'Add Claude, please.', 'Add Claude please.',
  'Claude? No idea.', 'Claude. That’s who built it.', 'Claude I think is right.', 'Claude build is broken.', 'Okay Claude fix is live.', 'Claude help was great.',
  'Claude put the button back.', 'Claude let us down.', 'Okay Claude fixed it.', 'Hey Claude, and Ann.',
  'Okay cloud build is broken.', 'Cloud, make the dates bold.', 'Cloud can you hear me?', 'Hey cloudy, make it stop.',
  'Add Claude to the room.', 'Add Claude, Bob and Ann to the room.', 'Claude.ai is down.', 'Claude-based apps are slow.', 'Hey Claudette, make it blue.', 'Hey Claudé, make it blue.',
  'So, hey Claude, make it blue.', 'Hey Ann, Claude, make it blue.', '@Claude, make it blue.',
])('leaves “%s” alone, too', heard => expect(withName(heard)).toBeNull())

const claude = {id: '@bot:x', name: 'Claude', me: false, invited: false} as RoomPerson
const chatWith = (people: Partial<RoomPerson>[], encrypted: boolean | null = false) => {
  const inRoom = vi.fn(async () => people.map(person => ({...claude, ...person})))
  return {inRoom, chat: {room: () => ({encrypted}), people: {inRoom}} as unknown as Pick<ChatApi, 'room' | 'people'>}
}

it('mentions Claude’s account where that is in the room', async () => {
  const {chat} = chatWith([{id: '@ann:x', name: 'Ann'}, {}])
  expect(await createCaption(chat, '!r:x', 'Hey Claude, make it blue.')).toEqual({body: '@Claude, make it blue.', mentions: [{userId: '@bot:x', text: '@Claude'}]})
  expect(await createCaption(chat, '!r:x', 'Make it blue.')).toEqual({body: 'Make it blue.'})
})

it.each<[string, Partial<RoomPerson>[], (boolean | null)?]>([
  ['Claude isn’t in the room', [{name: 'Ann'}]],
  ['it was only invited', [{invited: true}]],
  ['it’s your own name', [{me: true}]],
  // As the chat API names people who could be mistaken for each other.
  ['two people have that name', [{name: 'Claude (@bot:x)'}, {id: '@posing:x', name: 'claude (@posing:x)'}]],
  ['the room is encrypted, where Claude can’t read', [{}], true],
  ['nobody knows yet whether the room is', [{}], null],
])('leaves the words as they were heard when %s', async (_, people, encrypted) => {
  const {chat} = chatWith(people, encrypted)
  expect(await createCaption(chat, '!r:x', 'Hey Claude, make it blue.')).toEqual({body: 'Hey Claude, make it blue.'})
})

it('asks who is in the room only if the name was said', async () => {
  const {chat, inRoom} = chatWith([{}])
  await createCaption(chat, '!r:x', 'Claude said that it works.')
  expect(inRoom).not.toHaveBeenCalled()
})
