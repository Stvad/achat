// Who Sam knows, and what they've been writing. All made up.
// A line is: when, who, what. When is days ago and a time, or how long ago for today. `>` starts what's
// said in a thread about the message before it, and `*` marks what a goal needs, by a name.

export const PEOPLE = {sam: 'Sam Rivers', ann: 'Ann Keller', bob: 'Bob Murray', kim: 'Kim Sato', leo: 'Leo Brandt', mia: 'Mia Flores'}

const SMALL_TALK = [
  'Ha, true', 'I can do either', 'Let me check and come back to you', 'Who’s bringing dessert?', 'Not me, I did last time 😄', 'I could make the lemon thing again',
  'Yes please', 'Is anybody vegetarian this time?', 'Mia is, I think', 'Correct 🌱', 'Then I’ll leave out the bacon', 'You monster', 'What time again?', 'Seven-ish',
  'Seven-ish as in seven, or as in eight?', 'As in Leo, so eight', 'Unfair but accurate', 'Does somebody have a big pot?', 'I do, 8 litres', 'Perfect',
  'I might be ten minutes late, the tram is on strike', 'Again?', 'Third time this month', 'I can pick you up', 'You’re the best',
]

export const ROOMS = {
  dinner: {
    name: 'Dinner club', with: ['ann', 'kim', 'leo', 'mia'],
    says: `
9d 18:20 kim: New flat, new kitchen! Dinner at my place this time?
9d 18:24 leo: Finally 🎉
9d 18:31 ann: Yes! Where is it now?
8d 09:12 kim: *address* It’s 27 Alder Lane, second floor. The bell still says Petrov.
8d 09:15 mia: Easy to find?
8d 09:16 kim: Behind the old cinema, you can’t miss it
${SMALL_TALK.map((text, i) => `7d ${10 + Math.floor(i / 6)}:${10 + (i % 6) * 8} ${['mia', 'ann', 'leo', 'kim'][i % 4]}: ${text}`).join('\n')}
${SMALL_TALK.toReversed().map((text, i) => `4d ${15 + Math.floor(i / 6)}:${10 + (i % 6) * 8} ${['leo', 'kim', 'ann', 'mia'][i % 4]}: ${text}`).join('\n')}
1d 20:05 ann: So looking forward to Saturday
1d 20:06 mia: Same!`,
  },
  football: {
    name: 'Football Sundays', with: ['leo', 'mia', 'bob'], encrypted: false,
    says: `
2d 11:00 leo: Who’s in on Sunday?
2d 11:01 mia: Me
2d 11:01 bob: Maybe
2d 11:02 leo: Maybe isn’t a number Bob
1d 21:40 mia: WHAT A GOAL
1d 21:40 leo: Never offside
1d 21:41 mia: Never ever
1d 21:42 bob: It was a bit offside
90m leo: Bob is banned
88m mia: 😂😂
60m leo: Still need two more for Sunday
58m mia: My cousin asks if he can bring his dog`,
  },
  hike: {
    name: 'Weekend hike', with: ['ann', 'bob', 'leo'],
    says: `
3d 19:02 leo: The weather looks dry from Saturday noon
3d 19:05 ann: I’d take the 9:40 train then
3d 19:07 bob: *stove* We still need some way to cook up there
> 2d 08:15 leo: I’ve got the gas, but no stove
> 2d 08:20 ann: Mine broke last year
> 3h bob: *question* Sam, do you still have that little camping stove? Could you bring it?
2d 12:30 ann: Packing list: rain jacket, two litres of water, something to share
2d 12:41 leo: Something to share = cheese
5h ann: Leaving from platform 6, by the way`,
  },
  bob: {
    direct: true, with: ['bob'],
    says: `
6d 17:00 bob: How was the move?
6d 17:12 sam: Exhausting, but done
1d 13:20 bob: You around next week?
1d 13:25 sam: Should be
4h bob: *tickets* The concert tickets go on sale tomorrow at 10, don’t forget, they’re gone in minutes!`,
  },
  ann: {
    direct: true, with: ['ann'],
    says: `
5d 10:00 ann: Did you get home alright?
5d 10:30 sam: Yes, slept until noon
2d 16:40 ann: [photo] *photo* 
2d 16:41 ann: Look who followed me home
2d 16:55 sam: Oh no, you’re going to keep him
70m ann: You took so many pictures on Sunday, send me some?`,
  },
  leo: {
    direct: true, with: ['leo'],
    says: `
12d 09:00 leo: Can you give me the number of your plumber?
12d 09:20 sam: Sure, will look it up tonight`,
  },
}
