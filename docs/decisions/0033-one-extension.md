# 33. One extension is one thing, wherever it's on

> **Status:** accepted by the owner, 2027-01-01. Built, in the order below.

Asked for by the owner, 2027-01-01: "a more coherent ux around installing extensions/sharing them". Of its identity: "It relies on the name, and we're not entirely sure. Like we don't seem to be committed to that identity." Of one that was first only theirs: "updating it for myself didn't update it for the room". And later: "including those pictures into the extension description would be nice".

## What's there today

Read in the code at `eb0608d7`.

- **The same extension is a new thing in each place.** One's own has a random id, each conversation makes another, and nothing links them. Four places compare names instead, each in its own way: `fillIn` and `Add` in `Own.tsx`, `lookIn` in `offering.ts`, `useStanding` in `InMessage.tsx`. A conversation's own page doesn't compare at all, so two people who add it in turn make two.
- **Who put it there decides what others see.** A message's button says "Update" only if the same person sent the version that one has. If you share Claude's extension, Claude's next version is an update for you, and "Look at this extension" for the others.
- **Each update switches it off for everybody else there** until they say yes again.
- **Looking at a message writes into the list.** What it brings waits at the top of "Your extensions", with the same heading as those that are on.

## The design

### The same name is the same extension

**Capitals aside, and in one function for all places.** Whoever wants two that are different changes the name of one, with "Edit the code". If hardly anything is left of the code you have (`isMuchLeft`), the page says "This looks like a different extension with the same name."

**A name is a claim.** Anybody can choose any name. So it decides where a version is shown and what it's compared with, and nothing else. It never runs anything and never makes achat ask less. Your yes is to exactly one code, by its hash, as today.

### You have one version of it

**A yes to a version, wherever you say it, is for all the places where you have it.** So yours is the same everywhere. It changes the version and not the places: where it's off it stays off, and where you don't have it, it doesn't start, except in the chat where you say yes. `own.ts` already runs only one where yours and a chat's have the same hash. Code that differs only in what sending adds (`isSameCode`) then counts as the same, too.

- **"Your extensions" has one line for each,** with where it's on. Its page has the switches. What's on in every chat can't be switched off in just one, as today. Removing yours stops it for you in all of them.
- **Sharing adds a place,** and yours stays. "Use it everywhere" on a chat's extension adds one, too, and says first that achat then gives it all your chats.
- **While a chat where you have it on has a version that you haven't agreed to, yours goes on there.** To stop one that does harm, remove it from the chat. That stops it there for everybody who has it from that chat, whichever version they use. Only what somebody added just for themselves goes on.
- **"Keep mine" says no to a version.** Nothing says so today. Like "Leave off", it also ends updating without asking.
- **Updating without asking** is for an extension that you have only from that chat. Otherwise code that you haven't seen would get into your other chats, or you'd have two versions.

### A version in a message

**Everybody sees the same card,** whoever put it where: a picture, the name, and "You don't have it", "It's in Garden club, but not on for you", "You have another version" or "You have this version". While achat can't tell, because a message isn't decrypted yet, it says that.

**Looking opens a page of its own.** It's in no list, and leaves code that you're writing alone.

**If you have it, the page begins with what changed,** whoever it's from. The warning is short only where it's surely from the same person as yours, as today. If there's too much to compare, all of the code is open.

**One press updates all places.** It updates yours. Each chat that has exactly the version you have now, and that you may change, is ticked. The others aren't, and the page says whose version they have. The page says that the code goes to these chats in your name, and that people who update without asking get it unseen. If a chat fails, the page names it, and a second press tries only that one, with the message that it already has.

**In a chat that doesn't get it,** such as one where you may not change extensions, yours takes the place of the chat's for you. The others keep theirs, and you can send a copy there.

### The log of versions, and the code ID

The owner's idea was to tie an extension to a message: "the original message gets updated, and then we also see a log of like version snapshots", and "some notion of like code hash". Nearly all of it is there, and only has to be shown:

- **Each version in a chat is a message that names the one before** (`after`, `afterId`). "Versions" on the extension's page lists them: who, when, and which is yours. `comesAfter` in `taking.ts` already walks back like that.
- **The card under an older one says "This chat uses another version",** and leads to it.
- **Who has which version on** is on the page and in that list, since [decision 36](0036-who-has-an-extension-on.md).
- **The code ID** is the beginning of a hash, as `3F9A C271`, with the rest on a tap. If two people's differ, their code does. achat itself compares all of it, and says "The same code as in Garden club". It's taken from the code without what sending adds at its end (`isSameCode`), or the same extension would have two.

### Adding one in a chat

**"Add an extension" begins with those you have,** also the ones that are on everywhere. Then achat asks: everyone here, or just you. For yourself there's no code to read again, unless it came without asking and you haven't looked at it yet: then achat shows it first. Before it goes to everyone, achat shows what's sent.

If two people add it at the same moment, the chat has it twice. Each says who shared it, and whoever may can remove one. achat never does that by itself.

### Pictures

- **Up to four come with a version,** on its card and below its description. Claude hands them in with the code. It already tries each extension in a test browser, with made-up people only.
- **A version without any keeps showing the last ones,** marked "From an earlier version".
- **They're ordinary Matrix pictures,** named inside `dev.achat.extension` beside the code, with the key where the chat is encrypted. So `isAsWritten` still holds. For your own, the entry with the code keeps them (`ownExtensions.ts`). achat takes only small ones.
- **Shared with another chat, they're sent again,** encrypted where that chat is, unless you untick "Send the pictures along".
- **If one can't be loaded,** its place says so, and the rest works as before.
- **They show what the author wants to show.** The page calls them "Pictures from the author". A yes is only about the code.

## What people have already

- **Nobody is asked again.** Every yes and no stays. Nothing is converted. Where a new version is waiting, the one before starts again, unless you had turned it off.
- **Updating without asking ends** where you also have that extension outside the chat, and its page says so. Adding it anywhere else later ends it, too.
- **If you have two versions of one,** both go on as today, until its page asks which one you want. The same goes for two of your own with one name, and if two of your devices decide differently while one is offline.
- **An older achat that's still open** ignores what's new in a message. It also drops what it doesn't know from the list of your own. So it can happen that a version you kept yours over asks once more.

## Which decisions this changes

| Until now | Then |
|---|---|
| [7](0007-changing-achat-by-asking.md): while a new version waits, the old one doesn't run | It goes on |
| [18](0018-everything-can-be-changed.md): "For everybody" moves your extension there | It adds a place |
| 18: "Make it yours" is a copy | It's one more place, and is updated with the others |
| 18: "From anywhere else it's as much as something new" | What changed comes first there, too. The warnings of something new stay |

## What the owner decided

Both on 2027-01-01, each with "sure":

1. **The old version goes on until you take the new one.** For a while, people in one chat have different versions.
2. **Updating ticks the chats in advance** that have your version. One press then sends code to all of them in your name, and people who update without asking get it unseen.

## Not taken

- **Updates as edits of the first message.** Only who sent a message can edit it, so nobody could update Claude's extension but Claude. Other chats wouldn't hear of it, and the code that somebody said yes to would change under them.
- **The first message as identity.** People in another chat can't open it, and would learn of a chat they aren't in. Code from a file has none.
- **A hidden label in the code.** What people have would get a different one in each place, and never be one again. Anybody can copy a label just like a name.
- **Version numbers.** Two people would both make a "4".
- **Naming what a version was made from in any message.** It would show a renamed one as the same. But anybody could claim it, and the comparison shows what's gone.
- **Different versions in different places, on purpose.** Give one another name.

## Order

Each is a pull request of its own, useful without the next, and brings its own words.

1. The words that wait for nothing.
2. The old version goes on, and "Keep mine".
3. The name in one function, one line for each in "Your extensions", and sharing leaves yours.
4. The card, a page for looking, and updating all places.
5. "Add an extension" in a chat, from those one has.
6. Pictures.
7. Versions and the code ID.
