// @vitest-environment node
import {expect, it} from 'vitest'
import {afterName} from './called'

// What the model wrote when 3 to 6 computer voices said it, some of them with a strong accent (2026-12-26).
it.each([
  'Hey Claude, can you make the dates bold?',
  'Hey Claude can you make the dates bold?',
  'Hey Claude make the send button bigger please.',
  'Hey Claude I want the send button to be bigger.',
  'Hey Claude, the send button is too small.',
  'Hi Claude, please add a dark mode for tables.',
  'At Claude, show the weekday.',
  'At Claude, Show the Weekday.',
  'Okay Claude, show the weekday beside each date.',
  'Ok Claude add a dark mode.',
  'Okay Claude, stop.',
  'Claude, make the dates bold.',
  'Claude can you make the text larger?',
  // “At” as some voices say it.
  'Add Claude. Make the dates bold.',
  'Add Claude, can you make the button blue?',
  'But Claude, make the dates bold.',
  // Another word for the name.
  'Okay cloud please fix the scrolling.',
])('takes “%s” for a request', heard => expect(afterName(heard)).not.toBeNull())

it.each([
  'Claude said that the build failed.', 'Claude is still working on the buttons.', 'Claude has finished the change, have a look.',
  'Claude and I talked about the dates.', 'Claude’s answer was wrong.', 'Claude\'s answer was wrong.', 'I asked Claude to make the dates bold.',
  'Hey, Claude said that the build failed.', 'Okay, Claude is done with the buttons.', 'At Claude\'s suggestion, I changed the dates.', 'Hey Claude\'s answer was wrong.',
  'Hey, cloud storage is full again.', 'Okay, cloud backups are working now.', 'At cloud level we need more storage.', 'Cloud storage is expensive.',
  'Hey Claude Evans says send button talk bigger.',
])('leaves “%s” alone', heard => expect(afterName(heard)).toBeNull())

// Not from the model, but what else people say.
it.each([
  'Hey, Claude, make the dates bold.',
  'OK. Claude, make the dates bold.',
  'Hey Claude? Make the dates bold.',
  'Claude, fix the scrolling.',
  'Claude, I’d like bold dates.',
  'Claude, why is the text so small?',
  'Hey Claud, make the dates bold.',
  'Hey clot, make the dates bold.',
  'Claude, I still want a better list of photos.',
  'Claude, I really do need larger text.',
  'Claude, I don’t want the dates in bold.',
  'Claude, I think we also need a dark mode.',
  'Claude, I do not want the dates in bold.',
  'Claude, we’d like tables.',
  'Claude, the way photos load right now is that they wait, and then they show. What is the waiting about?',
  'Claude, the photos are slow. Can that be faster?',
  'Claude, the photos don’t load on my phone.',
  'Claude, if I tap a photo, nothing happens and I have to go back.',
  'Claude, when I open it, photos are missing.',
  'Claude, on my phone, the send button is hidden behind the keyboard.',
  'Hey Claude I also want the send button to be bigger.',
  'hey claude let’s make it blue',
])('also takes “%s” for a request', heard => expect(afterName(heard)).not.toBeNull())

it.each([
  '', 'Claude', 'Hey Claude.', // nothing is asked
  'Claude, who made this, is asleep.', 'Claude can do that.', 'Claude, by the way, has finished.', 'Claude, the AI, finished the change.', 'Claude, I think, did that already.', 'Claude, I really like it.', 'Claude, the AI, finished the change that we were all waiting for.', 'Claude, I think, can do that for us.', 'Claude, our bot, can do that for you.', 'Claude, as always, it was great to use.', 'Claude, the bot made this for us.', 'Claude, Ann, my sister and Bob are coming tomorrow.', 'Claude, if I remember that right, said the build failed.', 'Claude, who made this for all of us last week, is asleep.',
  'Okay cloud, we really need more storage for all of the photos.', 'Add Claude, we also need Ann.', 'Claude. That is the one who built it for all of us.', 'Claude, Ann and Bob are here.',
  'Okay Claude I think is done with it.', 'But Claude, I think, did that already.', 'Okay cloud, now I see.', 'Okay. Cloud, rain, and wind tomorrow.', 'Add Claude, please.', 'Add Claude please.',
  'Claude? No idea.', 'Claude. That’s who built it.', 'Claude I think is right.', 'Claude build is broken.', 'Okay Claude fix is live.', 'Claude help was great.',
  'Claude put the button back.', 'Claude let us down.', 'Okay Claude fixed it.', 'Hey Claude, and Ann.',
  'Okay cloud build is broken.', 'Hey cloudy, make it stop.',
  'Add Claude to the room.', 'Add Claude, Bob and Ann to the room.', 'Claude.ai is down.', 'Claude-based apps are slow.', 'Hey Claudette, make it blue.', 'Hey Claudé, make it blue.',
  'So, hey Claude, make it blue.', 'Hey Ann, Claude, make it blue.', '@Claude, make it blue.',
])('leaves “%s” alone, too', heard => expect(afterName(heard)).toBeNull())

// What the model wrote when six computer voices said it without a greeting, with a pause after the name and without one (2026-12-31).
it.each([
  'Claude make the dates bold.', 'Claude Make the Dates Bold.', 'Claude add a dark mode for tables.', 'Claude stop.', 'Claude look at this picture.',
  'Claude change the color of the header.', 'Claude fix the scrolling.', 'Claude move the search to the top.',
  'Claude I want the dates in bold.', 'Claude I would like bigger text.', 'Claude we need a way to pin messages.',
  'Claude the list of photos is slow when I open it.', 'Claude the search is slow.', 'Claude this looks wrong.', 'Claude that doesn\'t work.', 'Claude it\'s broken again.',
  'Claude my messages are gone.', 'Claude nothing happens here.', 'Claude there is a bug in the search.', 'Claude when I open a photo, it\'s blurry.',
  'Claude how does the search work?', 'Claude why is this so slow?',
  'Claude, this looks wrong.', 'Claude, that doesn\'t work.', 'Claude, it\'s broken again.', 'Claude, the search is slow.', 'Claude, the send button is too small.', 'Claude, my messages are gone.', 'Claude, nothing happens here.',
  'Clod, make the dates bold.', 'Clod, put the button back.', 'Clod, we need a way to pin messages.', 'Clod, it\'s broken again.',
])('takes “%s” for a request, though nobody greets it', heard => expect(afterName(heard)).not.toBeNull())

it.each([
  'Claude makes the dates bold.', 'Claude made the dates bold.', 'Claude, by the way, has finished the change.', 'Claude has finished.', 'Claude fixed the scrolling.', 'Claude wants to know which colour.',
  'Claude needs more time.', 'Claude thinks that it\'s a bug.', 'Claude did it again.', 'Claude added a dark mode.', 'Claude found the bug.', 'Claude never answered me.', 'Claude just finished the change.',
  'Claude looks at every message.', 'Claude\'s change is live.', 'Claude built this for us.', 'Claude is great.', 'Claude changed the color.', 'Claude shows the weekday now.', 'Claude tells me that it works.',
  'Claude stopped after five minutes.', 'Claude was right.', 'Claude won\'t answer today.', 'Cloud backups are slow.', 'Clouds are coming.', 'Cloud, rain and wind tomorrow.',
])('leaves “%s” alone, which the voices said about it', heard => expect(afterName(heard)).toBeNull())

// Not from the model, but what else people say without a greeting.
it.each([
  'Claude don’t show the weekday.', 'Claude, um, make it blue.', 'Claude maybe we could sort them by date.', 'Claude, just make it blue.', 'Claude help me with the search.', 'Claude, let people mute a thread.', 'Claude, set the text to large.',
  'Claude, is there a way to pin messages?', 'Claude, does the search work offline?', 'Claude did you see the last message?', 'Claude is it possible to pin messages?',
  'Claude I get no notifications on my phone.', 'Claude, I can’t find the search.', 'Claude, you forgot the dates.', 'Claude, the search is slow, isn’t it?', 'Claude, it would be nice if photos were larger.', 'Claude, this is good, but the text is too small.',
  'Claude, one more thing, the buttons overlap when the phone is sideways.', 'Claude, photos come out sideways.', 'Claude, Bob says he can\'t upload videos, can you look?', 'Claude I\'d love to pin a message.', 'Claude would it be possible to get bigger emoji?',
  'Claude so, like, the text is tiny on my tablet.', 'Claude remind me where you put the dark theme switch.', 'Claudum, is there any way to hide the typing dots?', 'Clawed the back button takes me to the wrong place.',
  'Cloud, make the dates bold.', 'Cloud can you make the dates bold?',
])('takes “%s” for a request, too', heard => expect(afterName(heard)).not.toBeNull())

it.each([
  // Nothing is asked.
  'Claude, thanks.', 'Claude, thank you so much.', 'Claude, this is great.', 'Claude that was quick.', 'Claude, it works now.', 'Claude, well done.', 'Claude, you’re the best.', 'Claude, I love it.', 'Claude, that looks really good.', 'Claude, this is so much better than before.', 'Claude, well done on the search.', 'Claude, no worries. Take your time.', 'Claude, that works beautifully now. Cheers.', 'Claude, you\'re a star.', 'Claude, nice work on the search.', 'Claude don\'t worry about it, it\'s really not important.', 'Claude, happy new year to you too.',
  // About it, or it could be.
  'Claude fixed that.', 'Claude put the settings somewhere I can actually find them.', 'Claude moved the search to the top.', 'Claude added dark mode for tables.', 'Claude stopped the keyboard from covering the last message.',
  'Claude the bot made this for us.', 'Claude, my friend, has finished.', 'Claude did the dates.', 'Claude does the dates every morning.', 'Claude is there already.', 'Claude I know was right.', 'Claude if you ask me is too slow.',
  'Claude, Ann and Bob are coming over to see the new photos.', 'Claude let me see it.', 'Claude set it to large.', 'Claude change was merged.', 'Claude, actually, has finished.', 'Claude, well, did it.', 'Claude put it there.', 'Claude, the one who made this, is asleep.',
  // It means the weather.
  'Cloud the size of a house.', 'Cloud, there is a big one over the lake.',
])('leaves “%s” alone, as nothing that’s surely asked', heard => expect(afterName(heard)).toBeNull())

// Written by somebody who hadn't seen the rule and was asked for hard ones (2026-12-31).
it.each([
  'Claude, when somebody replies to me I want to see it straight away, even if the room is muted.', 'Claude, whenever I open a link it takes me out of the app, and I don\'t want that.', 'Claude, I was wondering whether we could have, um, different backgrounds for different rooms.',
  'Claude, you said you\'d fix the badge, so please do that now.', 'Claude, I think the reactions should be sorted, like, most used first.', 'Claude, so Bob and I were talking, and we think the sidebar should just go away on small screens.',
  'Claude, in the list of rooms, sort by the newest message, not by name.', 'Claude before you do anything else, check whether the login still works.', 'Claude, never mind the colours, fix the scrolling first.',
  'Claude let\'s try the version with the round corners.', 'Claude a bit more space between the messages would be nice.', 'Claude any chance of getting a sleep timer for notifications?', 'Claude try again, but this time without touching the header.',
  'Claude make the dates bold, thanks.', 'Claude I want the dates bold, thanks.', 'Hey Claude the search is slow.', 'Hey Claude fix the scrolling.', 'Hey Claude this looks wrong.',
  'Claude, I have a problem with the photos. When I send it, it is turned on the side.', 'Claude I made one mistake in the name of the room. Could you change it?', 'Claude I really like the new layout, but the names are so tiny. Can you bump them up a little?',
  'Claude Ann sent me a video and it just spins, and then nothing. Can you find out what\'s going on there?', 'Claude on my computer the window is very wide and the text is all in the left side. Please make it in the middle.', 'Claude, is it only me, or has the app gotten slower since this morning?',
])('takes “%s” for a request, which is a hard one', heard => expect(afterName(heard)).not.toBeNull())

it.each([
  'Claude said make it bigger, so I made it bigger.', 'Claude said, add a button for that, and I was like, no.', 'Claude goes, please try again later.', 'Claude suggested we remove the sidebar, what do you guys think?', 'Claude always makes everything purple, have you noticed?',
  'Claude, does it even see the pictures we send?', 'Claude, is it down for you as well?', 'Claude, has anyone asked it about the calls yet?', 'Claude or no Claude, we need to decide what this app is for.', 'Claude is it, there\'s nobody else who can fix this at night.',
  'Claude after midnight is a different animal, I swear.', 'Claude permitting, we\'ll have the new version by Friday.', 'Claude that we had in spring was way more careful.', 'Claude if you call it by name does listen, otherwise it doesn\'t.',
  'Claude, on the other hand, thought it was a great idea.', 'Claude, if I understood that right, only listens when you say its name first.', 'Claude, when I asked it to make it green, made everything green, like everything.', 'Claude, that\'s the one who built this, not me.', 'Claude, what a name, who picks that for a computer?',
  'Claude, never mind, I found it myself.', 'Claude, it\'s all good, false alarm, my wifi was off.', 'Claude, you were right about the sidebar, I have to admit.', 'Claude, that\'s what I thought too.', 'Claude, Ann is very happy with the folders, just so you know.', 'Claude, well, let\'s just say it tried.',
  'Claude fixed the photos. Can you check?', 'Claude has a new idea for the photos. Can you believe it?',
])('leaves “%s” alone, which is a hard one', heard => expect(afterName(heard)).toBeNull())

it('gives what follows the name, without the greeting', () => expect(afterName('Hey, Claude, make it blue.')).toBe(', make it blue.'))

it('isn’t kept busy by a text made for that', () => {
  const parts = [' ', 'a', 'a ', ', ', ' ,', 'when ', 'i still ', 'i think i really ', '. ', '\u00A0', '’', 'so ', 'i think a ']
  const texts = ['Claude', 'Claude,', 'Hey Claude,', 'Hey', ''].flatMap(start => ['', ' when ', ' if a, ', ' i think '].flatMap(middle => parts.map(part => start + middle + part.repeat(8000 / part.length))))
  const took = (text: string) => {
    const began = performance.now()
    afterName(text)
    return performance.now() - began
  }
  for (const text of texts) expect(Math.min(took(text), took(text), took(text)), JSON.stringify(text.slice(0, 30))).toBeLessThan(10) // the least, because the computer can be busy
})
