// @vitest-environment node
import {describe, expect, it} from 'vitest'
import {afterName} from './called'

// Many are what the real model wrote when computer voices said them, with a comma only where there was a pause. The others were written by
// people and models. Put a sentence that the rule gets wrong here before you change it, and compare it on others as well:
// docs/decisions/0005-voice-transcription.md, "Hearing a name".

describe('is a call', () => {
  it.each([
    'At Claude, Show the Weekday.', 'At Claude, show the weekday.', 'Hey Claud, make the dates bold.', 'Hey Claude I also want the send button to be bigger.',
    'Hey Claude I want the send button to be bigger.', 'Hey Claude can you make the dates bold?', 'Hey Claude fix the scrolling.',
    'Hey Claude make the send button bigger please.', 'Hey Claude the search is slow.', 'Hey Claude this looks wrong.', 'Hey Claude, can you make the dates bold?',
    'Hey Claude, the send button is too small.', 'Hey Claude? Make the dates bold.', 'Hey clot, make the dates bold.', 'Hey, Claude, make the dates bold.',
    'Hi Claude, please add a dark mode for tables.', 'OK. Claude, make the dates bold.', 'Ok Claude add a dark mode.', 'Okay Claude, show the weekday beside each date.',
    'Okay Claude, stop.', 'Okay cloud please fix the scrolling.', 'hey claude let’s make it blue',
    'Good morning Claude, the search is slow.', 'So Claude, the search is slow.',
  ])('“%s”, with a greeting', heard => expect(afterName(heard)).not.toBeNull())

  it.each([
    "Claude, Bob says he can't upload videos, can you look?", 'Claude, I can’t find the search.', 'Claude, I do not want the dates in bold.',
    'Claude, I don’t want the dates in bold.', 'Claude, I have a problem with the photos. When I send it, it is turned on the side.',
    'Claude, I really do need larger text.', 'Claude, I still want a better list of photos.', 'Claude, I think the reactions should be sorted, like, most used first.',
    'Claude, I think we also need a dark mode.', 'Claude, I was wondering whether we could have, um, different backgrounds for different rooms.',
    'Claude, I’d like bold dates.', 'Claude, actually, the photos are too small.', 'Claude, dark mode, but actually dark, not grey.',
    'Claude, does the search work offline?', 'Claude, fix the scrolling.', 'Claude, if I tap a photo, nothing happens and I have to go back.',
    'Claude, in the list of rooms, sort by the newest message, not by name.', 'Claude, is it only me, or has the app gotten slower since this morning?',
    'Claude, is there a way to pin messages?', 'Claude, it works on my phone and crashes on the laptop.', 'Claude, it would be nice if photos were larger.',
    "Claude, it's broken again.", 'Claude, just make it blue.', 'Claude, let people mute a thread.', 'Claude, make the dates bold.', 'Claude, my messages are gone.',
    'Claude, never mind the colours, fix the scrolling first.', 'Claude, nothing happens here.', 'Claude, on my phone, the send button is hidden behind the keyboard.',
    'Claude, one more thing, the buttons overlap when the phone is sideways.', 'Claude, photos come out sideways.', 'Claude, set the text to large.',
    'Claude, so Bob and I were talking, and we think the sidebar should just go away on small screens.', "Claude, that doesn't work.",
    "Claude, that's why I asked for a bigger font.", 'Claude, the bot messages should have a different color.', 'Claude, the header is broken on my phone again, thanks.',
    'Claude, the model name should not be shown.', 'Claude, the photos are slow. Can that be faster?', 'Claude, the photos don’t load on my phone.',
    'Claude, the right column is cut off.', 'Claude, the search is slow, isn’t it?', 'Claude, the search is slow.', 'Claude, the send button is too small.',
    'Claude, the way photos load right now is that they wait, and then they show. What is the waiting about?', 'Claude, this is good, but the text is too small.',
    'Claude, this looks wrong.', 'Claude, um, make it blue.', 'Claude, we’d like tables.', 'Claude, when I open it, photos are missing.',
    'Claude, when somebody replies to me I want to see it straight away, even if the room is muted.',
    "Claude, whenever I open a link it takes me out of the app, and I don't want that.", 'Claude, why is the text so small?', 'Claude, you forgot the dates.',
    "Claude, you said you'd fix the badge, so please do that now.", 'Claude. I still want bigger text.',
    'Claude, does it work offline?', 'Claude, looks wrong.', 'Claude, crashed again.', 'Claude, can Ann see my messages?', "Claude, looks good, let's merge it.",
    'Claude, in dark mode, is there a way to make links lighter?', 'Claude, thanks. Now do the same for the tablet.', 'Claude, no, left.', 'Claude, the send button is hidden behind the keyboard, thanks.', 'Claude, the photos are blurry on my phone, thanks.',
  ])('“%s”, after a pause', heard => expect(afterName(heard)).not.toBeNull())

  it.each([
    "Claude Ann sent me a video and it just spins, and then nothing. Can you find out what's going on there?", 'Claude I get no notifications on my phone.',
    'Claude I hate the new font.', 'Claude I keep losing the draft.', 'Claude I made one mistake in the name of the room. Could you change it?',
    'Claude I really like the new layout, but the names are so tiny. Can you bump them up a little?', 'Claude I think I want the old one back.',
    'Claude I want the dates bold, thanks.', 'Claude I want the dates in bold.', 'Claude I was wondering if photos could be larger.', 'Claude I would like bigger text.',
    "Claude I'd love to pin a message.", "Claude I've lost my drafts.", 'Claude Make the Dates Bold.', 'Claude a bit more space between the messages would be nice.',
    'Claude add a dark mode for tables.', 'Claude any chance of getting a sleep timer for notifications?',
    'Claude before you do anything else, check whether the login still works.', 'Claude can you add a button, thanks', 'Claude can you make the text larger?',
    'Claude change the color of the header.', 'Claude did you see the last message?', 'Claude don’t show the weekday.', 'Claude everything is slow.',
    'Claude fix the scrolling.', 'Claude forget what I said about the header.', 'Claude get rid of the header.', 'Claude have a look at the search.',
    'Claude help me with the search.', 'Claude how does the search work?', 'Claude is it possible to pin messages?', "Claude it's broken again.",
    'Claude let me pin messages.', "Claude let's try the version with the round corners.", 'Claude look at this picture.', 'Claude make the dates bold, thanks.',
    'Claude make the dates bold.', 'Claude maybe we could sort them by date.', 'Claude move the search to the top.', 'Claude my messages are gone.',
    'Claude nobody gets the notifications.', 'Claude nothing happens here.',
    'Claude on my computer the window is very wide and the text is all in the left side. Please make it in the middle.', 'Claude photos load too slowly.',
    'Claude polls.', 'Claude put a timer in the chat.', 'Claude remind me where you put the dark theme switch.', 'Claude restore the button.',
    'Claude so, like, the text is tiny on my tablet.', 'Claude stop.', 'Claude switch to the old layout.', "Claude that doesn't work.",
    'Claude the list of photos is slow when I open it.', 'Claude the search is slow.', 'Claude there is a bug in the search.', 'Claude this looks wrong.',
    'Claude try again, but this time without touching the header.', 'Claude we need a way to pin messages.', "Claude when I open a photo, it's blurry.",
    'Claude when I tap a photo nothing happens.', 'Claude why is this so slow?', 'Claude would it be possible to get bigger emoji?',
    'Claude tables are too wide.', 'Claude can people see when I delete something?', 'Claude can Ann see my messages?',
  ])('“%s”, without a pause', heard => expect(afterName(heard)).not.toBeNull())

  it.each([
    'Add Claude, can you make the button blue?', 'Add Claude. Make the dates bold.', 'But Claude, make the dates bold.',
    'Claudum, is there any way to hide the typing dots?', 'Clawed the back button takes me to the wrong place.', "Clod, it's broken again.", 'Clod, make the dates bold.',
    'Clod, put the button back.', 'Clod, we need a way to pin messages.', 'Cloud can you make the dates bold?', 'Cloud, make the dates bold.',
  ])('“%s”, though the name was misheard', heard => expect(afterName(heard)).not.toBeNull())

  // What it costs that every other sentence is one. If a change moves some of these to the group where they belong, all the better.
  it.each([
    'Claude I know was right.', 'Claude I think is right.', 'Claude add-ons are great.', 'Claude after midnight is a different animal, I swear.',
    'Claude build is broken.', 'Claude change that you approved is live.', 'Claude change was merged.', 'Claude did the dates.', 'Claude does the dates every morning.',
    "Claude don't worry about it, it's really not important.", 'Claude every now and then forgets who I am.', 'Claude help was great.',
    'Claude if you ask me is too slow.', "Claude if you call it by name does listen, otherwise it doesn't.",
    "Claude is it, there's nobody else who can fix this at night.", 'Claude is there already.', 'Claude let me see it.', 'Claude let us down.',
    "Claude permitting, we'll have the new version by Friday.", 'Claude put it there.', 'Claude put the button back.',
    'Claude put the settings somewhere I can actually find them.', 'Claude set it to large.', 'Claude that was quick.',
    'Claude that we had in spring was way more careful.', 'Claude the bot made this for us.', 'Claude this morning broke the search.',
    'Claude, Ann and Bob are coming over to see the new photos.', 'Claude, Ann and Bob are here.', 'Claude, Ann is very happy with the folders, just so you know.',
    'Claude, Ann, my sister and Bob are coming tomorrow.', 'Claude, I mean, the one in the chat.', 'Claude, I see it.', 'Claude, I think, did that already.',
    'Claude, as always, it was great to use.', 'Claude, forget it.', 'Claude, has anyone asked it about the calls yet?', 'Claude, is it down for you as well?',
    "Claude, isn't it great?", "Claude, it's fixed.", "Claude, that's the one who built this, not me.", "Claude, that's what I thought too.",
    'Claude, the bot made this for us.', "Claude, well, let's just say it tried.", 'Claude, what a name, who picks that for a computer?',
    'Claude. That is the one who built it for all of us.', 'Claude. That’s who built it.', 'Claude? No idea.', 'Hey Claude Evans says send button talk bigger.',
    'Okay Claude I think is done with it.', 'Okay Claude fix is live.',
    // With a pause that nobody makes there.
    'Claude, does it even see the pictures we send?', 'Claude, finished the change.', 'Claude, said the build failed.', "Claude, thinks it's a bug.", 'Hey Claude, and Ann.',
  ])('“%s”, though it isn’t meant as one', heard => expect(afterName(heard)).not.toBeNull())
})

describe('isn’t a call', () => {
  it.each([
    "At Claude's suggestion, I changed the dates.", 'At cloud level we need more storage.', 'Claude added a dark mode.', 'Claude added dark mode for tables.',
    'Claude always makes everything purple, have you noticed?', 'Claude and I talked about the dates.', 'Claude built this for us.', 'Claude can do that.',
    'Claude changed the color.', 'Claude did it again.', 'Claude fixed that.', 'Claude fixed the photos. Can you check?', 'Claude fixed the scrolling.',
    'Claude found the bug.', 'Claude goes, please try again later.', 'Claude has a new idea for the photos. Can you believe it?',
    'Claude has finished the change, have a look.', 'Claude has finished.', 'Claude is still working on the buttons.', 'Claude just finished the change.',
    'Claude looks at every message.', 'Claude made the dates bold.', 'Claude makes the dates bold.', 'Claude moved the search to the top.', 'Claude needs more time.',
    'Claude never answered me.', 'Claude or no Claude, we need to decide what this app is for.', 'Claude said make it bigger, so I made it bigger.',
    'Claude said that the build failed.', 'Claude said, add a button for that, and I was like, no.', 'Claude shows the weekday now.',
    'Claude stopped after five minutes.', 'Claude stopped the keyboard from covering the last message.',
    'Claude suggested we remove the sidebar, what do you guys think?', "Claude thinks that it's a bug.", 'Claude totally forgot about the dark mode.',
    'Claude understood half of it.', 'Claude wants to know which colour.', 'Claude was right.', "Claude won't answer today.", "Claude's answer was wrong.",
    "Claude's change is live.", 'Claude, I think, can do that for us.', 'Claude, actually, broke the search again last night.', 'Claude, actually, has finished.',
    'Claude, by the way, has finished the change.', 'Claude, by the way, has finished.',
    'Claude, if I remember that right, said the build failed.', 'Claude, if I understood that right, only listens when you say its name first.',
    'Claude, my friend, has finished.', 'Claude, our bot, can do that for you.',
    'Claude, the AI, finished the change that we were all waiting for.', 'Claude, the AI, finished the change.', 'Claude, the one who made this, is asleep.',
    'Claude, this is so much better than before.', 'Claude, um, never answered me yesterday.', 'Claude, well, did it.',
    'Claude, when I asked it to make it green, made everything green, like everything.', 'Claude, who made this for all of us last week, is asleep.',
    'Claude, who made this, is asleep.', 'Claude’s answer was wrong.', 'Hey Ann, Claude, make it blue.', "Hey Claude's answer was wrong.",
    'Hey Claude.', 'Hey Claudette, make it blue.', 'Hey Claudé, make it blue.', 'Hey cloudy, make it stop.', 'Hey, Claude said that the build failed.',
    'Hey, cloud storage is full again.', 'Okay Claude fixed it.', 'Okay cloud build is broken.', 'Okay cloud, now I see.',
    'Okay cloud, we really need more storage for all of the photos.', 'Okay, Claude is done with the buttons.', 'Okay, cloud backups are working now.',
    'Okay. Cloud, rain, and wind tomorrow.',
  ])('“%s”, which says something about Claude', heard => expect(afterName(heard)).toBeNull())

  it.each([
    'Claude is great.', 'Claude tells me that it works.', 'Claude, I love it.', 'Claude, I really like it.', "Claude, don't worry about it.", 'Claude, good morning.',
    'Claude, happy new year to you too.', 'Claude, it works now.', "Claude, it's all good, false alarm, my wifi was off.", 'Claude, keep it up.',
    'Claude, never mind, I found it myself.', 'Claude, nice work on the search.', 'Claude, no worries. Take your time.', "Claude, okay, thanks, I'll tell the others.",
    'Claude, on the other hand, thought it was a great idea.', 'Claude, see you tomorrow.', 'Claude, thank you so much.',
    'Claude, thank you very much, now I can read it without my glasses.', 'Claude, thanks.', 'Claude, that looks really good.',
    'Claude, that works beautifully now. Cheers.', "Claude, that's hilarious.", 'Claude, the new colors look great.', 'Claude, this is great.',
    'Claude, well done on the search.', 'Claude, well done.', 'Claude, you were right about the sidebar, I have to admit.', "Claude, you're a star.",
    'Claude, you’re the best.', 'Hey Claude, thanks.', 'Hi Claude, that looks really good.', 'Okay Claude, well done.',
  ])('“%s”, which is only thanks or praise', heard => expect(afterName(heard)).toBeNull())

  it.each([
    '', '@Claude, make it blue.', 'Add Claude please.', 'Add Claude to the room.', 'Add Claude, Bob and Ann to the room.', 'Add Claude, please.',
    'Add Claude, we also need Ann.', 'Add milk, make it two.', 'But Ann, why did you do that?', 'But Claude, I think, did that already.', 'Claude',
    'Claude Code crashed on me. Could you restart yours?', 'Claude-based apps are slow.', 'Claude.ai is down.', 'Cloud backups are slow.', 'Cloud storage is expensive.',
    'Cloud the size of a house.', 'Cloud, rain and wind tomorrow.', 'Cloud, there is a big one over the lake.', 'Clouds are coming.',
    'I asked Claude to make the dates bold.', 'So, hey Claude, make it blue.',
  ])('“%s”, which is about something else', heard => expect(afterName(heard)).toBeNull())
})

it('gives what follows the name, without the greeting', () => expect(afterName('Hey, Claude, make it blue.')).toBe('make it blue.'))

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
