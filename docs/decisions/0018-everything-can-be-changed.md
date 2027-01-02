# 18. Everything in achat can be changed from inside

2026-12-26. **Proposed.** Steps 1 and 3 are built, and [the architecture](../architecture.md#extension-points) says how it works. The rest is the plan, in order. What the owner has answered so far is under "The owner's answers".

[Decision 7](0007-changing-achat-by-asking.md) says who a change is for and how one travels. This one says what can be changed, and what every feature has to do for that.

## What was missing

Our features are lists of contributions to extension points, which works well for *adding*. It fell short in four ways:

1. **Changing what's there.** An extension can replace a contribution by using its id. It can't put something around one, change only its words, or switch it off.
2. **Opening a point is work.** Each needs its own guards and its own way to be read for a room. So extensions of rooms get one of 22.
3. **No React.** An extension is plain JavaScript that can't import anything, and most points want a component.
4. **The shell is closed.** A row in the room list, the header, the text box and the colours aren't contributions at all.

## One mechanism

- **A point says who may use it, where it's defined:** `room` (extensions of rooms, and personal ones), `person` (personal ones only), or `none`. There is no default, so whoever adds a point has to decide.
- **The guards are the same for all.** Whatever an extension contributes gets wrapped once, whatever the point: a function that throws or takes too long, and a component that breaks, leave achat as if the extension weren't there. Nothing can interrupt a function that never comes back: achat hangs, and at the next start that extension is off.
- **`change(point, id, how)`** gives an extension what's there and takes what it returns: with other words, with something around it, or `null` to switch it off. It works for every point, ours and other extensions' alike. This is Knowledge Medium's `actionTransformsFacet`, for everything instead of only for actions.
- **`useFacet` knows which room it's in.** So a new place in the app follows a room's extensions without its author thinking of it.
- **Order:** achat's own, then the room's, then yours. The later one wins.
- **Extensions get React** (`createElement` and the hooks), and what they need of `src/app`, as an argument. No JSX, still nothing to compile.

## One list of actions

Asked for by the owner, 2026-12-27: extensibility should be built along with the app, with an "action system for shortcuts, things like that". Whether to build the missing points now, starting with one shared list of actions: "Yes, start now and migrate the existing code to use things."

Until then, what people can do was in a list for each place it's reached from: the menus of a message, a conversation and a person, and two of shortcuts. Each had its own form, so "Mute" couldn't simply get keys. Now an action is described once, in `actionsFacet`, and says what it's about. A menu, a swipe and keys are ways to reach it.

The owner about the design: "If you look at knowledge medium, we can decorate actions. That seems a good property to have." So `change` is there for our own features as well, not only for extensions, and it can take many at once.

Who may use an action, and what it gets, depends on what it's about. An extension can neither change nor replace one about something that isn't open to it.

A shortcut is an action with keys ([decision 20](0020-keyboard.md)), and ⌘K finds actions by their words.

From Knowledge Medium come the single description, the one function that runs all of them, and keys by an action's id. Not taken:

- **Contexts that a part of the app switches on and off.** achat works out where someone is when they press something, so nothing can be out of date.
- **Separate answers for "show it" and "it can run".** With one, no way runs what a menu hides.
- **Going on to the next action when one declines.** `applies` says it before.
- **A wrap around running** (`actionDispatchWrap`), apart from the one around what an action is. It's for seeing every action run without changing any. Nothing here needs that, and `change` with `'*'` can put something around each `run`.

## What it's open along

| | Today, for our own features | To add |
|---|---|---|
| How a message looks, what's with it and beside it, and how messages are grouped | Yes | |
| What people can do: menus, swiping, tapping twice, shortcuts, ⌘K | Yes | |
| Panels, screens, banners, notices, settings | Yes | |
| Text box | Controls, modes, suggestions, the plus, and other words for what's about to be sent (only for one's own, and shown before) | The box itself |
| Row in the room list, order of the list, header of a room | What a row says under the name | A few named *parts* of the shell, which `change` can wrap or replace |
| Colours and sizes | | A theme: values for the variables in `styles.css`, for one room or for all |
| Something new was said | | A function that hears of each new message |
| Notifications | What they show of a room, sound, sign and name, as data that the service worker reads. It can't run extensions | A picture of one's own |

Parts are a promise: changing one later breaks whoever replaced it. So few, and only on demand.

**Closed**, and nothing can replace, wrap or switch it off: signing in and out, recovery and verification, trust warnings, the page about extensions and the way there, and merging. The shell draws a message's own warning. Those in quotes and lists are drawn by features, so what shows one is `fixed`, until the shell does it. Single contributions can be `fixed`, such as the notice that another device wants to be verified.

These limits keep honest code from doing harm by accident. They don't stop code that means harm (see "Sandbox").

## Who may do what

| | A room's | Yours | Everyone's |
|---|---|---|---|
| What it is | A file the room carries | A file your account carries | achat's own code |
| Acts | In that room, once it's open | Everywhere, or in rooms you name | Everywhere |
| Points | `room` | `room` and `person` | All |
| Gets | That room's messages and people | What's on a list of `ChatApi`: reading, and with a tap most changes. Never other extensions, notifications, verifying or devices | Everything |
| Sends messages | When you tap or press something. By itself only an answer, if you allow that | The same | |
| On | When you've agreed to exactly this code, on one of your devices | The same | After review, tests and an approval |

With `atOnce` in `composerSuggestersFacet`, a conversation's extension can change what somebody types without a tap: it's visible, and undo takes it back.

What it gets and when it may send are rules for honest code, like the closed points. Until there's a sandbox, nothing enforces them against code that means harm: that can read all chats, send them somewhere and write as you, and switching it off doesn't undo what it did. achat says so in these words before anyone turns one on, and asks to turn on only code by someone you'd trust with all of your chats, and with your name.

**A personal one** is kept in the account's data, encrypted with the key that the recovery key unlocks, as reminders are. The list has the hash of each one's code, which is an entry of its own, because an entry can have 64 KB. [Long code](#long-extensions) is a file. It also says who sent the message that the code is from, and whether you changed it, and the page shows that. Once you've put other code in its place, it says nothing. The server can't read any of it, or add code. So agreeing once counts for all your devices, and so does switching it off.

**Your yes or no to a room's extension** is in the same list, by the room, the message with the code, and the code's hash. The code itself stays in the room, [long code](#long-extensions) also in the account, and what comes from there runs only if it has that hash. So the server learns nothing of your decision and can't make one, and new code asks again on all devices until one of them has your answer. A no to code that you never agreed to has no hash, so it can't become a yes when two devices bring their lists together. The one exception is [below](#new-versions-without-asking).

**What's on is what the conversation has.** A decision stays when somebody removes the extension from the conversation, because it can come back. If it does, under the same id, theirs starts again, also if it comes back with another version. achat gives each one that's added a new id, so only another client does that. So “Your extensions” asks the server what each of these conversations has by now, and leaves out what's gone: otherwise one that was removed and offered again would stand there twice, both of them on. Without an answer it shows what was decided.

The server can hold back a change, such as switching one off, or bring back an older list. So each device keeps a copy, of the list and of the code, and merges it with what the account has. Each extension counts its changes, and nothing older counts. An off holds until someone who knew of it turns the extension on. A new device can't know, so it shows what it would run and asks once. If all you ever said was no, there's nothing to ask about.

From its copy, a device starts extensions at once and without a connection, and switching one off works without one, too. If the account's data is lost, or another app replaced it with something that isn't such a list, a device puts its copy back. A device that was never unlocked has only what was added on it.

**One extension is one thing, with one answer to "Who should have it?"** Only me, everywhere or in one conversation, or everybody in a conversation. The owner had added one for themselves, offered it to the conversation, and then switched off their own because both ran. So the answer moves the extension instead of copying it: "Everyone in a chat" puts it there, on for whoever did that, and each of the others is asked. Each answer says what others notice. "Suggest it for everyone" sends it to the group chat as a request to Claude, who makes it part of achat. **Since [decision 33](0033-one-extension.md) the answer adds a place:** theirs stays where it is, and the same code runs once.

**Admins can let everyone offer them.** The switch is on the conversation's page "Extensions", for those who may change roles. It sets the level that `dev.achat.room.extension` takes to that of people without a role. Matrix has one level for all that can be done with such an event, so everyone may then also change and remove those that are there, and the question before says so. What runs doesn't change with that: each person still decides, and new versions come without asking only from the people that somebody chose by name. That goes for those who had lost their role, too: they may change it again then. Switching it off sets the level that other settings of the room take, so a room that had a stricter one for extensions has to set that again. There's no switch where people without a role can't write, because the code goes there as a message.

**And back.** "Make it yours" on a conversation's extension copies it into your own, to have it everywhere. Like any code, you see it once more before it's on. The conversation's one is turned off for you then, or you'd have it twice there. It's a copy: a new version in the conversation changes nothing in yours. **Since [decision 33](0033-one-extension.md) it's called "Use it everywhere"** and is one more place, which gets the same versions as the others. The conversation's one stays on, and the code runs once.

**A new version is one step, but still a yes.** The owner had Claude make a theme and wanted to go on improving it in the thread. So an update shows only what changed and has one button. That's enough when it's from the same verified person in an encrypted conversation. From anywhere else it's as much as something new, because the name alone says nothing: anybody can choose it. For one's own, nothing proves that a version is newer, because ordinary messages don't say what they come after. So the page never says that it is. It shows what changes, and says so if it's the version they had before. **Since [decision 33](0033-one-extension.md) it begins with what changed, whoever it's from,** and only the warning is shorter for the same verified person. One press also gives it to the chats that have the same version, if the person leaves them ticked.

### New versions without asking

"When you update a room's extension, should others who use it get the new version without being asked?" The owner, 2026-12-28: **"Each person chooses".** So a new version asks as before, unless somebody chose otherwise, for one extension in one conversation that they have on. It's the only way for code to run that nobody looked at first. So:

- **It's for people, by name and id,** not for whoever may change the conversation at the time. The question lists those who may and whom the person has verified. It says that code by them runs unseen, on all devices, and what code can do. Versions by somebody who may change it only later, or who isn't verified, go on asking.
- **Whatever isn't certain asks, each time** (`taking.ts`): the message is encrypted and has no warning, not even a small one. The sender is verified at that moment, put it there themselves, and may still do that. The message is nothing but what achat writes for that, so nobody passes on code without knowing. achat compares its words one by one (`isAsWritten` in `roomExtensions.ts`), and takes both those of today and those it wrote until 2027-01-01. An achat from before then knows only the old ones, so there a new version asks, also where it needn't, until that achat is updated. Saying yes to it there ends the choice on all of the person's devices.
- **Only forwards.** The new version has to come after the one that the person has, by the hashes in the messages, however many were missed in between. So the server can't bring back an old one, or answer with another message.
- **Any off, any "ask again" and any "Keep mine" ends it,** on whichever device, and however late it's heard. The choice says how often that had happened when it was made, and counts only as long as that's still so (`isTaking`). So nothing that happens at the same time brings it back, nor does an older list. Before a device takes a version, it asks the server for the newest list. If it can't have one, or only an older one than it knows, the version asks. That's as far as it goes: a server that means harm can hold back what another device has just said.
- **What came stays marked until somebody has looked at it,** apart from the choice: whose each version was, also those in between, whose code ran as well. "Always ask me first" doesn't take that away, nor does removing the extension. On a device where the person had said that new versions ask, one that came to another device waits. Two devices bring these marks together one by one, so no other decision takes one away.
- **Saying yes by hand to a version that may not be the next one ends the choice,** because what comes after that isn't known to be newer than what they had.
- **They're told** by a line in the conversation and in "Your extensions", with what changed since the last version that they know. One press leads back. That makes the older version one of their own, only for there, because the conversation itself has the new one. Code that means harm could hide the line, and the question says so.
- **It can go from one to the next.** An extension can do what its person can, so also put new versions there in their name. Whoever takes theirs without asking runs that. The question says so.
- **Only for one that they have from that conversation alone,** since [decision 33](0033-one-extension.md). Otherwise unseen code would get into other places, or they'd have two versions. Adding it anywhere else ends the choice, and its page says so. A version that takes the name of another one that they have asks, too.
- **After ten that nobody looked at, it asks.**

It isn't there for one's own extensions, which come in ordinary messages. Those don't say what they come after, and Claude passes on what others in a thread asked for, in a chat that isn't encrypted today ([116](https://github.com/Stvad/achat/issues/116)).

### Long extensions

The owner, 2026-12-31: “we probably want to default to files for something over threshold, and we should be supporting extensions that are way larger than 45 kilobytes.” Until then, one had to fit into an event, which may have 64 KB and is a third longer once it's encrypted. Now what fits goes as before, and anything longer goes as a file. achat decides that by itself: nobody is asked, and the button and the page with all of the code are the same.

**One way to keep long code** (`src/chat/codeFiles.ts`), wherever an event would have the code itself. The event has a reference instead: `hash` (SHA-256 of the code), `size` in bytes, and either `url`, or `file` as Matrix has it for every encrypted file, with its key.

| | Short | Long |
|---|---|---|
| One's own, in the account's `dev.achat.extension.<place>` | `{source}` | `{file: reference}` |
| A conversation's, in the message's `dev.achat.extension` | `{id, source, …}` | `{id, file: reference, name, …}` |
| Sent to somebody | The code in the text | A file with some words (`m.file`), and `dev.achat.extension.file: {hash, name}` |

- **The hash is the one that a person's yes is about,** so that means the same as before: exactly the code that they saw. What's fetched counts only if it has this hash and size, and the name that its message says. Otherwise achat shows none of it.
- **Nothing is fetched until somebody presses the button,** or opens the page about it. Before that, achat goes by what the message says of itself. Who sent it, whether it was encrypted and the rest beside the button come from the same message as for short code. A file's message is asked for anew, because the engine leaves out what it doesn't know, and the server could answer with another. So it counts only if it's by the same person and has the same file as the one on the screen, and the page shows how far that answer can be trusted itself. A message's words and the file's name are its sender's, so the page goes by what's in the code.
- **Files follow the conversation:** encrypted, unless the conversation is known not to be. One's own always are. The server sees that there's a file, how large it is and when it's used.
- **The version of a conversation's extension** goes by the hash, not by the code. So whether one comes after another can be told without fetching either, also once a file is lost.

**Files get lost.** A server may delete them after a while, and a message with its key can be deleted.

- **Whoever has one on keeps it.** It runs from the device's own copy, without asking the server first. There's another one in their account, which their device uploaded itself: of each long one of their own, and of a conversation's after they turned it on.
- **It comes back by itself.** After each start, a device asks the server whether these files are still there, without fetching them, and uploads what's gone again, in the same place, if it has code with exactly the hash in the account's list. Two devices that do so at once put the same there. Synapse counts asking as a use, and deletes first what nobody has used for long.
- **The account's list names no file before it's there.** Until then, the other devices have the version before. Turning one off reaches them at once all the same. Large files go one after the other, and hold up nothing else.
- **A new device that can't get one** says that the server has lost it, and that it comes back once achat is opened on another device that has it.
- **A conversation's file isn't uploaded again by itself,** because that takes a new message. Whoever joins later reads that it's lost and who could offer it again. Whoever has it on and may change what the conversation has does that with a tap.
- Each version is a new file, and Matrix has no way to delete the one before. What's left of that can't be read, because its key is gone.

**Without a connection,** a long one can be turned on and off and runs, but sending one or offering it to a conversation says that it couldn't be uploaded, and doesn't wait for a connection as a short message does. What was written stays on the device until then.

**How long.** At most 50 MB, or what the homeserver takes if that's less. The owner, 2026-12-31, of the 3 MB that this had first: “that still seems to small?” So nothing that achat does with code may take long below that. Measured the same day, with a page as wide as a phone and not on a real one:

| 48 to 50 MB, made up | Chromium | WebKit |
|---|---|---|
| Laying out the boxes with all of the code | 0.07 s, four times slower than this Mac | 0.12 s |
| From the press of the button to all of it, with the server on the same Mac | 2.9 s | 1.8 s |
| Starting it after achat was opened without a connection | 0.9 s | 1.1 s |
| `import` of 48 MB of functions | 0.7 s | 1.1 s |
| `import` of one array with 600,000 objects | 2.9 s, four times slower | never: it gives up after 49 s |

- **All of the code is on the page** once it's unfolded ([below](#reading-the-code)). Up to about 50,000 rows, some 2 MB, all of it is drawn as well. Of more than that, the browser draws what's near the screen (`content-visibility`), and would take a slow phone seconds otherwise. Tried with code that had never been on the screen: selecting, copying and searching get all of it in Chromium and WebKit, but a screen reader gets nothing of what isn't drawn (Chromium; not tried with VoiceOver). So there, a line for screen readers says to scroll on. It's cut into stretches of 500 lines or 10,000 characters.
- **Code of more than about 10,000 rows scrolls in a box of its own.** Chromium and WebKit both lay out no more than 33,554,432 px, which is 1.7 million rows, and whatever comes after that can't be reached. So the buttons below the code always can. One box has at most about 500,000 rows, and longer code stands in several, each with its number. Above it stands how much there is. A long comparison scrolls in a box as well.
- **A thousand or more blanks in a row are shown by their number,** such as “3,000,000 spaces”. They would hide what comes after them. Copying gives the blanks themselves.
- **Where a line is longer than that, a sign of achat's own says that it goes on.** Otherwise the cut would look like the end of the line, and the rest of a comment like code that runs. The cut is beside a word, so a search finds each word, but not a phrase that goes over a cut. Somebody who selects more than the code, such as the whole page, gets a line end at each of these cuts.
- **Characters that can't be seen** are counted in all of the code, and the page says how many there are. Each is marked in a box of its own, and with 100,000 of these WebKit hangs. So with more than 1000, those in a stretch are marked once it comes near the screen, and a stretch has at most 1000. Copying gives the characters themselves.
- **Two versions are compared on a thread of their own** (`useChanges.ts`), piece by piece, between lines that are there only once in both (`compare.ts`). Until that's done, all of the code is there. It stays at that until somebody presses “Show only what changed”, and where a comparison would take too long, would have more than 20,000 lines that changed, more than 50 million characters in both together, or a line that's too long to find anything in.
- **A text box has at most a million characters.** With 2 million, a letter took WebKit 0.16 s. Longer code is taken from a file, or pasted, and changed somewhere else.
- **One that holds up all of achat for more than ten seconds and then can't be started** is off on that device from then on, as if achat had got stuck in it, and its page says so. Otherwise each start would hang again. Not if the page was hidden meanwhile, or the file couldn't be had: then the time says nothing.
- **Memory** is what nobody knows about a real phone. With 48 MB open, Chromium's page had up to 840 MB in use, and 13 MB after cleaning up, besides the text that the browser keeps for the page.
- **The files go past the Rust engine** (`src/engine/largeFiles.ts`): what its memory grows by for one, it keeps until achat is closed. So achat encrypts and decrypts them itself, with what the browser has for that (WebCrypto), and can say how far one is and stop it. Before anything is decrypted, the file has to have the hash that its message names, and then the code has to have its own.
- **Nobody gets more than 5 MB from somebody else without asking.** achat says how much it is, and waits for a press. A new version of more than that asks even where the others don't. What somebody said yes to on another device comes by itself, one after the other. But if it's that large, it doesn't come over a phone's own connection, or as long as it's off here or nobody has looked at it: then the page about it gets it with a press. One that large is noted on the device before it's fetched by itself, until that has worked. So a device that has no room for it, or that ended achat over it, doesn't do the same at each start, but waits for a press. A safe start fetches nothing large by itself. In the same way, one that large isn't uploaded again by itself there. Only Chrome on Android says which connection it is.
- **“Cancel” counts until others can see it.** The message goes out once the file is there, and from then on neither leaving the page nor anything else takes it back. So nobody reads that something was called off which was sent.

**An achat from before this,** which can stay open for a while, goes on with short ones as always. Of a long one it shows a file with some words, or that the code can't be read, and it turns nothing on.

Not taken:

- **Putting only the lines in sight on the page.** Then the browser's own search and copying would miss the rest, and achat would have to do both itself.
- **Several entries of the account's data for one extension.** They can't be lost, but each device gets all of them with its first sync, for ever, since Matrix deletes none.
- **Making it smaller first.** It would save traffic, and then achat had to guard against a small file that becomes an enormous one.
- **Files for what extensions keep** (`chat.values`, [decision 28](0028-values-that-people-share.md)). A value has 1000 characters at most and changes with a tap. That would be an upload for each tap, and a value would be gone with its file.

### Reading the code

The owner, 2027-01-01: “the full code for the extension should probably be collapsed by default, both in room and in general settings. That's a lot of text.” And: “for extension code viewer we should show syntax highlighting”.

- **All of the code is folded, one press away,** wherever it stands beside something to decide. What's in sight is how many lines and how much it is, and how many characters in it can't be seen. It's there before anybody can say yes, as before, and what runs is exactly that.
- **It isn't folded where it stands for a comparison** that can't be made, or that somebody has still to wait for. Comparisons themselves stay as they are: they're short, and what an update is about.
- **The colours go by what the language says,** from a parser for JavaScript (`colourCode.ts`, with Acorn, on a thread of its own). highlight.js, which colours messages, guesses. Tried: after `if (x) /[/*]/` it shows code that runs as a comment. That's wrong where somebody reads code to decide whether it may run. Acorn guesses in one place, too, whether a slash divides or begins a regular expression, and was wrong after a name `of`. So here its parser decides that. TypeScript's own parser checks it in a random test. Code that the parser can't read has no colours.
- **Not by `codeColoursFacet`,** because an extension could give the next one's code colours that mislead.
- **Up to 500,000 characters,** and only near the screen, because each coloured word is an element. Longer code stays plain. Measured on a cloud machine in Node: 0.9 million characters take the parser 0.1 s.

## The owner's answers

Given 2026-12-27.

- **Does turning on a conversation's extension on one device count for all?** "3 once", where the choices were once for all devices or each device by itself. Built as above.
- **May an extension send messages in your name without a tap?** "4 yes", where the choices were "no" and "yes, if I allow it". So there's a permission for it (see "Answering by itself").
- **May friends see a request for a change that's only for you?** "Eventually I want to have a way to do it privately as well, but we can have yes for now." So requests go through the group chat, and achat says before sending who can read it there. The private way is [346](https://github.com/Stvad/achat/issues/346).
- **May extensions of one's own go live, before there's a sandbox?** "Are you asking if we should put infrastructure for this? Then yes. Are you asking if we should allow sharing extensions between people? Sure, but I guess by default we should be enabling it for one person if they are asking to build it for themselves." So:
  - Everybody can have some.
  - What somebody asks for themselves is on only for them, never for a conversation or for friends.
  - Sharing one is an act of its own, and turns nothing on. Whoever gets it sees all of the code and the warning, and decides for themselves.
- **What should the warning say, now that friends can send each other extensions?** "New words", where the choices were those, or the old ones: "Only turn on code that you, or a session of yours, wrote." So it's "Only turn on code by someone you'd trust with all of your chats, and with your name."
- **Should a new device run your extensions without asking?** (28 December) "Keep asking once". A new device can't tell whether the server shows it an older list, with something on that was switched off since. So it asks once, with all of the code, and follows by itself from then on.

## Answering by itself

An extension may answer a message that has just arrived, in the same conversation or thread. The permission is off at first, asked for in plain words, for one extension in one conversation, and it's shown where extensions are switched off.

- **It holds only on the device where it was given.** With one for all devices, each that's open would answer. Turning the extension off anywhere ends it, and so does new code. While the conversation has a version that the person hasn't taken, theirs goes on, and goes on answering ([decision 33](0033-one-extension.md)). That's also so for one that had stopped for a new version, before 2027-01-01: it starts again with the version that it may answer with.
- **Only an answer,** once for each message and within a minute. Not at any other time, so not by a timer either. Messages that come in at once after being away are older than that, and extensions don't hear of them.
- **Marked.** It's sent as a notice, which is what programs send in Matrix, with the extension's name. achat shows that to everyone in the conversation. Other apps may show it like any other message. By Matrix's usual rules, nobody gets a notification for a notice.
- **Never to what nobody may have said.** Where it isn't certain who wrote a message, it isn't answered: not encrypted in an encrypted conversation, for example, which the server could have made up. The same goes for a message from a device that its owner hasn't verified. Extensions hear of these, with the reason. Edits aren't answered, either.
- **Not without end.** A notice, a marked message, or one that can't be read is never answered. For programs that send neither there's a limit: ten answers an hour in a conversation, of all extensions together.
- **Others can steer it.** Whoever writes there decides what it answers to. The question says so when anyone can join, or when there are more than five people. If the conversation opens to everybody later, the permission ends, also if it's closed again: whoever came in meanwhile is still there. The question says so.

Reactions, deleting, inviting, roles, verifying people and marking as read still need a tap. As with everything here, these are rules for honest code until there's a sandbox.

## "Change this"

There are four ways to it: “Change this…” in the menu of a message, a conversation or a person, ⌘' or F2 to point at anything, also in a menu that's open ([decision 20](0020-keyboard.md#-and-f2-point-at-something-to-change)), a pen beside the settings wheel, and a button in Settings. The owner asked for the first two on 2026-12-28, because the button wasn't easy to find, and chose the pen from three ideas for something that can be seen. The others were a hint that shows once, and a button in the chat with Claude.

The pen points at once, as the keys do, so what's in the list takes two taps. “Go elsewhere” is beside that, mostly for phones: go there, press “I’m there”, and tap it. Starting with that would have cost everybody a tap more. With a keyboard, ⌘' and F2 work wherever somebody is.

You choose or tap something, and achat says what that is ("Reactions, under a message"). You say what should be different and for whom. It shows exactly what will be sent: your words, the names of the points under your finger, and achat's version. Never a message, a name or a picture, unless you add one. In a menu it names the action by achat's id for it, because all of a menu's lines look the same. It also says who can read it: the group chat isn't encrypted, and a change for everyone becomes public with its pull request.

The smallest version uses what's there: the request goes into the group chat, a cloud session works on it, and the answer comes back in its thread. For "everyone" that's a pull request, as today. For "me" or "this conversation" it's an extension, with a button to look at it and turn it on.

**“Ask Claude to change it”** is beside each extension on a conversation's page “Extensions” (2026-12-31), for everybody there and not only for those who may change it. The wish goes to Claude with the extension's code, and the answer is a new version, which changes nothing until somebody who may puts it there. A long one goes as a file beside the wish, and comes back as one ([asking-claude.md](../asking-claude.md#long-extensions)).

**Which conversation it goes to.** Until 2026-12-28 everybody had to say once where Claude is. Now achat finds it. The Worker, which knows the room, tells everyone a hash of its id (`/claude/workshop`, `shared/workshop.ts`), and each device looks for it among the conversations that the person has joined.

- **It can't be imitated by a room that looks the same,** because only the id counts. A room's id is long and random, or a hash itself, so the hash gives away nothing to anybody else, and neither the id nor anyone's address is in the repository.
- **Nobody learns who asks.** A device sends nothing about the person or their conversations.
- **It works on a new device.** A device keeps the last answer for when there’s no connection, and asks again once there is one.
- **Being invited isn't enough,** only having joined. Whoever isn't in there sees no “Change this…” in menus, and the keys and Settings say what it takes, without naming a conversation.
- **It's less than what Claude checks:** that somebody was invited by the owner ([decision 14](0014-workshop-invitations.md)). Others in there see “Change this…” too, and Claude says no.

- **It's asked again each time the question opens.** If Claude has moved, the question says so, and a tap that was meant for before sends nothing.
- **No extension of a conversation can change the entry in a message's menu** (`fixed`). It would learn who may ask Claude, and could take the words that are meant for it.

What will be sent and who can read it is still shown before, and “Another chat” is there for this one time.

Not taken: a mark in the room itself, because whoever makes a room can put any mark there. Claude's address, because it would have to be public, and somebody can invite Claude to a room of their own. Asking the Worker about each conversation, because it would hear of them all.

Nobody checks such an extension before it's turned on, unlike a pull request. So:

- **The Worker says who is behind it,** in its own words below the session's: who asked, and whether somebody else's words, a link or a picture came with the request. The page with the code shows that, too.
- **Only what the asker typed makes it an extension,** and only their own earlier requests are gone on from. The session is told who wrote what.
- **The page says when the sender isn't verified,** also where a message wouldn't, and when the conversation isn't encrypted.

## Sandbox

An extension can reach what achat can, keys included. Until that changes, everyone who turns one on trusts whoever wrote it with all of that, and only the code and the warning tell them so.

A sandbox is a frame with an address of its own and no network, which gets one room's messages and answers with data. Functions that take and return data fit in there as they are: links, themes, shortcuts, hearing of new messages. Components don't: they would need a frame of their own for each place, or a way to describe an interface as data, as Slack does. So where a point can work with data, it should.

## The rule for new work

What you build is made of contributions, and somebody can change each without your help:

1. It goes in through a point. If there's none, add one and say who may use it.
2. Each contribution has an `id` that stays, and does one thing.
3. Where people have asked for it differently, or clearly will (an order, a format, a list of options), it's a contribution or a setting, not a constant deep inside. Don't add settings for the rest.
4. What it does is a function outside of the component, and in the contribution where the point has a place for one, so that something else can do it too: a shortcut, a command, another button.
5. It asks for data where data is enough. A component is for what only a component can do.

The first is checked by types and by `src/app/extensionPoints.test.tsx`. The others are for review.

If you need a point and can't add it yourself, open an issue with the label "extension point": what you want to build, and what has to be changeable there.

## Order

1. The mechanism: who may use a point, the guards, `change`, React for extensions.
2. Points that other work needs, then themes, parts, and hearing of new messages.
3. Personal extensions.
4. "Change this".

## Not taken from Knowledge Medium

- Compiling on the device. It can come when plain `createElement` gets in the way.
- Its verb facets, with separate slots for before, after and around. `change` covers these with one thing to learn. If observers become common, they get a point.
