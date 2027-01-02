# The words around extensions

> **Status:** belongs to [decision 33](decisions/0033-one-extension.md), accepted 2027-01-01 and being built. This file goes once it is: then the code has the words.

Asked for by the owner: "why does it look like extension when we are, like, I guess proposing to install it or something? Can you do, like, audit all of the copy around this and make it better?"

The texts that people see about extensions, as they are at `eb0608d7`. Not here: what only the author of an extension reads, such as which part of it achat can't use.

## Rules

1. **A question while it's a proposal, a name once it's there.** "Add “Seed counter”?" is a page about something you don't have. "Seed counter" is something you have.
2. **One word for one thing.** *Add*: it becomes one of yours. *Turn on*, *turn off*: one that's on the list in front of you. *Share*: a chat gets it, and each person there decides. *Update*: another version of the same one. *Use it everywhere*: one of a chat's becomes yours, too. *Remove*. Not any more: offer, take, get, make it yours, put there.
3. **"Chat"** and not "conversation", as on "New chat". Only here for now: the rest of achat uses both.
4. **A version is "the one you have" or "the version from 29 December",** and never a number. Two people would both make a "4".
5. **Say what it means for the others** wherever they notice something.
6. **Warnings lose words, not facts.** What code can do, that achat can't stop it, and who may have changed it stay on every page where somebody says yes.
7. **A question has a title, a text, and buttons that say what they do,** ready for achat's own question windows ([#43](https://github.com/Stvad/achat/issues/43)) in place of the browser's OK and Cancel.

## What to watch for

- **The last column** is the step of decision 33 that makes the new text true. Until then the old one stays. Without a number, it can change any time.
- **The line that achat writes into a chat** is also a check: `isAsWritten` in `roomExtensions.ts` compares it word for word before a version comes without asking. The new words have to be added to the old ones, not put in their place. An achat that's still open and only knows the old ones asks.
- **"@Claude Please change this extension of a conversation. Answer with an extension."** and the one for your own stay as they are. Claude's side goes by them. `worker/claude/task-prompt.md` also names the button "Suggest a change", so it changes together with that.

X and Y stand for names, square brackets for buttons, and round ones for when something is shown. Where nothing stands under "What's wrong", it's only longer or stiffer than it has to be.

## Under a message

`InMessage.tsx`, `Back.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| Look at this extension | Doesn’t name it, and says the same for a new one and for another version of one you have | Card: X. You don’t have it. [Take a look] | 4 |
| Update “X” in “Y” | Opens a page and updates nothing yet. Only whoever put it there ever sees it | Card: X. You have another version. [See what changed] | 4 |
| Look at this version of “X” | Says neither that you have one, nor that it’s different code | Card: X. You have another version. [See what changed] | 4 |
| You have this version. [Your extensions] / [Its extensions] | “Its” refers to nothing | You have this version. [Open] | 4 |
| You have this version. It’s off. | Fine | You have this version. It’s off. [Open] | 4 |
| (Yours runs on another device, and waits here) | New | You have this version. It’s waiting for you to look at it. [Open] | 4 |
| You have this version, but it doesn’t work. | Sounds final | You have this version, but it isn’t working. [Take a look] |  |
| You have this version, with your own changes. [Look at this one] | “This one” could be either | You have this version, with your own changes. [Compare] | 4 |
| You have a newer version. [Look at this one] | Newer only by the server’s clock | You have another version. [Compare] | 4 |
| Back to the one you had before | Which one? | Go back to the version from 29 December |  |
| Back to the one you had before, which was off / , and turn on | Two facts hanging on one button | Go back to the version from 29 December (off) / Go back to it and turn it on |  |
| That’s the one you had before. | Reads like a remark, not like something that just happened | You’re back on the version from 29 December. |  |
| (One in a chat that isn’t on for you) Look at this extension | Doesn’t say that a chat of yours has it | It’s in Garden club, but not on for you. [Take a look] | 4 |
| (The message isn’t decrypted yet, or the file isn’t there yet) | No text today | achat can’t tell yet whether you have this. | 4 |
| (Under a version that the chat doesn’t use, an older one or one that it never had) | Says nothing of it | This chat uses another version. You have that one. [Open] / You don’t have that one yet. [Take a look] | 7 |
| 12 MB of 48 MB [Cancel] |  | 12 of 48 MB [Cancel] |  |
| It has 0.1 MB and takes about 25,000 rows on a phone |  | The code is 0.1 MB, about 25,000 lines on a phone |  |

## Adding one

`Own.tsx`, `Shown.tsx`, `ForWhom.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| Page title “Your extensions”, heading “X” | Looks exactly like one you have, so it reads as one more | Page title “Add an extension”, heading “Add “X”?” | 4 |
| Nothing of it runs until you turn it on. | Stiff, and doesn’t say that you don’t have it | You don’t have this yet. Nothing runs until you add it. | 4 |
| What its author says | Fine | What the author says |  |
| Its author doesn’t say what it does. | Stiff | The author hasn’t said what it does. |  |
| From a message of | Translated word order | Sent by |  |
| You changed what was in a message of | Hard to parse | You changed this. The original was sent by |  |
| achat couldn’t tell whether they really sent it. | Casual for a warning | achat can’t confirm that they sent it. |  |
| What else that message says | Stiff | The rest of the message |  |
| You have one with this name. ( ) A new version of the one you have ( ) Another one beside it | Asks you what achat should know | Gone: one with a name you have opens the page for updating. Whoever wants both changes the name of one, with “Edit the code”. | 3 |
| This takes the place of “X”, which you have now, on all of your devices. | Long | This replaces the version you have, on all your devices. |  |
| For whom? | Too formal | Who should have it? |  |
| Only for me, in all of achat |  | Just me, everywhere in achat |  |
| Only for me, in one conversation |  | Just me, in one chat |  |
| For everybody in a conversation |  | Everyone in a chat |  |
| Nobody else notices. | They may notice what it does | Nobody else is told. |  |
| They see a line in the chat, and each of them decides for themselves. Only where your role allows it, or an admin lets everyone. | The second sentence has no verb for “you” | The chat gets a message, and each person decides for themselves. You need permission to change extensions there. |  |
| In which one? / Choose a conversation / Another conversation |  | Which chat? / Choose a chat / Change |  |
| Only for you, and only in X. achat gives it nothing of other conversations. |  | Just for you, only in X. achat gives it nothing from your other chats. |  |
| Only for you, in all of achat. |  | Just for you, everywhere in achat. |  |
| The one of “X” is turned off for you then, or you’d have it twice there. | Explains a problem that goes away | Gone: yours is one version | 3 |
| The one you have may answer messages by itself. Other code may not, until you allow it again. | “The one”, “other code” | The version you have may reply by itself. You’ll have to allow that again for this one. |  |
| “X” has the version that you have now, too. That one is turned off for you with another version, or both would work there. | Unreadable | Gone: yours is one version | 3 |
| This is the version that you had before. |  | You’ve had this version before. |  |
| All of its code, 86 lines |  | Code, 86 lines [Show] |  |
| 3 characters in it can’t be seen, and are shown by their numbers | Must not fold away with the code | This code has 3 invisible characters. They’re marked in it. (stays in sight while the code is folded) |  |
| Read it all, then decide. [To the end] | Scolds, and the code is folded soon | [Skip to the end], only while the code is open |  |
| Change the code |  | Edit the code |  |
| This message was changed after it was sent. |  | This message was edited after it was sent. |  |
| … Someone else could have made this, the code included. |  | … Someone else could have written this, including the code. |  |
| You haven’t verified X. Someone else could have sent this in their name. | Fine | Unchanged |  |
| achat can’t tell who wrote this. The conversation it’s from isn’t encrypted, so its server could have changed the code, or sent all of it. Read it before you turn it on, also if it looks like the answer you asked for. | Ends on a tangle | achat can’t tell who wrote this. The chat it’s from isn’t encrypted, so its server could have changed the code or made all of it up. Read the code first, even if this looks like the answer you asked for. |  |
| You have one with this name on another device. This one doesn’t follow your extensions yet. Answer that further down first, or you may have it twice. | “Further down” is on another page now | You have an extension called “X” on another device. Decide first whether this device uses your extensions. [Decide] | 3 |
| This new version is from somebody else. The one you have is from Y. |  | This version is from someone else. Yours is from Y. |  |
| The one you have isn’t from a message of theirs, as far as achat knows. |  | Yours didn’t come from them, as far as achat knows. |  |
| This code can do everything that you can do in achat: read all of your chats and what you type, also what you don’t send, pass it on, and write as you. That’s so on all of your devices. | True, but hard to read at the moment it matters | This code can do anything you can do in achat, on all your devices. It can read all your chats and everything you type, even what you never send. It can pass that on, and write as you. |  |
| achat’s rules, such as that it sends only when you tap something, keep honest code honest. They don’t stop code that means harm, and turning it off doesn’t undo what it did. | “Keep honest code honest” is a riddle | achat’s rules, such as sending only when you tap, don’t stop code that means harm. Turning it off doesn’t undo what it did. |  |
| Only turn on code by someone you’d trust with all of your chats, and with your name. | You chose these words on 27 December | Unchanged |  |
| [Cancel] [Turn on] | “Turn on” is for what’s on a list already | [Not now] [Add], or [Share] for everyone in a chat | 4 |
| Update and turn on |  | Unchanged |  |
| Forget the code that you haven’t added yet? | Browser window with OK and Cancel | Delete the code you haven’t added yet? [Keep it] [Delete] |  |
| There’s other code that you haven’t added yet. Put this in its place? | Looking at a message shouldn’t touch what you’re writing | Gone: looking has a page of its own | 4 |
| Put something else in the place of the code that’s here? |  | Replace the code that’s here? [Cancel] [Replace] |  |
| Its code / Take it from a file / Begin anew / Next |  | Code / Choose a file / Start over / Next |  |
| That’s too long for changing it here. Change it in an editor, and take the file. |  | This is too long to edit here. Edit it somewhere else, then choose the file. |  |
| This file couldn’t be read. It has to be text, in UTF-8. |  | achat can’t read this file. It has to be plain text (UTF-8). |  |
| This has no name. An extension begins with a comment that has its `@name` and `@description`. |  | This code has no name. It needs a comment at the top with a `@name` and a `@description`. |  |
| This code isn’t kept on this device, which may be full. Add it or copy it before you close achat. |  | achat couldn’t save this code on your device, which may be full. Add it or copy it before you close achat. |  |
| You have code here that you haven’t added yet, and achat can’t read it from this device at the moment. [Try again] [Forget it] |  | You have unfinished code here, but achat can’t read it right now. [Try again] [Delete it] |  |
| Leave it as it was |  | Undo my changes |  |
| An extension without a name |  | An extension without a name |  |
| There’s no code, or it has no name. |  | There’s no code here, or it has no name. |  |

## Updating

`Update.tsx`, `Changes.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| Heading “X” | Same as one that’s installed | Update “X”? | 4 |
| This takes the place of the version you have, at once and on all of your devices. | Says nothing of chats | Gone, as it’s in the row further down | 4 |
| Its message is older than that of the one you have. |  | This was sent before the version you have. |  |
| You changed the one you have. Your changes aren’t in this version. | Doesn’t say what happens to them | You’ve changed the version you have yourself. Your changes aren’t in this one, so updating drops them. |  |
| What changed since the version you have: 3 lines new, 1 line gone |  | What changed since the version you have: 3 lines added, 1 removed |  |
| 40 lines stay as they are |  | 40 lines unchanged |  |
| Show only what changed / Show all of its code |  | Show only what changed / Show all the code |  |
| Too much is different for showing only what changed, so here’s all of it. |  | Too much is different to compare, so here’s all the code. |  |
| Looking at what changed… |  | Comparing… |  |
| Stays: / Gone: / New: (for screen readers) |  | Unchanged: / Removed: / Added: |  |
| Add it as another one |  | Gone, as above | 3 |
| Like the one you have, it can do everything that you can do in achat. Only take it from someone you’d trust with all of your chats, and with your name. |  | Like the version you have, it can do anything you can do in achat. Only take it from someone you’d trust with all of your chats, and with your name. |  |
| Use this one |  | Use this version |  |
| (The chats that have it) | Nothing says today that they keep the old version | This updates yours, wherever you have it. Share it with these chats too? Each person there decides. / [✓] Garden club: has the version you have now / [ ] Balcony: has another version, from Tom. You haven’t said yes to that one. [Take a look] | 4 |
| (What one press does) |  | The code goes out in your name to each chat you tick. People who update without asking get it before they’ve seen it. Check it for private things first. | 4 |
| (A chat whose one you haven’t decided about) |  | For you, the one in Balcony is on right away. | 4 |
| (A chat that can’t be asked) |  | achat couldn’t find out what Pond has, so it won’t get this version. [Try again] | 4 |
| (Another name for yours) |  | With another name it’s another extension. Garden club keeps “X”. | 4 |
| (A place where you may not) |  | You can’t change extensions in Street party. There, the new one is only for you. [Send a copy there] | 4 |
| (One of them failed) |  | Garden club has it. Balcony couldn’t be updated. [Try Balcony again] | 4 |
| (Hardly anything of yours is left) |  | This looks like a different extension with the same name. | 4 |

## Your extensions

`Own.tsx`, `Shown.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| An extension is a small program that changes achat. What you turn on here is on for you, on all of your devices. You have none. |  | An extension is a small program that changes how achat looks and works. What you turn on here is on for you on all your devices. / You don’t have any yet. |  |
| Settings: Small programs that change achat for you, on all of your devices. 3 are on. [Show] / [Add one] |  | Small programs that change how achat looks and works. 3 are on. [Open] / [Add one] |  |
| An extension of a conversation |  | An extension from X (the chat) |  |
| Off, until you turn it on. |  | Not on yet |  |
| This is a new version. It’s off until you turn it on. | The one you used just stopped | New version. You’re still using the one before. | 2 |
| Off, because achat got stuck while it was running. |  | Off, because achat froze while it was running |  |
| Off for now, because achat was started without extensions. |  | Paused, because you started achat without extensions |  |
| Off until achat starts again, because it took too long. |  | Stopped for being too slow. It starts again the next time you open achat. |  |
| Off until achat starts again, because something it shows couldn’t be drawn. |  | Stopped, because something in it couldn’t be shown. It starts again the next time you open achat. |  |
| On, but it couldn’t be started. |  | On, but it didn’t start |  |
| On, but its code hasn’t arrived on this device yet. |  | On, but this device doesn’t have its code yet |  |
| On, but the server has lost its code. If one of your other devices has it, open achat there, and it comes back by itself. If not, get it again from where you had it. |  | On, but the server lost its code. Open achat on another device that has it, and it comes back by itself. If none has it, add it again from where you got it. |  |
| On, as the one that’s only yours. They’re the same, so only that one runs. |  | Gone: it’s one line | 3 |
| For everybody in X who turns it on, for as long as the conversation has it. | Says “on” without saying for whom | In X, shared with everyone there |  |
| It answers by itself there. / New versions come without asking. |  | Replies by itself there. / Updates without asking. |  |
| See it in the conversation |  | Open in X |  |
| Turn off on all devices |  | Turn off on all my devices |  |
| Show its code / Hide its code |  | Show code / Hide code |  |
| New version (a button) | Reads like news, and opens an empty box. It should begin with the code that’s there | Edit the code | 4 |
| Send it to somebody |  | Send a copy |  |
| Change for whom | Not English | Change |  |
| Turn it on for yourself first. |  | Turn it on for yourself before you share it. |  |
| Then it’s theirs too, and not only yours any more. |  | Gone: sharing adds a place, and yours stays | 3 |
| Remove “X” from all of your devices? | Says nothing of chats that have it | Remove “X” from all your devices? It also stops for you in the chats where you have it. The others there keep it. [Cancel] [Remove] | 3 |
| It’s on as one of X too. If you turn off or remove yours, that one goes on there, with the same code. |  | Gone: each place has its own switch on the same page | 3 |
| What it started, such as a timer, can go on until achat is opened again. [Open again now] |  | What it started, such as a timer, can keep running until you reopen achat. [Reopen achat] |  |
| What has no effect |  | What doesn’t work |  |
| If achat doesn’t work any more: start it without any extensions |  | Doesn’t achat work properly? Start it without extensions |  |
| achat was started without extensions. Start it with them |  | You started achat without extensions. Start it with them |  |
| Notifications still look as your extensions wanted. |  | Your extensions may still change how notifications look. |  |
| This device doesn’t follow your extensions yet, so what you change here counts only here. |  | This device doesn’t use your extensions yet. What you change here stays on this device. |  |
| Your other devices don’t know yet what you changed here. achat tells them when it can. |  | Your other devices don’t have your latest changes yet. achat sends them as soon as it can. |  |
| What you change here counts only on this device for now. Your other devices hear of it once achat is connected, and you’ve entered your recovery key on this one, in Settings under “Recovery”. |  | For now, what you change here stays on this device. Your other devices get it once achat is online and you’ve entered your recovery key here, in Settings under “Recovery”. |  |
| Use your extensions on this device too? | Good | Unchanged |  |
| Each device asks this once. If you say yes, this one has all of these, and from then on follows what you turn on, change or turn off on any of your devices. Until then it runs none that you haven’t said yes to here. |  | Each device asks this once. If you say yes, this device gets all of these, and from then on everything you change on any of your devices. Until then it runs only what you’ve turned on here. |  |
| The list of your extensions is a new one, so this device asks again. Until then, what’s on here stays on. |  | Your list of extensions was reset, so this device asks again. Until you decide, what’s on here stays on. |  |
| It can’t tell whether the server shows it your newest list. If one is missing here or shouldn’t be on, look at the other device first. |  | achat can’t check whether the server shows your latest list. If one is missing, or is on that shouldn’t be, look at your other device first. |  |
| New versions run without asking you, and before you’ve seen them, if they’re by X. |  | New versions by X run without asking you, before you’ve seen them. |  |
| It stays off here until you’ve seen it. [Get it] |  | It stays off here until you’ve seen its code. [Download] |  |
| [Not on this device] [Use them here too] | Good | Unchanged |  |
| This device doesn’t have your extensions yet · Look at them once |  | Your extensions aren’t on this device yet · Review them |  |
| You have other extensions by now · Look at them once | Wrong: it’s the list that is new | Your list of extensions was reset · Review it |  |
| Your yes counts only on this device for now. It doesn’t follow your extensions yet. Once you’ve looked at them and said yes there, it does. | Three sentences, each about something else | This is on only on this device for now, because it doesn’t use your extensions yet. [Review them] |  |
| You have too many extensions to save another one. |  | Unchanged |  |
| Enter your recovery key first, in Settings under “Recovery”. |  | Unchanged |  |
| What you turn on counts only on this device until you’ve answered below. |  | What you turn on stays on this device until you’ve decided below. |  |
| What went wrong |  | Unchanged |  |
| (Two versions) | They both run, and nothing says so | You have two versions of this. Which one do you want? [Yours] [Garden club’s, from 29 December] | 3 |
| (It updated without asking, and is now in another place, too) |  | “X” asks you before it updates now, because you also have it outside “Y”. | 3 |
| (One of them) |  | Where you have it: Every chat, just for you / Garden club, shared with everyone there | 3 |
| (A chat has one you haven’t agreed to) |  | Balcony has another version, from Tom. Until you decide, yours goes on there. [See what changed] | 3 |
| (The code ID) | No way to see whether two people have the same code | Code ID 3F9A C271 [Show all]. If somebody else’s is different, their code is different. / The same code as in Garden club. / Different code from yours. | 7 |
| (Versions) |  | Versions: 1 January, from Claude. You have this one. / 29 December, from Claude. You had this one before. / This chat isn’t encrypted, so its server could have changed who these are from, and the code. | 7 |
| (Below the last of them) |  | Its message says that it’s the first one. / You have or had a version here that isn’t in this list. / achat can’t find the ones before. | 7 |

## A chat’s extensions

`index.tsx`, `ForEveryone.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| This conversation has an extension · Look at it | “Look at it” doesn’t say that nothing runs yet, but the page does. Shorter | There’s an extension in this chat · Take a look |  |
| An extension of this conversation has changed · Look at it | Reads almost like the next one | There’s a new version of an extension in this chat · Take a look |  |
| A new version of an extension came · See what changed | Doesn’t say that it runs already | An extension in this chat updated without asking, as you allowed · See what changed |  |
| An extension is a small program that changes achat in one conversation, for those who turn it on. Your yes or no counts on all of your devices. This one has none. |  | An extension is a small program that changes how achat looks and works. Those of a chat work only there, and only for people who turn them on. Your choice counts on all your devices. / This chat has none yet. |  |
| Added by X. | X may not have written it | Shared by X. |  |
| Written by X and, as the server says, added by Y. |  | Sent by X. According to the server, Y shared it here. |  |
| By now, not everyone named here may add extensions to this conversation. |  | Not everyone named here may still change extensions in this chat. |  |
| This conversation isn’t encrypted, so its server could have changed this, and the code. |  | This chat isn’t encrypted, so its server could have changed who this is from, and the code. |  |
| Only in X, where everyone can choose to turn it on |  | Only in X, where each person decides whether to turn it on |  |
| Everyone here is an admin, so this can’t be limited. |  | Unchanged |  |
| This is another version. It’s off until you turn it on. |  | This is another version. You’re still using yours. (If you said no or turned it off: This is another version. It’s off for you.) | 2 |
| This is another version. It’s off for you. (While yours runs on another device, and this one waits until you’ve looked at it) | It isn’t off, and there was no way to look at it | This is another version. Yours is waiting for you to look at it. / You have another version than this chat. It doesn’t run on this device until you’ve looked at it. [Use this version] / [No, thanks] is [Turn off on all my devices] then. Above the chat: An extension in this chat is waiting for you · Take a look | 2 |
| achat can’t tell whether this is newer than the one you had on. It can be an older one, or one or more versions came in between. |  | achat can’t tell whether this is newer than yours. It may be older, or you may have missed versions in between. |  |
| New versions needn’t ask you here, but achat couldn’t be sure enough about this one. |  | You chose to update without asking, but achat couldn’t confirm this version. So it asks. |  |
| The server has other code for this by now, or says that it’s another version. What runs is what you turned on, and that’s what is shown here. |  | The server now gives other code for this, or calls it another version. You’re still running what you turned on, and that’s what you see here. |  |
| This isn’t the code or the version that you turned on before, although nobody added a new one. The server may have changed it. |  | This isn’t what you turned on before, and nobody has shared a new version. The server may have changed it. |  |
| The server has lost the code of this one. You still have it, but nobody else can turn it on any more. [Offer it again] |  | The server lost this code. Yours still works, but nobody else can turn it on. [Share it again] |  |
| Whoever has it on and may change which extensions this conversation has can offer it again. |  | Someone who has it on and may change extensions here can share it again. |  |
| It runs only as you see it here. A new version asks again. |  | Only this exact code will run. A new version asks you first. |  |
| You also have the version before as your own. That one stays on here, too, until you turn it off in “Your extensions”. |  | Gone: yours is one version | 3 |
| [Leave off] [Turn on] | “Leave off” fits neither | [No, thanks] [Turn on] for one you don’t have. [Keep mine] [Update] for one you have | 2 |
| (Another chat has it, too) | Updates only this chat and you, and doesn’t say so | This updates yours, wherever you have it. On the next page, you choose which other chats get it, too. [Keep mine] [Update…] | 4 |
| Suggest a change | Doesn’t say to whom | Ask Claude to change it |  |
| Make it yours | Makes a copy that gets no updates, and doesn’t say so | Use it everywhere. Then: “So far, achat gave “X” only this chat. Now it gets all your chats.” | 3 |
| New version / Remove for everyone | The button opens an empty box. It should begin with the code that’s there | Edit the code / Remove for everyone here | 4 |
| Remove this extension from the conversation, for everyone? | Doesn’t name it | Remove “X” for everyone in this chat? It stops for everyone who uses it from here. People who also have it for themselves keep theirs. [Cancel] [Remove] |  |
| This changed while you were looking. What you see isn’t what the conversation has now. [Show the new version] |  | The chat got another version while you were reading. What you see is the one before. [Show the new one] / (If theirs is the new one by now) You’re using the new one. It came without asking. |  |
| This sends the code to the conversation as a message, where everybody can look at it and turn it on for themselves. For you it’s on at once. / For you it stays off. |  | This sends the code to the chat as a message. Everyone there can look at it and decide. For you it’s on right away. / For you it stays off. |  |
| This conversation got another version meanwhile, from X. Yours isn’t sent yet. If you update it now, yours takes the place of that one. |  | X shared another version here since you started. Yours hasn’t been sent yet. If you go on, yours replaces theirs. |  |
| Somebody removed this extension from the conversation meanwhile. You can add yours as a new one. |  | Someone removed this extension from the chat since you started. You can still share yours. |  |
| Extensions that are on (the icon at the top) |  | Extensions in this chat |  |
| Everyone here may offer extensions |  | Everyone here can share and change extensions |  |
| They may also replace and remove those that are here. Each person still decides which code runs for them. |  | That includes replacing and removing the ones here. Each person still decides what runs for them. |  |
| Only people whose role allows it, such as admins. |  | Right now only people whose role allows it can, such as admins. |  |
| Let everyone in “X” offer extensions, also people who join later? They can then also replace the extensions that are there, or remove them for everyone. Each person still decides which code runs for them. | One block in a browser window | Let everyone in “X” share and change extensions? That includes people who join later. They can also replace extensions here, or remove them for everyone. Each person still decides what runs for them. [Cancel] [Allow] |  |
| One extension of this conversation couldn’t be read. |  | achat can’t read one of this chat’s extensions. |  |
| (The chat has one twice) | Nothing says so | This chat has “X” twice, shared by Mira and by Tom. (Remove is on each one’s page.) | 3 |

## Sharing with a chat

`Offer.tsx`, `offering.ts`, `roomExtensions.ts`

| Today | What's wrong | New | Step |
|---|---|---|---|
| Offer it to a conversation / Offer it | “Offer” sounds like a sale, and nobody looks for that word | Share with a chat / Share |  |
| Looking at what this conversation has… |  | Checking what this chat has… |  |
| This conversation has exactly this one already, so nothing is sent. |  | This chat already has this version, so nothing is sent. |  |
| It takes the place of the one with this name that’s there, by X. Whoever turned that on is asked again. |  | This replaces the version that’s there, shared by X. Everyone who uses it is asked about the new one, except people who update without asking. |  |
| A line in the chat says that it’s there. Everyone can look at it, and turns it on for themselves or doesn’t. |  | The chat gets a message. Each person decides whether to turn it on. |  |
| For you it’s on at once, and works only there. The one that’s only yours goes, on all of your devices. | Why does mine go? | For you it’s on there right away. Yours stays as it is. | 3 |
| This conversation has several with this name already. Yours is added as another one. |  | This chat has “X” twice. Choose which one this replaces. | 3 |
| 2 extensions of this conversation couldn’t be read. If one of those has this name, there will be two. |  | achat can’t read 2 extensions in this chat. If one of them is “X” too, the chat will have it twice. |  |
| In a conversation an extension can do less than one that’s only yours. Its page there says what has no effect. | You hear of it after you’ve shared | (Only if the code uses such a thing) Part of this works only in your own extensions, and not in a chat’s. Its page there says what. |  |
| They see that you added it, and not that it’s from a message of X. |  | They’ll see that you shared it, but not that it came from X. |  |
| Read it first. Code can have private things in it, such as the name or the address of a conversation. |  | Check the code first. It can contain private things, such as the name or address of a chat. |  |
| This is sent to “X”, and nothing else. Everyone there can read it. | Nothing else is sent, or to nobody else? | All of this code is sent to “X”, and nothing else. (Then the same three endings as today: Everyone there can read it. / It isn’t encrypted: everyone there and its server can read it. / achat doesn’t know yet whether it’s encrypted. If it isn’t, everyone there and its server can read it.) |  |
| You may not change which extensions “X” has. An admin can allow it for everyone, on the conversation’s page “Extensions”. |  | You can’t change extensions in “X”. An admin can allow it for everyone there, on the chat’s page “Extensions”. |  |
| What this conversation has changed meanwhile. Pick it again. |  | The extensions in this chat just changed, so nothing was sent. Look at what happens now, and try again. |  |
| Line in the chat: Added the extension “X” of this conversation. Everyone who uses achat can look at its code and turn it on for themselves. |  | Shared the extension “X” with this chat. In achat, everyone can look at it and decide whether to turn it on. |  |
| Line in the chat: Changed the extension “X” of this conversation. … | Same text as for a new one. And it’s sent before anybody has the new version, so “changed” isn’t true yet | Shared a new version of the extension “X” with this chat. In achat, everyone can look at it and decide whether to update. |  |
| (Yours that’s on everywhere, in the sheet) | You can’t pick it there today | On for you already. [Everyone here] | 5 |
| (The sheet “Add an extension”) |  | Add an extension to “X” / One of yours / Something new: Ask Claude to make one. Paste code or choose a file | 5 |
| (Each of yours, in the sheet) |  | Y / what its author says / On in Garden club. / [Just me] [Everyone here]. While it’s added: One moment… | 5 |
| (One of yours that came without asking, and you haven’t looked at it) |  | Add “Y” to “X”? You haven’t looked at this version yet. [Back] [Add] | 5 |
| (One of yours that updates without asking in another chat) | It ends, and nothing says so before | Once it’s here too, it asks you again before it updates in Garden club. | 5 |
| (A device that doesn’t follow your list yet) |  | This device doesn’t use your extensions yet, so some may be missing here. [Review them] | 5 |
| (Headings) |  | Share “Y” with “X”? / Add “Y” to “X”? | 4 |
| (Yours that are on in a chat, on its page) | Nothing there says so | Also on here, just for you: “Y” [Turn off here] [Open] / “Y” and “Z” are on in every chat. [Your extensions] | 5 |
| (No role) | Found out only after choosing | Only people whose role allows it can share extensions here. You can add one just for yourself. | 5 |

## Sending a copy

`Send.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| Send “X” to somebody |  | Send a copy of “X” |  |
| It turns nothing on. Whoever gets it can look at the code, and decides for themselves. If you change yours later, they don’t hear of it. |  | This turns nothing on for anybody. Whoever gets it can look at it and decide. If you change yours later, they aren’t told. |  |
| Nothing can be sent to this conversation any more. Pick another one. |  | Nothing can be sent to this chat any more. Choose another one. |  |
| With this file |  | The file that goes along |  |
| An extension for achat: “X” |  | Unchanged |  |

## Replying by itself

`Answering.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| Let it answer by itself… |  | Let it reply by itself… |  |
| Let “X” answer by itself in “Y”? |  | Let “X” reply by itself in “Y”? |  |
| It then answers new messages there in your name, and you don’t see an answer before it’s sent. Only on this device, while achat is open and once you’ve opened this conversation. |  | It will reply to new messages there in your name, and you won’t see a reply before it’s sent. Only on this device, while achat is open. (For one of the chat’s, if you haven’t opened that chat since achat started: and once you’ve opened this chat.) |  |
| In achat, everyone sees that an extension sent it. Other apps may show it like a message of yours. Usually nobody is notified. |  | In achat, everyone sees that an extension sent it. Other apps may show it like a message from you. Usually nobody gets a notification. |  |
| Whoever writes there decides what it answers to, and people may be able to come in without an invitation / , and that’s 12 people. |  | Whoever writes there decides what it replies to, and people may be able to join without an invitation / , and that’s 12 people. |  |
| All extensions together send at most ten answers an hour there. Turning this one off ends it, and so does a new version, or if people can come in without an invitation at some time. | Last part doesn’t parse | All extensions together send at most ten replies an hour there. This ends when you turn the extension off, when it gets a new version, or when people can join without an invitation. |  |
| Answers by itself in X, on this device [Stop this] |  | Replies by itself in X, on this device [Stop] |  |
| Sent by your extension “X” / Sent by an extension “X” / Sent by a program |  | Unchanged |  |
| This goes as you typed it. Your extensions change only messages without files. |  | This is sent as you typed it. Your extensions only change messages without files. |  |

## Updating without asking

`Taking.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| Take new versions without asking… |  | Update without asking… |  |
| Take new versions of “X” in “Y” without asking? |  | Let “X” in “Y” update without asking you? |  |
| New code then runs before you’ve seen it, on all of your devices, whenever achat is open and you’ve opened this conversation since it started. It can do everything that you can do in achat: read all of your chats and what you type, pass it on, and write as you. Going back to an older version doesn’t undo what it did. |  | New code will run before you’ve seen it, on all your devices, whenever achat is open and you’ve opened this chat since it started. It can do anything you can do in achat: read all your chats and what you type, pass it on, and write as you. Going back to an older version doesn’t undo what it did. |  |
| That goes for new versions by: |  | This is for new versions by: |  |
| They may change what this conversation has, and you’ve verified them. Whoever gets into one of their accounts can do the same, and so can any extension that one of them runs. If they take new versions without asking, too, it can go from one to the next. | “It can go from one to the next”: what can? | They may change extensions in this chat, and you’ve verified them. Anyone who gets into one of their accounts can do the same, and so can any extension that one of them runs. If they update without asking too, harmful code can spread from one person to the next. |  |
| Versions by these people go on asking, because you haven’t verified them: |  | You’ll still be asked about versions by these people, because you haven’t verified them: |  |
| Versions by anybody else go on asking, also by people who may change this only later. achat tells you afterwards what came and what changed, unless that code hides it. Turning this extension off ends it. |  | You’ll still be asked about versions by anyone else, including people who only get permission later. achat shows you afterwards what changed, unless that code hides it. Turning this extension off ends this. |  |
| [Not now] [Take them] |  | [Always ask me] [Allow] |  |
| New versions come without asking, if they’re by: [Ask again] |  | Updates without asking, if the new version is by: [Always ask me first] |  |
| That works only for people whom you’ve verified. You haven’t verified those who may change what this conversation has: |  | This works only with people you’ve verified. You haven’t verified those who may change extensions in this chat: |  |
| Nobody but you may change what this conversation has. |  | Only you can change extensions in this chat. |  |
| achat couldn’t find out who may change what this conversation has. Try again later. |  | achat couldn’t find out who may change extensions in this chat. Try again later. |  |
| The server gives another version for this now than when you turned it on. So achat can’t tell which one it is, and new versions have to ask. |  | The server now calls this a different version than when you turned it on. So achat can’t tell which one you have, and has to ask you about new ones. |  |
| Somebody who isn’t here now |  | Someone who isn’t in this chat now |  |
| 2 new versions of “X” of “Y” came without asking, as you had chosen. |  | “X” in “Y” got 2 new versions without asking you, as you chose. |  |
| The last one doesn’t run on this device yet, because you’ve said since then that they have to ask. |  | The last one isn’t running on this device yet, because you’ve chosen since then to be asked. |  |
| That isn’t the version that you have now. |  | You have a different version now. |  |
| achat can’t show what changed, because the version that you know isn’t on this device. |  | achat can’t show what changed, because this device doesn’t have the version you last looked at. |  |
| The code is the same again as in the version that you know. |  | The code is the same again as in the version you last looked at. |  |
| If you go back, the version before becomes one of your own, only for this conversation. The one here is off for you then, and nothing new comes. | Three steps to understand one | If you go back, you’ll use the version from 29 December here, just for yourself. The chat’s next versions ask you first. |  |
| You have the version before as your own, too, and it works here as well. If you go back, only that one does. |  | Gone: yours is one version | 3 |
| It can’t answer messages by itself until you allow that for this version. |  | It can’t reply by itself until you allow that for this version. |  |
| All right |  | OK |  |

## Errors

`own.ts`, `roomExtensions.ts`, `codeFiles.ts`

| Today | What's wrong | New | Step |
|---|---|---|---|
| This has changed meanwhile. Look at it again. |  | This changed while you were looking. Take another look. |  |
| Somebody changed the extensions of this conversation at the same moment. So yours was sent as a message, but the conversation doesn’t have it. Look at theirs first. |  | Someone else changed this chat’s extensions at the same moment. Yours was sent as a message, but the chat isn’t using it. Look at theirs first. |  |
| That’s done, but couldn’t be read back. Open this page again in a moment. |  | That’s done, but achat can’t show it yet. Open this page again in a moment. |  |
| Its code can’t be read. It was deleted, or this device has no key to that message. |  | achat can’t read its code. It was deleted, or this device doesn’t have the key to that message. |  |
| Its code hasn’t arrived on this device yet. |  | This device doesn’t have its code yet. |  |
| The file isn’t what its message says, so achat doesn’t show it. |  | The file doesn’t match its message, so achat won’t show it. |  |
| achat can’t tell any more what this message brings, so it doesn’t show it. |  | achat can’t tell any more what’s in this message, so it won’t show it. |  |
| The server has lost the code of this extension. Anybody who has it on still has it, and can offer it here again from this page, if they may change which extensions this conversation has. |  | The server lost this code. Someone who has it on and may change extensions here can share it again from this page. |  |
| The server has other code than what was turned on. |  | The server’s code isn’t what you turned on. |  |
| For the same message, the server gives another version now than before. So achat can’t tell which one this is. |  | The server now calls this message a different version than before. So achat can’t tell which one it is. |  |
| Its code has 12 MB. [Get it] |  | Its code is 12 MB. [Download] |  |
| This is too long: 51 MB, and 50 MB is the most. |  | This is too large: 51 MB. The limit is 50 MB. |  |
| You called that off. |  | Cancelled. |  |
| The version before isn’t on this device any more. |  | This device doesn’t have the version before any more. |  |
| That comes from an extension, and it didn’t work. It says: “…” |  | An extension tried this, and it didn’t work. It says: “…” |  |
| It tried to send or change something by itself. That works only when you tap or press something. |  | It tried to send or change something by itself. Extensions may do that only when you tap or press something. |  |
| achat was stopped last time while it was open. One of your extensions may have got it stuck. |  | achat was stopped last time while it was open. One of your extensions may have frozen it. |  |
| Its code couldn’t be fetched. Try again in a moment. |  | achat couldn’t get its code. Try again in a moment. |  |
| The code couldn’t be uploaded. Try again in a moment. |  | achat couldn’t upload the code. Try again in a moment. |  |
| Its code isn’t on the server any more. |  | The server doesn’t have its code any more. |  |
| The server takes no file as large as this code. |  | This code is too large for your server. |  |
| Turn this extension off and on again first. Then achat knows for sure which version you have. |  | Unchanged |  |
| Something in achat broke. [Open it again] [Without extensions] |  | Something in achat broke. [Open it again] [Start without extensions] |  |

## Asking Claude

`changeThis`, `worker/claude`

| Today | What's wrong | New | Step |
|---|---|---|---|
| You get an extension to look at and turn on. |  | Claude makes an extension. You look at it, and then decide whether to add it. |  |
| You get an extension, and can then put it there. |  | Claude makes an extension. You look at it, then share it with the chat. |  |
| Suggest a change (title) |  | Ask Claude to change “X” |  |
| Claude’s answer has the new version. Whoever may change the extensions of the conversation can put it there, and until then nothing changes for anybody. |  | Claude answers with a new version. Nothing changes until someone who may change this chat’s extensions shares it here. |  |
| You can still change it yourself: “Make it yours”, and then “Send it to somebody”. |  | You can still change it yourself: open it in “Your extensions”, then “Edit the code”. (For one of a chat: first “Use it everywhere”.) | 4 |
| From extensions of this conversation (⌘K, list of keys) |  | From this chat’s extensions |  |
| X asked for this extension. What it does follows their words, and perhaps those of others that came with them. Nobody has checked its code: read it before you turn it on. |  | X asked for this. It follows their words, and maybe words of others that came with them. Nobody has checked the code, so read it before you turn it on. |  |
| Its session has read what an automatic review found, which can have somebody else’s words in it. |  | The session that wrote it also read an automatic review, which can contain someone else’s words. |  |
| (There’s an extension with this, but it didn’t get through.) |  | (An extension belongs here, but it didn’t get through. Ask for it again.) |  |
| What the session itself says | No rule today, so some say “installed” or “added” | New rule: begin with the name and what’s new. Never say that it’s on, added or installed, because that’s up to each person. If Claude hasn’t read all the code, that comes before everything else |  |

## Pictures, all new

`Pictures.tsx`

| Today | What's wrong | New | Step |
|---|---|---|---|
| (Under the description) |  | Pictures from the author | 6 |
| (From before) |  | From an earlier version | 6 |
| (It can’t be loaded, or the server lost it) |  | This picture couldn’t be loaded. | 6 |
| (While sharing) |  | [✓] Send the pictures along | 6 |
| (Afterwards, if the message had no room for them) |  | Sent without its pictures: the message would have been too long. | 6 |
| (Afterwards, if some couldn’t be had or sent) |  | Sent without one of its pictures: achat couldn’t get or upload it. / Sent without 2 of its pictures: achat couldn’t get or upload them. | 6 |
| (For screen readers, without a caption) |  | Picture 2 of 3 from the author | 6 |
