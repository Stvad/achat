# Architecture

> **Status:** current, last checked against the code 2026-12-26. The live app is deployed from `main`. The branch `old-app` has the matrix-js-sdk version, to go back to.

Each layer may use only those above it in this list. ESLint enforces it (`eslint.config.js`).

| Layer | Job | May use |
|---|---|---|
| `src/engine` | Runs Sable's Rust core in a worker: sign-in, sync, encryption, files. Holds keys and tokens. | the generated bundle (`engine/README.md`) |
| `src/chat` | The chat vocabulary: rooms, messages, sending. One file for each part of it. | `src/engine` |
| `src/facets` | Combines contributions from features. | nothing |
| `src/app` | The shell: room list, timeline, composer, extension points. | `src/chat/api`, `src/facets`; the sign-in and recovery screens also use `src/engine` |
| `src/features` | Everything that plugs in: how each kind of message looks, composer buttons, notifications. | the package `mediabunny`, `src/chat/api`, `src/chat/withoutKeys`, `src/chat/words`, and `actions`, `arrangeRooms`, `context`, `dates`, `extensionPoints`, `gestures`, `leave`, `route`, `save`, `shortcuts`, `stayOpen`, `Boundary`, `Instead`, `Picture`, `pictureText`, `QuoteWarning`, `RoomPicker`, `sentMark`, `SettingsSection`, `Sheet`, `ActionSheet`, `TrustSign`, `When`, `settled`, `useLasting` and `useSuggestions` in `src/app`, `shared/extension` and `shared/workshop` |

`src/app/App.tsx` is the composition root and the only file that sees all of them.

## The Worker

`worker/` runs on Cloudflare beside the static files and handles only `/push/*`, `/_matrix/push/*` and `/claude/*`; everything else is served as a file, with the headers in `public/_headers`. It holds the push gateway, the times of reminders, the notification delivery test (`docs/notification-test.md`), and Claude's part in the group chat.

- `worker/webpush.ts` encrypts and signs pushes. It knows nothing about the test, and will carry real notifications.
- `worker/reminders.ts` wakes devices when a reminder is due ([decision 11](decisions/0011-reminders.md)).
- `worker/deliveryTest.ts` is the test, with its tables in `worker/migrations`. A random id made by the app stands for a device. Beside it are the name its owner typed, the browser's push address, and when pushes were sent and arrived.
- `public/sw.js` shows notifications and reports arrivals. `src/features/pushTestDevice.ts` subscribes this device and checks at each start that it still is.
- `worker/claude/` takes requests from the group chat, has them worked on, and merges them ([asking-claude.md](asking-claude.md)). It also says how a device recognizes that chat ([decision 18](decisions/0018-everything-can-be-changed.md#change-this)).

`merge/` is the page on which the owner merges, with its rules. It has an address of its own, so that nothing in achat can ask for its passkeys ([decision 15](decisions/0015-merging-with-a-passkey.md)). `merge/host.ts` is a second Worker, which passes on to achat's what that address is asked.

None of these import React, `src/engine` or `src/chat`, so any of those can be replaced without touching push. ESLint enforces it.

`shared/` is for what the app and the Worker both need, such as reading Markdown, or finding the code of an extension in a message. It uses nothing from either, nor any package, and a change to it needs the same approval as one to the Worker.

## Why features can't touch the engine

`src/chat/api.ts` is the vocabulary that extensions, and agents writing them, will build with. Our own features go through it too, so gaps show up now rather than when the first extension needs something. It's also the one place to put a per-room permission check later: an object that offers only one room's messages can be handed to code that shouldn't see the others.

## Extension points

A feature is a list of facet contributions. For example, giving one room its own look for text messages:

```tsx
messageRenderersFacet.of({
  id: 'big-text',
  matches: message => message.roomId === roomId && message.kind === 'm.text',
  Component: BigText,
})
```

The last match wins. A renderer that throws is replaced by the message's plain text, so one bad renderer can't take down a conversation.

`src/facets` is copied unchanged from Knowledge Medium (`src/facets`, revision `9df60da4bf`), which also scopes contributions, as achat does for the extensions of rooms. Send fixes there first, then copy them back. If a second change is ever needed, publish it as a package instead.

| Extension point | What it adds |
|---|---|
| `messageRenderersFacet` | How one kind of message looks, and how wide its bubble gets at most (`bubbleWidth`), so that the caption of a picture wraps under it |
| `textLinksFacet` | What becomes a link in the text of messages, such as #12 |
| `messageExtrasFacet` | Something above, below or under every message it applies to, such as reactions, or beside the first of several by the same person in a group, such as their face |
| `messageMarksFacet` | A small sign beside the time of a message, such as ✓✓ for one that was read. It has a word for screen readers, and can lead to an action by its id |
| `messageGroupsFacet` | A reason to begin a new group of messages, such as a pause. Another person or day always begins one, whatever extensions say |
| `happeningWordsFacet` | What the quiet line between messages says of one kind of thing that happened, such as somebody leaving ([below](#what-happens-in-a-conversation)) |
| `actionsFacet` | Something people can do ([below](#actions)): with a message, a conversation, a person, what they're writing, or achat as a whole. It's an entry in the menu of what it's about, and with `keys` a shortcut. With a `swipeIcon`, a character or the outline of an icon, swiping a message does it too, with a finger or with two on a touchpad, once they're lifted. With `byDoubleTap`, tapping it twice does it, too, with a finger. What has taps of its own in there and is no button or link says so with `data-own-taps`. With `inBar`, a character or an icon again, it's in the bar at a message under a mouse |
| `messageMenuTopFacet` | Something above those entries, such as quick reactions |
| `messageBarFacet` | Something at the beginning of the bar at a message under a mouse, for what an action can't be, such as a few emoji that depend on the message |
| `composerActionsFacet` | A control beside the text box |
| `carriersFacet` | How something beside the text that isn't sent yet, such as files, gets to another room when a chat goes on there. Only for achat itself |
| `plusMenuFacet` | Something to send that isn't text, in the menu of the plus beside the text box, in rooms and threads. It takes files the person picks, does an action, or opens something of its own |
| `composerModesFacet` | How the text box sends in a mode such as replying |
| `composerSuggestersFacet` | What to offer while writing a message or the caption of files, such as names after an @. With `atOnce` it isn't offered but takes the place of what was typed, as 🎉 does of `:tada:` |
| `beforeSendingFacet` | Other words for what somebody typed, when it's sent as a message or an answer. While they differ, the text box shows what will be sent, and can send it as typed. Only for one's own extensions |
| `roomStatusFacet` | A line above the text box, such as who is typing |
| `timelineButtonsFacet` | A button in the lower right corner of a conversation, such as ↓ to the newest message or @ to one that mentions you. It gets what's below that nobody has got to, and the mentions that haven't been on the screen, and can lead to any message of the room |
| `roomActionsFacet` | A control in the room's header |
| `backSignsFacet` | Something short beside ‹ in a chat, where the list isn't in sight, such as how much is unread elsewhere |
| `roomBannersFacet` | Something under the room's header, over the conversation, such as what's playing. A thread that covers its room shows it too |
| `roomLinesFacet` | A line under the room's header that stays and takes room from the conversation, such as what's pinned |
| `panelsFacet` | A screen over the room with its own address, so the back button closes it. One can say it's what the room's name opens (`aboutRoom`), and that on a wide screen it shows beside the conversation, in the place of a thread (`beside`), or which page it belongs to, so that closing it leads back there (`under`) |
| `screensFacet` | The same over the room list, such as starting a chat. With `wide` it has the place of a conversation, beside the list, for what needs room to read or to work on |
| `roomFiltersFacet` | Ways to narrow the room list, such as unread or one space. One can put some of its rooms last, and lead to more about it |
| `searchSectionsFacet` | More results under the rooms that match a search |
| `listHeaderFacet` | A button at the top of the room list, beside the settings wheel |
| `roomListButtonsFacet` | A button floating over the room list |
| `roomWordsFacet` | What a room says under its name in the list, such as its newest message, with a mark before it if it has one, such as ✓. An invitation, and what somebody hasn't sent, always come first, and no extension is asked then |
| `roomSignsFacet` | Something short beside how much is unread in a room's row in the list, such as a heart for a new reaction ([decision 28](decisions/0028-reactions-you-have-not-seen.md)) |
| `newChatRowsFacet` | Something to start, on the screen "New chat", such as a group or a space. It names the action that does it |
| `noticesFacet` | A question or warning above the room list. For what someone should know without opening Settings, until they answer it |
| `settingsFacet` | A section of the Settings screen. The shell adds the account, signing out and the source code after them |
| `unlockWaysFacet` | A way to unlock a new device without the recovery key, offered wherever that key is asked for |
| `themesFacet` | Other colours, for one room or for all of achat. Not where someone decides whom and what to trust: `[data-themed]` in `src/styles.css` |
| `overlaysFacet` | Something over everything else, whatever is on the screen |
| `newMessagesFacet` | Hears of messages as they come in, those in threads included, except what the person's settings keep quiet. Can answer one, if the person allowed that ([decision 18](decisions/0018-everything-can-be-changed.md#answering-by-itself)) |
| `acceptedInvitationsFacet` | Which invitations are accepted without asking, such as those from a bridge of one's own ([decision 26](decisions/0026-accepting-invitations.md)). Only for achat itself |
| `notificationLooksFacet` | How notifications about a room look: less of the message, no sound, an emoji for its picture, another name. Only for one's own extensions, and only as data, which the app leaves for the service worker ([below](#notifications)) |
| `backgroundFacet` | Work that goes on for as long as someone is signed in, whatever is on the screen, such as keeping notifications registered. A setting's own component is there only while Settings is open |
| `shortcutKeysFacet` | Other keys for an action, by its id, or none ([below](#the-keyboard)) |

**Pictures of people** come from the homeserver, which gets one from the server of whoever it's of and then keeps it for a while. With a face beside each group of messages, the first look at a chat can so tell that server roughly when somebody here opened it, though not who. Other apps with faces do the same.

**Adding a point.** Each says who may use it: extensions of rooms and personal ones (`room`), only personal ones (`person`), or none. It also says what each part of a contribution has to be (`src/app/extensions/shapes.ts`), with what stands in when an extension's function fails. Nothing else is needed for extensions to use it. Read it with `useFacet`, which inside a room includes what the room's extensions contribute. `useRoomFacet` is for something about a room that isn't shown inside it. An extension can't replace, change or switch off a contribution that is `fixed`. For actions, who may use one depends on what it's about (`byAbout`). Two with the same id are only the same if they're about the same: otherwise both are there, and a change by that id, or other keys for it, are for both, as far as the extension may change them. [Decision 18](decisions/0018-everything-can-be-changed.md) has the reasons.

**Changing what another feature brings.** `change(point, id, how)` in `src/app/extensionPoints.ts` is for our own features what `change` is for extensions: it puts something around a contribution, gives it other words, or takes it away. Those of features are made before those of extensions, and may change what's `fixed`.

### What happens in a conversation

Who joined, left, was removed or banned, a new name, encryption being turned on, and calls from other apps are not messages. `chat.happenings` has them, apart from `chat.messages`, so that nothing that counts, answers or quotes messages can meet one: they're never the first unread message, and never the last one. Each says which message it came after. The shell draws a line there (`src/app/Happened.tsx`), one for all in a row on the same day.

- **What it says** comes from `happeningWordsFacet`, as data: achat's words, and apart from them what others chose (`theirs`). Without words for a kind, it isn't shown. Those for joining and for encryption are `fixed`, because they're about who can read along. Of many in a row, the older ones wait behind a button, but never these.
- **Names** could be made to read like one of achat's warnings. So all that others chose is in quotes, which the shell puts there, on a single line, cut short, and in a stronger colour than achat's words. The colour is for signs that look like a quote and that nobody thought of. Where two people could be mixed up, the name has the Matrix id. So has that of everybody who's gone, because the event is all that still says it (`src/chat/happenings.ts`).
- **Left out:** how a conversation was set up, until somebody else is there or something is written. People's new names and pictures, invitations and the topic, which would mostly be noise.
- **Deleted:** everybody can delete the event that says they joined. What's left is that something changed about them, and the line says so.
- They come from the server, which can keep one back or make one up, as with the list of people.
- **Calls:** achat can't take any, and says so. The engine lists those between two people (`m.call.invite`) but no notice of Element Call, whatever it's asked for, so `src/chat/calls.ts` looks these up in what's on the device and puts them in by their time. One that wasn't encrypted looks no different, so the server can make one up in an encrypted chat too. Only the engine's count for the list of rooms takes a call between two people for something unread, until somebody looks.

### Actions

What people can do is described once: an id, words, what it's `about`, whether it `applies`, and what it does (`run`). `about` also says what its functions get and who may use it:

| `about` | It gets | Open to extensions | Keys |
|---|---|---|---|
| `message` | `message`, `chat` | of rooms, and personal ones | while the message has the focus |
| `writing`, what's in the text box | `writing`, `roomId`, `threadId`, `chat` | of rooms, and personal ones | while the text box has the focus |
| `openRoom`, the conversation on the screen | `roomId`, `threadId`, `chat` | of rooms, and personal ones | if the person is in it |
| `room`, any one in the list | `room`, `chat` | only personal ones | for the one on the screen |
| `person`, someone in a room | `person`, `room`, `allowed` (what you may do there), `chat` | only personal ones | never |
| `app` | `roomId`, `threadId`, `chat` with all conversations | only personal ones | anywhere |

What it does (`run`) gets more: `open` goes to an address and `show` opens a sheet, except for `room` and `person`. In a conversation there's also `compose`, which puts the text box in a mode, and `write`, which puts words into it. With `writing`, `rewrite` changes what's there. All of these are for where the person was when the action started. If they've gone to another conversation since, words wait in the draft of the first one, and `open` and `show` do nothing by themselves: a line at the top says that there's something to see, with a button for it. The button goes back to where a sheet belongs first. `compose` only says that it didn't start. The same goes if the person has opened something else or begun to write by then, because the next key would be for what they don't expect. What extensions get is a list in `src/app/extensionPoints.ts` (`ACTIONS`).

Menus, swiping, tapping twice, keys, ⌘K and buttons are ways to reach it. All go through `runAction` (`src/app/actions.ts`), which checks again that it applies. A button elsewhere, such as "Leave this room", finds its action by the id (`useAction`), and doesn't keep it or call its function directly, or it would miss what somebody changed about it.

What an action asks before it deletes something belongs into its `run`, or one of the ways would go around it. `applies` is asked while messages are drawn, so it gets nothing that does something. The rest of what one can say, such as its place in a menu, other words for ⌘K, or where to leave it out, is explained at `ActionOn` in `src/app/extensionPoints.ts`. [Decision 18](decisions/0018-everything-can-be-changed.md#one-list-of-actions) has the reasons.

An action can put the text box in a mode (`ComposerMode`), such as editing: it can bring its own text, `composerModesFacet` says how it's sent, and the person's draft comes back afterwards.

## Extensions that a room carries

An extension is one plain JavaScript file that isn't part of achat, such as `extensions/github-issues.js`. A comment at its start has its `@name` and `@description`. It exports a function that returns contributions, as a feature does. `extensions/example.js` shows each way. [Decision 7](decisions/0007-changing-achat-by-asking.md) has the reasons.

1. **In the room** (`src/chat/roomExtensions.ts`). Someone who may send `dev.achat.room.extension` there (admins and moderators, or everyone where an admin allows that on the same page) pastes the code on the page "Extensions", which the room's own page links to. The code goes into the room as a message, encrypted where the room is, of at most 45 KB. A state event `dev.achat.room.extension` names that message. A new version is another message.
2. **The decision** (`src/app/extensions/own.ts`). Each person sees the code and turns it on, once for all of their devices. Their yes or no is kept with their own extensions (see below), with the message and the hash of the code. Each device keeps its own copy of the code, and only the copy ever runs. One that gets it from the room later takes it only if it has that hash. When the room names another message, the old code stops and the new one asks, except whoever made it.
3. **Running** (`src/app/extensions/running.ts`). The copy is in the browser's cache storage. The service worker answers `/extension/<random>/<hash>.js` from there and nowhere else, if the code matches the hash. So the Content-Security-Policy stays as it is. `pnpm dev` has no service worker, so there they don't run.
4. **Only there.** One starts when its room opens, never before. What it contributes counts in its room (`src/app/extensions/layers.ts`), and the chat it's given has only that room (`src/chat/oneRoom.ts`).

It can't import anything, so it's called with what it needs (`src/app/extensions/offer.ts`):

| | |
|---|---|
| The points by their names, such as `actionsFacet` | One that isn't for it says so when it's used |
| `change(point, id, how)` | Changes what's there under this id, by achat or by another extension. With `'*'` instead of the id it's for all there are, and with `{about: 'message'}` for all actions of that kind, as far as it could change each. An action's `label` comes as a function, `label(at)`, which also reads as words where they're always the same, as in `` `${label}!` ``. It isn't text, so `label.toUpperCase()` and `label === '…'` don't work. `how` gets it and returns what should be there instead, or `null` for nothing. It's asked once, so it should depend on nothing else |
| `React` | For components, with `createElement` instead of JSX. Hooks work only in components |
| `useChatData`, `panelHref` | As in our own features. `useChatData` draws again only when what your function gives is something else, so read in there what you show |

It can send something only in what a person started: an action, or an event of its own elements such as `onClick`, until the promise that returns is done, and for a minute at most: one that never ends would be a tap for good. Anywhere else it's refused, and the page about extensions says so. The one exception is an answer to a new message, where the person allowed that (`src/app/extensions/answering.ts`). Like the limit to one room, that's a rule for honest code.

Of two contributions with the same id, the later one takes the place of the earlier: first achat's, then the room's, then the person's own. Changes are made after everything of the same kind is added. So its own ids should begin with its name.

When one doesn't work, messages show as if it weren't there:

| It | Then |
|---|---|
| throws, or can't be loaded | Nothing of it shows, and the page says so if it couldn't be started |
| contributes something achat can't use | It isn't started, and the page says which part is wrong |
| can't draw something, or fails in an effect | It's off until achat starts again, and what it replaced is back |
| fails in a function that it changed | achat's own answers instead, if it was a question, such as whether an action applies. If it was to do something, the person sees that it failed |
| changes something that isn't there, or is `fixed` | That has no effect, and the page says so |
| takes over 200 ms for an answer, such as the links in a line, twice | It's off until achat starts again. What it calls of achat's doesn't count the first time |
| never comes back | Only the next start helps, and it's off there. A note names it while its code runs (`src/app/extensions/watch.ts`) |
| hangs in something it started itself, such as a timer | The same, if that was within three seconds. Later, the next start asks before it runs any: a note is there while extensions run on the screen, and only a page that still answers takes it away. Adding `?safe` to achat's address does the same |

**What everybody shares** is in `chat.values` (`src/chat/values.ts`): under each name, each person in the conversation has a value of their own. They travel as events of the type `dev.achat.value`, which show as no message and notify nobody. A device that can't decrypt them yet asks the server which of the locked messages they are, and leaves those out (`src/chat/lockedValues.ts`). [Decision 28](decisions/0028-values-that-people-share.md) has the format, the limits and the reasons.

### A person's own

The same kind of file, for one person on all of their devices ("Your extensions", in Settings). Only the way it travels differs:

1. **In the account** (`src/chat/ownExtensions.ts`). A list, encrypted like the reminders (`src/chat/sealedList.ts`), says which there are, whether each is on, in which rooms, and the hash of its code. Each code is an entry of its own, under a random name, because the server would recognize the hash of code that's public. It can't read or add any, so agreeing on one device counts for all.
2. **On the device** (`src/app/extensions/own.ts`). A copy of the list and the code. It starts from that, and what's decided there counts there at once, both also without a connection. The other devices hear of it when they can.
3. **Two devices that don't know of each other's changes** both keep them (`src/app/extensions/merge.ts`): each extension counts its changes, and the one with more counts. Apart from those, each device marks its offs. Turning it on takes back the marks that are known there, and it's on when none is left. So an off holds until someone who knew of it turns it on, however late it arrives. A removed one stays in the list as removed, so that nobody brings it back.
4. **A list that's older or gone** changes nothing: the device merges what it has with what's there, and saves the result. What it doesn't know from an older list stays off until the person has looked at it.
5. **A new device** can't tell an old list from the newest, so it shows what it would run and asks once. It never follows a list without that, not even one without any code. From such a one it only takes over what was said no to.
6. **It can use more points** than one of a room, and reads all conversations. If it's only for some, it gets only those, and nothing that leads to others or is about all (`SCOPE`, beside `ACCESS`). What it may have of `ChatApi` is a list (`ACCESS` in `src/chat/oneRoom.ts`): open, only with a tap, or closed, such as extensions, notifications, verifying and devices. It gets files and pictures only for what the chat gave out (`src/chat/handedOut.ts`), because the homeserver contacts whatever server an address names. Nothing it gets can be changed. A tap is only what the browser says a person did, so `button.click()` isn't one. Nor are `onSubmit`, `onChange` and `onInput`, because the browser says that of them also when code caused them (measured in Chromium and WebKit). What's new in `ChatApi` is a type error until somebody decides in both lists. When it calls achat's own actions through `change`, the same holds for them. Work in the background starts and ends with it (`src/app/background.ts`).

One that achat got stuck with is off only on the device where that happened.

**The page** (`src/features/extensions/Own.tsx`) begins with what an extension is where a message led there: its name, what its author says, who it's from, and all of its code, with the warnings before the button. Changing the code is a button there. Who pastes code gets the text box first. The page lists all that are on or were added, those of conversations too, each with where it counts.

**"For whom?"** is asked once (`ForWhom.tsx`): only for oneself in all of achat, only for oneself in one conversation, or for everybody in a conversation. The last one puts the code straight there (`offering.ts`) and turns it on for whoever did it, because they've just read exactly this code. The one that was only theirs goes in the same step (`insteadOf` in `own.ts`). The others are asked as always. If the conversation has exactly this code already, nothing is sent, and they get that one.

**A new version** in a message is found by its name (`versions.ts`). The button under the message says "Update", or that the person has this version or a newer one, going by when the server says each was sent. Where nobody knows that it's from the same person, it's never called an update. Where nobody knows which is older, it's called another version. There are two ways to agree to one:

- **In one step**, with only what changed (`compare.ts`), all of the code one press away, and a button that leads back to the conversation. Only if it's surely from whom the one before surely was: an encrypted conversation, a verified sender, and a message that nobody changed. Not from one's own message, which can have pasted code. And only if the person agreed to the code that it's compared with on this device, or something in there would stay unseen.
- **As something new** in all other cases, with every warning and all of the code. What changed is shown besides.

A comparison hides nothing: characters that can't be seen are named as in all of the code, a line that moved is gone in one place and new in the other, and what's left out are only lines that stay, with how many. Where it would show less than all of the code, such as with one very long line, all of the code is shown.

The version before works until the new one has loaded, so nothing flickers, and then everything it brought is taken away: colours, components with their effects, and work in the background. If the new one can't be started, neither is on. What the old one started on its own, such as a timer, goes on until achat is opened again, but can't reach the chat any more (`runner.ts`). It keeps its place and whether it's only for some conversations. Answering by itself has to be allowed again.

**In a conversation** the same page says what an update does there, and the button does it for everybody and turns it on for whoever pressed it. Whoever writes a new version on the conversation's own page reads it once more before it's sent, with the warnings, so they aren't asked again either. The others are asked, as for any new code. Those who had the version before on see what changed. For them it's one step, too, if this version surely comes right after theirs, by the same person (`isNextOf`). What the server says doesn't count for that: it can name an older version again, and any message for any id. So each message names the version before it by a hash of the code and of what came before that (`version` and `after` in `ExtensionCode`). Where that doesn't fit, also because somebody missed one in between, the page says that it can be an older one.

**Without asking**, if a person chose that for one extension of a conversation (`takes` in `OwnExtension`): when the room names a new version, `own.ts` reads it (`looks.ts` keeps track of that), and `taking.ts` says whether it's certain enough. Until that's known it says "Starting…", and otherwise it asks as always. What came is in `came` until they've been told. [Decision 18](decisions/0018-everything-can-be-changed.md#new-versions-without-asking) has the rules.

**Back to the version before** is one press, for one's own. Each device keeps the code of one version before the one it has, if the person agreed to it (`previous` in `own.ts`). One that was off, or that achat got stuck in, comes back off. Going back is a new version for the other devices, so nothing about it is special for them. In a conversation there's no such button, because everybody would be asked again. Only a version that came without asking has one, which gives the person the older one as their own.

**Never on twice.** Where one of the person's own has the same code as one of the conversation, only their own runs there. `own.ts` decides that whenever something changes, so it holds however the two got there, also through another device. It goes by the code and never by the name, which anybody can choose. When their own gets a new version, the conversation's one that waited is turned off.

### After a gap in syncing

The engine misses changes to a room's extensions in a gap in syncing, for example while a phone slept, and goes on giving what it had until achat starts again. So after a gap, achat asks the server instead, for the room on the screen. The server can only give all of the room's state, which in a very big room can be megabytes.

## The keyboard

`src/app/shortcuts` has one listener for all keys. It puts all actions in order (`bind.ts`): first what's `fixed`, then those of the room's extensions, then the rest. It finds the first that has the keys and applies where the person is (`place.ts`). If none does, the browser gets the keys. The shell brings those for getting around (`shell.ts`), and features the rest. A test checks that no two of them have the same keys.

`extensions/shortcuts.js` shows what an extension can do. Keys are written as `Mod+Shift+K`, where `Mod` is ⌘ on a Mac and Ctrl elsewhere. One of a room can't take Escape, Enter or the arrows. If it changes something else about one of achat's actions that has such keys, they stay, and do something only where they did before. A letter alone works only on a message that has the focus, or in its open menu. While a dialog is open, only the keys that opened it do something, which is to close it, and those of an action with `overSheets`, which leaves it open. A message's menu also takes the keys it shows beside its entries (`menu.ts`): it closes, and they do what they do on the message.

⌘K (`src/features/keyboard/Jump.tsx`) finds actions by their words, beside conversations, people and messages. It offers what applied where the person was when it opened, and asks each action only once then. Whoever picks one runs it with the same function as keys do (`useReached`), and only what a person did counts, not a click that code made. If it's gone by then, or means something else, nothing happens: a room can have been muted meanwhile. Enter in the text box never takes what's `destructive` or what the room's extensions add. Those come before people and messages, which are still being looked for, so that nothing moves under someone's finger. Each of the two kinds takes at most three rows, with a button for the rest, so that what Enter takes stays in sight, except in a very low window. After an Enter in a dialog, the text box ignores a second one for a moment.

`focus.ts` says where the focus goes after something was opened or closed, but only if it was done with keys: on a phone, a focus in the text box would open the keyboard. Messages can have the focus only since they were reached by keys, one at a time.

Since Safari 27.3, `interactive-widget` in `index.html` makes the page lower while a keyboard is on the screen, also for the small bar that an iPad shows for a real one. `src/app/keyboardRoom.ts` tells the stylesheet about it (`data-keyboard` and `--keyboard`): in the installed app, only the conversation makes room for that bar, and the room list stays as it is.

[Decision 20](decisions/0020-keyboard.md) has the comparison with Slack, what browsers keep for themselves, and what an extension may change.

## What isn't sent yet

`chat.drafts` keeps it on the device ([decision 12](decisions/0012-keeping-what-isnt-sent.md) says what and why), and `useKept` does that for a form. Text is in `localStorage`, files and recordings in the database `achat-drafts`, both by account. Only the tab that signed in or started last may write there.

The engine keeps an edit of a message until it's sent, but doesn't say what became of it, and of several it shows only the first. So its worker watches the requests that carry edits (`src/engine/editWatch.ts`), and until the server has answered the last one, achat shows what was typed last (`src/chat/newestEdits.ts`).

It says nothing either when the server wouldn't delete a message: that just shows again. The worker watches for that, too (`src/engine/refusedDeletions.ts`), and achat says so wherever the person is by then. It doesn't for a deletion from before achat was closed.

Files wait in `src/features/media/staging.ts`, with all there is to find out before they go: whether the server takes them, whether they say where they were taken, and for a video the smaller one that goes out in its place ([decision 27](decisions/0027-smaller-videos.md)).

## Chats that couldn't be started

A server makes a room first and invites last. If somebody's server doesn't answer then, the room stays, with nobody else in it. `src/chat/unstarted.ts` deals with it, for chats and groups:

- **Trying again goes on in that room**, also at once and after achat was closed, unless something was written there, or somebody who was tried isn't wanted any more: the server may still be inviting them. Each try is noted on the device before the request is sent, and signing out deletes the notes.
- **Which rooms there are comes from the server then** (`src/engine/joinedRooms.ts`), because the list hears of a new room only with the next sync. If the server doesn't say, no other room is made.
- **It's the same if the chat was begun and only the answer got lost.** If the other person is invited or there already, it's their chat, whatever was written in it. A chat with one person stays noted for a month also when it worked: if the connection goes right after it was made, the engine can't list it as one with them, and doesn't say so.
- **It isn't in the list, and achat leaves it 10 minutes after the last try**, or when it's next opened after that. Not sooner: Synapse goes on inviting for some minutes when nobody waits for its answer any more.
- **Only if the server confirms that it's a leftover**: this account made it at the time of a noted try, for the same person or with the same name, nobody else was ever in it or invited, and there's no message in it. Anything else, or no answer, keeps the room.
- **Never one that was opened on this device**, for good: there may be a draft in it, or a message that wasn't sent. After some restarts the engine doesn't say that one waits.
- Other apps, and achat on another device, show the room until it's left. Trying again there makes another.
- **There can still be two** if the first request reaches the server only after the second try has asked it, if the clocks of the server and the device are more than a minute apart, or if both people begin a chat with each other at the same time.

Before it makes a new chat with somebody, achat waits up to four seconds for the server's news if it was just opened or cut off. They may have begun one meanwhile, or this person on another device. A chat that's in the list opens at once.

## Rooms that were replaced

Element offers admins to "upgrade" a room: that makes a new one and closes the old one with an `m.room.tombstone`, which names the new one. `src/chat/replaced.ts` reads it.

- **Nothing new is sent into a closed room**, not even a reaction, also not by an admin, whom the server would let: nobody reads there any more. `guardSending` refuses it at the root, and the text box makes place for a notice (`src/app/Replaced.tsx`). That's part of the shell, so no extension can take it away. What already waited for a connection is up to the server. It takes a message from whoever may still write there: an admin, or everyone if nobody changed the rights along with the closing. achat tells of each that got there too late, for a week or until it's answered. Other devices learn of the answer from `dev.achat.closed_room` in the room's account data, which they read at the start and when something else changes in the room. The room list says so too. "Too late" goes by the servers' clocks. If whoever closed it is on another server than you, what you sent within two minutes of the closing counts as in time, because the clocks may differ. That, and what the server refuses, can be kept as a draft, files too, and goes along to the new room. An answer in a thread waits in the text box of the room then: the new one has no such thread.
- **Whoever may close a room can name any other one.** So before anyone joins or opens it, the notice says who closed it, and the new room's name, id, and whether it's not encrypted. Only an id counts, not an address like `#lake:example.org`, which could lead elsewhere tomorrow.
- **The old room leaves the list only if both rooms name each other**, and you're in the new one. Any room can say that it replaces any other. It stays while something is new there, waits unsent, or got there too late. A search finds it, and so do the start of the new room's messages and its page "About".
- **What's half written goes along** when someone opens the new room: words, files and a recording. In a thread, only that thread's. It goes only once the new room is in the list, because a space or a room that let nobody in has no text box, and files and a recording stay in the old one until they're kept in the new one.

## Reading a conversation

`chat.messages` returns one list, from wherever loading has got to up to the newest message. `useJump` goes to any message, given the server's id, from anywhere in the app.

**An older place** ([decision 22](decisions/0022-older-places.md)). When the message isn't loaded, the room shows those around it, and scrolling loads more both ways. That's a list of its own in the engine, with an address of its own (`aroundHref`, `#/room/…/around/<message>`), and `useChat` gives a chat object limited to it (`chat.around.in`, `src/chat/around.ts`), as in a thread: `messages` and `history` are about that place, and `reading` does nothing. What's sent, drafts and everything else are the room's. Panels get that object too, for the message they're about. One that's about the whole room, such as its list of threads, has to ask `useWholeChat`. A thread or panel opened from there stays on top of it, because `useRoute` and `goInstead` keep the place; `goExactly` leaves it. What to know about it:
- New messages never get into it, not even once it has been loaded up to the newest. So the button at its end opens the usual list. Changes to what's in it come by themselves.
- It lacks reactions that came long after a message. `src/chat/lateReactions.ts` asks the server for those of the messages it opens with, not for those that scrolling adds. That's one request for each message, because the engine has none for several. It asks only while somebody looks there, which `chat.around.in` knows by whether anything listens to that chat object (`subscribe`), and leaves the server alone for as long as that wants. When one of these is taken back, the engine says nothing, so achat goes by the raw events that widgets get.
- “↓ Back” in the usual list goes by its rows (`src/app/waysBack.ts`). Those are gone in an older place, so the jump there takes along which message was at the top and where (`cameFrom`), and Back is a jump to that.
- For a message that's saved on the device, the engine still asks the server. Without a connection achat goes back through the usual list instead (`history.loadBackTo`), up to 5,000 messages. In threads it always does.

A room opens at the first message after your own read receipt. Nothing counts as read unless the view got where it should: after giving up on a slow server, or on finding your place again after a long time offline, only once you do something there. What you jump over stays new, whatever led you there: @, a link, a search result, a reminder or a pinned message. The server hears only that you've read up to the message before that, because a read receipt covers all before it. So your other devices still tell of the rest, and the room opens there the next time. It's done once you've scrolled through it, however fast, tapped ↓, which stays at the end as long as something is left, or written something there. For a message that mentions you, that isn't enough: it has to have been on the screen, and @ leads back to it. Having the tab in the background when something comes isn't seeing it either. What's held back (`src/app/seen.ts`) is worked out each time, from what's loaded, how far the account has read (`chat.reading.firstUnread`, asked again when `chat.reading.position` says that more was read: achat looks at that whenever the unread count or the newest message changes, and every five seconds while something is held back), and what was on this screen or scrolled past. Only the last of these is remembered, for as long as the room is open. So it's also let go once the account has read past it: after "Mark as read", after you've written something, or on another device. When the list has started over with the newest messages, nothing counts as read before the missing ones are here.

The engine reads each room's whole history in the background, for its search index, and an open room gets all of it. What's drawn (`src/app/drawnPart.ts`) begins with the newest 60 and grows as you scroll up, or back to where a jump, a lost place or the first unread message is. It never gets smaller while the room is open, so every message you've passed stays a real row, and nothing has to guess how high a row would be. Of the loaded rest there's only the text, in elements with `hidden="until-found"`: the browser's own search finds it, screen readers don't read it, and a find jumps there.

So a room gets slow only as far back as someone went since opening it. With 1,000 messages drawn, a key press takes about 0.1 seconds on a processor like a phone's, with 5,000 one or more. Measured with `pnpm measure`, never on a phone.

**Coming back to an open room.** What came while nobody could see it arrive was missed (`src/app/away.ts`): while the page was hidden, or while nothing arrived, as when the device slept or the connection was gone. For whoever was at the end, the room then does what it does when it's opened from the list (`src/app/opening.ts`): it looks for the first unread message, and draws the line above the first message that was missed, and goes to it, or to the end if it was all read elsewhere. If something further up is still unread, such as a mention that was jumped past, it doesn't go up there. Same in a thread. What to know about it:
- There's no shortest time. If all that came fits on the screen, the end stays in view, and only the line is new.
- Finding out what was missed takes a second or more. Until then the end is followed only as far as the last message from before stays in sight (`mayBeMissed` in `src/app/steadyScroll.ts`), so nobody is shown the end first and then taken back up.
- Whoever had scrolled up, or was reading at the line, stays there, and so does an older place. No line comes or goes between the messages on their screen, because that would push the others away: one that's in sight stays, and a new one is above what was missed. Typing or touching something after coming back keeps the view where it is. Sending goes to the end. A text that's half written stays as it is.
- Nothing is told as read until it's known what was missed, and then only what was on the screen. What somebody sees without a connection still counts as seen (`counts`).
- What comes while somebody looks scrolls in. So does what a sleep of less than 45 seconds held up, if the page wasn't hidden and no request failed, because nothing tells that from silence (`FRESH_MS` in `src/chat/live.ts`). After the page was hidden, what comes in the first second and a half counts as missed (`WAKE_MS`).

**Unread from a message on** (`src/chat/unreadFrom.ts`). Matrix has a mark for a whole room (`m.marked_unread`), which other apps show and take away too. achat puts the message's id into it, so all of a person's devices with achat open the room there. Like any mark, it goes as soon as something is read there: how far somebody got after that isn't kept. The server's own marker (`m.fully_read`) can't do that: Synapse answers that it was moved back, and leaves it where it was (tried with 1.167.1). A room that's open somewhere when the mark comes goes to the message there too, unless it isn't at its end, and doesn't count as read until somebody does something in it.

**Who has read what** ([decision 29](decisions/0029-how-far-a-message-got.md)). `Message.seenBy` has everybody at the last message they've read, whoever wrote it. `Message.read` and `RoomSummary.previewRead` are about your messages in a chat with one person, and null everywhere else. Both come from `src/chat/reached.ts`, with one rule for rooms that are open and those that aren't. The engine has only one sign of it for each person, at the last thing they sent or read, and anything they send moves it. A reaction moves it to the last message there. So `src/chat/reading.ts` says which of these count. How they look is a feature (`src/features/reading/Seen.tsx`), except in the list, where the shell also has to show what isn't sent (`src/app/sentMark.ts`).

### Threads

As in Slack ([decision 13](decisions/0013-threads.md)): what's said in a thread shows only there. In the room, the message it's about says who wrote in it, how many replies there are, how many are new, and when the last one came, with its first words. A thread is a level of the address between the room and a panel (`threadHref`). It opens beside its room where there's space for both (`beside.ts`), and over it otherwise. The ways in are a feature (`src/features/threads`).

Inside a thread, `useChat` gives a chat object that is limited to it (`chat.threads.in`, `src/chat/threads.ts`): for that room, `messages`, `history` and `reading` are about the thread, what's sent goes into it, and what isn't sent yet is kept apart from the room's (`drafts`). So the timeline, the text box, panels and whatever features put beside them are the ones from the room. A new way to send something has to be added to that object, or it would go to the room. A panel about a message needs the message's `threadId` in its address (`panelHref`). `useWholeChat` always gives the usual one, for what exists once for each sign-in, such as the voice player.

The engine's list for a room does have the messages of its threads. achat takes them out (`messagesIn`), and counts replies from them. As long as one can't be decrypted, the engine doesn't say that it's in a thread. So achat asks the server before such a message counts as read (`src/chat/lockedReplies.ts`). Until then, or if the server can't say, it's treated as one in the room. When the message a thread is about is deleted, the engine tells the room, but not always the thread, so the thread goes by the room.

**Replies that a sync leaves out.** After a while away, a sync brings only a room's newest messages. A thread hears of the replies among those, and of no others, so it could lack one without a sign. That's why achat asks the server for a thread's newest replies when it opens one, after a gap in syncing, and once there's a connection again (`catchUp` in `src/chat/timeline.ts`), and goes on until it has an answer. Our engine has a call for that, `timeline.refresh_thread`. What's saved shows meanwhile. Until then the thread is "behind" (`isBehind`): the saved replies and the newest can stand next to each other with others missing in between, so nothing there counts as read. Somebody who joined later may not see what a thread is about; then the server says nothing about it, and that's an answer too (`isCutOff`). The last five rooms, threads and older places stay up to date, so going back to one asks for nothing. A thread keeps its room with it, because only the room hears of a gap.

**What's new in threads** (`src/chat/threadNews.ts`) is counted here, because the engine's count for a room leaves threads out, and it counts in a thread only once the server knows how far you've read there. That's so after you've opened it or written in it. In any other thread, everything counts as new that came after what you'd last read in the room, by the time this device began to show threads apart, or signed in. It hears of replies from the engine's list of notifications, from what a room has loaded, and from the server's list of threads. It asks for that when a room opens, after a gap in syncing, and for a room that isn't open when something else was said last there, steps of @Claude's aside. For rooms that aren't open, it asks for three at a time. The cost: in a room you don't open, a reply that doesn't notify you isn't marked, unless something else is new in its thread. "Mark as read" marks what was counted, and nothing that came since. Where the server can't be told, achat tries again every ten seconds, or as late as the server asks, for three threads at a time. The engine has one choice for all on whether reading is shared. So what somebody read while they shared nothing is never sent again once they share. Replies you'd be notified about add to the number in the room list. In the room, an icon in the header leads to the thread with something new, or to the list of threads if none or several have something new or something wasn't sent, because the message a thread is about can be far back.

`useJump` and `messageHref` find out which thread a message is in, so quotes, search results, reminders and links to messages lead into it. A notification leads there too (`arrivedHref`). If the push doesn't say which thread it is, as with "Only that something came", the app finds out.

“Copy link” gives a matrix.to address, which other Matrix apps understand too. Where a message links to others of the same room, they show under it (`Message.linked`), looked up and checked like what a reply quotes (`src/chat/replies.ts`). Of a link to another room nothing shows, because not everyone who reads it there may see that message. If the linked one isn't loaded, the app asks the server for it, which so learns that somebody linked to it.

The quote of a photo, a video or a sticker has a small picture of it (`src/chat/quotedPictures.ts`), from the same answer as its words, and never one that its sender hid. That holds the key of the file, so a message that's kept on the device goes through `src/chat/withoutKeys.ts` first.

What's pinned in a room (`src/chat/pins.ts`) is a list of ids that anyone with the right can write, and it's never encrypted. So each is shown as a quote, with its own warning, never as something achat vouches for. There can be thousands, and of messages that don't exist. So only the newest few are tried for the line under the header, the rest only when somebody scrolls to them in the list, a few at a time, and none again that turned out to be gone. Every change sends the whole list. The engine asks the server for it right before (`setPinned`), so only somebody else's change between those two requests can be lost.

Reading a room tells the server that you've read everything up to there, threads included, because the engine has no way to say "only the room". achat doesn't go by that for threads. Other apps, such as Element, may then show replies as read that you haven't seen.

**Going back** from a thread or a panel has to close it, also when someone came in through a link. The browser doesn't say where back leads, so each entry in its history remembers that (`routeBefore`). The address changes only a moment later, so `leave.ts` goes back once until then, however often it's asked. To replace an address, use `goInstead`, which keeps it, and the older place too.

**What moves by itself holds still during a tap** (`useStill`). A browser gives a tap to what's under the finger when it lifts: if the rows of a list change places in between, it opens the wrong one, or nothing. It covers a conversation, the room list, the one for choosing where something goes, the shell's notices about syncing, recovery and new versions, and the sections of Settings that appear or change once something is known. In a conversation, what comes during a tap shows right after it, and counts as read no sooner. It still moves when something in it grows by itself, such as a preview that has loaded. Browsers can scroll along when something grows above, but not at the top of a page. Other notices still move the room list when they appear.

## Notifications

1. The app subscribes to Web Push and registers a pusher on the homeserver (`src/features/messagePush.ts`). The subscription travels in the pusher's own `data`.
2. For each new message, the homeserver calls the gateway (`worker/matrixPush.ts`) with who wrote, in which room, and the message as the homeserver has it: readable in an unencrypted room, encrypted in others. The gateway takes the parts that a notification needs, encrypts them for the device and hands them to its push service. What doesn't fit in a push goes without its content, and then the notification says only that something new came. That can be an encrypted video call between two people, whose invitation is long.
3. The service worker (`public/sw.js`) reads an encrypted message with a key already on the device (`public/sw/decrypt.js`), and shows who wrote what (`public/sw/words.js`) under the room's name, with up to five messages before it, as far as there's room. In a direct chat it doesn't repeat the name that is already the title, unless a third person's message is shown too. To show all this, the app keeps on the device each room's name, the other person in a direct chat, whether the room is encrypted, and what the person chose to show. Signing out empties it. It's in a small database that page and service worker share (`public/sw/kept.js` says why it isn't the browser's cache), and so are the notes about notifications. After going back to a version from before that, achat writes to the cache again. What an extension wants of a room then counts only once it has spoken again, and signing out there leaves names, pictures and notes in the database until a page of a newer version starts with nobody signed in, or with somebody else who has notifications on. Locks and windows aren't shared between an iPad's two sets of processes either.

A phone shows a notification's text as it is, without bold names, so where a line begins says who wrote it (`public/sw/words.js`): a name stands at the margin, once for several messages in a row, and everything else that people wrote is indented. Each line of a quotation begins with a quotation mark. Line breaks stay, and the marks of Markdown go. Android shows ten lines of a notification that's opened up, however many letters a line holds, and cuts the rest off at the end without a sign (read in the source of version 16, as is what follows). So achat counts about 40 letters as a line. The newest message gets all the room it needs, then those before it, and what's cut ends between two words with “…”. One empty line between paragraphs stays while everything fits, and then there's one between messages, too. Android takes away spaces at both ends of a line, and empty lines. That's why the indentation and the empty lines have a character in them that has no width and that Android keeps. While a notification is folded, Android puts everything in one line.

The homeserver gives pictures only to who is signed in, and the service worker uses the login only for keys ([decision 25](decisions/0025-fetching-keys-while-closed.md)) and for files that are still on their way ([decision 30](decisions/0030-the-message-first.md)). So the app leaves a small finished picture of each room on the device, of the 500 newest at most, and of 30 on iPhones and iPads (`src/features/notificationPictures.ts`), beside the rooms' names. Signing out deletes both.

The title says how many messages are in the notification, from two on: those that the homeserver announced and that nobody has read. On Android, where all of the text can be seen once the notification is opened up, it says so only if there isn't room for all messages. Others show a few lines. The service worker counts them. While achat is open, the app notes beside each room's name how many are unread, and which messages that includes (`src/features/notificationCounts.ts`), because a push can come before or after achat hears of its message. So the service worker can leave out what was read on another device (`countAgain`). While achat is closed, nothing tells the phone what was read elsewhere, so the number can be too high until it's opened. Safari would show a changed notification as a new one, so there the number stays until all is read.

"You were mentioned" stands above the messages while one of them says so by id (`m.mentions`), which an answer to somebody does, too. Not in a chat with one person, where that says nothing, and not for a mention of everyone: only the server knows who may do that. The app keeps this person's own id on the device for it.

Several quick messages in one conversation, its threads included, make one sound: for a minute after it, others only show. Once all of the conversation's notifications are gone, because someone read or dismissed them, the next one sounds again. An extension's wish for silence comes first, and a notification that made no sound quiets nothing. All invitations together count as one conversation for that, because a bridge can send dozens at once. With “Only that something came” the push doesn't say that it's one, so then each makes its own.

Each thread has a notification of its own, beside the one for what's said in the room itself. The app takes each down once that has been read, on this device or another (`clearReadNotifications`). achat's own numbers aren't enough for that. Right after a start the engine learns of what's new in threads one message at a time, and it counts what's new in a room by what it has loaded, so both begin too low, on a slow connection for seconds. "Nothing known" then looks like "nothing new", and what was taken down doesn't come back. So one about messages goes only if its last few were read for certain: by the server's word on how far somebody has read there, or because it was read here (`notifications.areRead`, `src/chat/provenRead.ts`). While that isn't proven it stays, and achat looks again, after a second and then less and less often. What it doesn't know of a message it asks the server, beside that. Only reactions go by achat's list, and in the background only those that it knew.

**Taking one down is up to the service worker** (`public/sw/onScreen.js`), also when the page wants it (`closeNotifications` in `src/features/pushSubscription.ts`). It shows and takes down one after the other, so that nothing is shown again just when it was read. The page closes them itself only if the service worker doesn't answer. On Android, Chrome (read in the source of version 159) keeps the data of a notification apart from what's on the screen, and a tap on one without its data does nothing: Chrome finds nothing in its database and doesn't wake the service worker. `close` can leave one like that behind in two ways:

- **It overtakes the showing.** `showNotification` answers as soon as the data is noted. Only then does Chrome check the text for spam and hand the notification to the installed app. `close` deletes the data at once and is there first. On a phone, one came back 0.13 seconds after it was closed, and stayed.
- **It's from before Chrome was started anew.** Chrome takes only those off the screen that it has shown, or that were tapped, since then. Of others it deletes just the data.

So on Android the service worker closes at once only what has surely arrived and what Chrome still knows: what it has shown itself at least three seconds ago, what was tapped, and what was shown while a page was open that's still open, because a page doesn't outlive Chrome. In the place of others it first shows one that says only "achat", without a sound, and closes that three seconds later. Three seconds is a guess with room to spare, because nothing says when a notification has arrived. A page can't find one that has lost its data already: it goes when somebody swipes it away, or when the next message in that chat takes its place. Not covered: swiping one away just while it's being shown again, and a browser on Android that calls itself one on a computer ("Desktop site").

**While achat is on the screen**, Chromium shows no notification for a message, because it asks for none then (`push_messaging_notification_manager.cc`, the same on Android and computers). Its word that a window is visible isn't enough for that, as after a tap (below): the page has a second to say that it has drawn something, or the notification comes. So somebody who looks at an achat that's very busy just then can get one, too. An older page, or one that's still starting, can't say that, and there the browser's word counts. Safari asks for one with every push, and takes the subscription away otherwise, so there it's shown and taken down again. Newer versions refuse that for the first 30 seconds (`Notification.cpp` in WebKit), and then it stays until achat next takes down what's read. Safari also keeps several with the same tag ([WebKit bug 258922](https://bugs.webkit.org/show_bug.cgi?id=258922)), so taking down means all of them.

"Reply" in a notification opens achat with the cursor in the text box of that room or thread (`writeHref` in `src/app/route.ts`). It can't send anything itself: encrypting takes the engine, which only the page has. iPhones and iPads show no buttons in a web app's notifications, so nothing depends on it.

**What a tap does** (`public/sw/tap.js`). It brings up the window that's there, or opens one. Browsers don't say reliably whether that worked: Chrome on Android calls a window visible as soon as it's asked to bring it up. So the notification goes only once the page has told the service worker that it has drawn something, and shows the conversation that the tap was for (`src/app/taps.ts`). If it shows another one, it goes there. An older page, or one that's still starting, can't say that, and there the browser's word counts. If a window doesn't come up, this device opens a new one instead, with the same tap or the next. After ten minutes it tries the old one again, and if that still doesn't come up, ever more rarely, because each try can cost a tap. The new window takes over from the one before ([one tab at a time](#security-boundaries)) without asking, because somebody tapped to see achat (`src/app/openedByTap.ts`). What the last 20 taps led to is kept on the device, without the conversation, and Settings shows it while notifications are on. Turning them off or signing out deletes it.

**On iPhones and iPads the system opens the conversation itself.** If achat was opened from its icon and not by a tap, iOS often never tells the service worker about a tap ([WebKit bug 268797](https://bugs.webkit.org/show_bug.cgi?id=268797)). So there each notification carries the address it leads to (`navigate`, from iOS 18.4 on). The app tells the service worker that it's on such a device (`opensAddress` in `/show`). Only what's after the `#` changes, so an open achat doesn't start anew. Safari does start a page anew that's sent to exactly where it is, so the address of a thread has the new message in it, and leads on. `tap.js` plays no part then, and Settings gets no notes of taps. With an address, a tap never reaches the service worker. So it can also do less than before: of other apps, some people report that after a while in the background, a tap only brings them up where they were, and nothing tells them of it. What the system does was read, not tried on an iPad.

**Reactions to your messages** notify too, if whoever reacts uses achat ([decision 24](decisions/0024-reactions-that-notify.md)). Each message has one notification, with all who reacted. A tap leads to the message. The service worker looks it up in what the engine has kept on this device (`keptMessage` in `public/sw/decrypt.js`), only reading, and only if it's your own. It's taken down once the reaction was seen or taken back, or the room is opened here. For one in a thread, nothing says that it was seen on another device.

People choose in Settings what notifications show. With "Only that something came", the homeserver leaves everything out but the ids and the count (`event_id_only`). Then nobody can tell the threads apart, so the room has one notification, until all of it is read. "Only who and where" is up to the service worker.

| | Learns |
|---|---|
| Homeserver | The device's push address, on top of what it already knew |
| Our gateway | The push address, your Matrix user id, room id, event id and unread count, while passing them on. Unless you chose "Only that something came", also who wrote, the room's name, which thread it's in, and the message, which it can't read if it's encrypted. Of a reaction to your message, also the emoji and the message's id. Which thread it's in is never encrypted, because the homeserver counts unread messages by thread. It stores nothing and doesn't use the user id; Sable's core includes it |
| Google, Apple or Mozilla | That this device got something from achat, when, and how big. The content is encrypted |

**Reading an encrypted message** happens without the engine: two of them would damage the key store, and starting one takes too long. `decrypt.js` looks up one key in the engine's database, only reading, and decrypts with the browser's own cryptography. It knows the layout of that database, so a new version of the engine can break it. Then notifications say only who and where, and the browser scenario `notifications` fails.

- **A key that isn't here yet** is one that was made while achat was closed. By default a sender makes a new one after 100 messages or a week. The service worker then gets it from the homeserver itself (`public/sw/fetchKey.js`), reads the message, and stores nothing: the engine still gets every key later. For that it uses the login, and renews it (`public/sw/login.js`). While an achat is open, it does so only after three seconds without the key, because that achat may be asleep. Both get the login from the same place on the device. [Decision 25](decisions/0025-fetching-keys-while-closed.md) has how that's safe, and how to switch it off for everyone. Besides that, it uses the login only to deliver files that are still on their way ([decision 30](decisions/0030-the-message-first.md)).
- The text shows if there's a key for this room that opens it, whoever that key is from, as with a bridge, whose bot encrypts for others. Who wrote it, the homeserver says. In Settings somebody can choose to see only what's certain: then the key has to be from the sender's own device, so for a while after signing in there may be no text ([decision 25](decisions/0025-fetching-keys-while-closed.md#whose-key-it-is)). There's never one for an unencrypted message in an encrypted room.
- A name is what the homeserver says it is. Unlike achat, a notification doesn't tell apart two people who use the same one.
- It waits a second at most, because every push must show a notification. If the text can be read later, because the key was fetched or an open achat got it, it takes the place of "New message" without a sound. Safari would show a changed notification as a new one. So there it waits up to two seconds longer for a key that's being fetched, and leaves it at that. A push is over as soon as its notification is there, because the browser delivers the next one only then.

**Why a text was missing** is noted on the device (`public/sw/texts.js`), for the last 20 notifications that came without one: the reason, how long it took, which windows of achat there were, what became of fetching the key, and whether the text could be read a little later. Beside them stands how many encrypted messages did come with their text. Nothing says which conversation or person it was, and nothing is sent. Times are shown and copied to the minute. Settings shows the list while notifications are on, with a button to copy it. Turning them off or signing out deletes it. `public/sw/notes.js` is what this shares with the notes about taps. An empty list can also mean that an older service worker was at work, or that nothing can be kept. So below each list, Settings says since when this one is here (unknown after signing out), and whether it can write now (`src/features/notesKeeper.ts`). An old one can stay long: the browser looks for a newer one once, about a second after a page loads, and not again if that fails, also not through `register`. That one then waits until the old one has nothing left to do, reloading or not (both played in WebKit and Chromium, December 2026). WebKit doesn't look after a push either (read in its source).

Every push is sent as urgent, whatever priority the homeserver gives it: Synapse gives ordinary messages in unencrypted groups a low one, and Android may keep anything less than urgent until the phone wakes up.

On Android that isn't enough. Chrome (read in the source of version 160) passes each push to its service worker through a scheduled job. While the phone lies unused (Doze), Android runs those only now and then, except for apps free of battery optimization. So a notification can wait for an hour or more, or until someone picks up the phone, unless Chrome's battery use is set to "Unrestricted" in Android's settings. As far as we know, a web app can't change that or find out.

A browser gives an app one subscription, so everything that sends notifications shares it through `src/features/pushSubscription.ts`. When the push service reports a subscription dead, the gateway tells the homeserver to forget it, and the app notices at its next start and gets a new one.

**When notifications can't be turned on** (`src/features/pushTrouble.ts`), achat says what may help, and shows the browser's own words and how long it took small below, for whoever is asked for help. Chromium on Android gets the address from Google Play services, and says "push service error" whether they're missing, blocked by a network, a VPN or a private DNS, or only failing for a moment. A page can't find out which. If it fails quickly, achat tries once more by itself. On computers, Brave has Google's push service off until somebody turns it on in its settings and restarts it. Brave on Android has no such setting (read in the source of Chromium and Brave, December 2026).

**One's own extensions can change how those of a room look** (`src/features/notificationLooks.ts`). They're asked while achat is open, and what they say is kept beside the room's name. The service worker runs none of their code. Each value counts by itself: one that's no use is left out, only what should be shown counts as nothing then. What each extension says is kept by itself: while one that's on can't be asked, because achat is just starting or it's broken, what it said last stays, and that of one that's switched off goes. An extension can only have it say less than the person chose, and never who wrote what in other words: with another name in the title, the text always says who wrote. What the homeserver and the gateway get stays the same. A change counts on each device once achat has been open there.

### Reminders

A reminder is an entry in an encrypted list in the account's data (`src/chat/reminders.ts`), with the beginning of the message and, for a photo, a tiny picture (`src/chat/reminderPictures.ts`). A device with notifications on also asks our Worker to wake it (`src/features/reminderPush.ts`, `worker/reminders.ts`). One with notifications off tells the Worker of changes for the sake of the others, and any device tells it which others were signed out. [Decision 11](decisions/0011-reminders.md) has the reasons.

The notification says who wrote the message and how it begins. For that, the page leaves both readable on the device, in the database that notifications go by (`rememberReminders`). The service worker looks at the person's choice again before it shows them, and in the engine's database whether the message was deleted (`wasDeleted` in `public/sw/decrypt.js`). When they're kept, and until when, is in [decision 11](decisions/0011-reminders.md#what-the-notification-says).

| | Learns |
|---|---|
| Homeserver | That there is such a list, about how long it is, and when it changes |
| Our Worker | The push address of each device with notifications on, which of them belong to one person, and when reminders are due. It stores the times until they're sent or removed, and the addresses until notifications are turned off, the device is signed out, or the subscription dies. A device with notifications off calls it too, if another has them on; nothing of that device is stored |
| Google, Apple or Mozilla | The same as for a message |

## Installing achat

Where the browser allows it (Chrome, Edge and others with `beforeinstallprompt`), a line above the room list and a section of Settings bring up the browser's own question (`src/features/installOffer.ts`). An iPhone or iPad has no such event, so the line says how it's done by hand, and it's the only one there that does. There the app on the home screen also has storage of its own, apart from the browser's, so the sign-in screen says that the home screen comes first. Not to somebody whom the server signed out, because their keys are in that browser. The line waits until the question about notifications is answered, and stays away after any answer. The pictures in the browser's question come from `scripts/manifest-pictures.mjs`, with invented people.

## Sharing into achat

On Android, an installed achat is in the share sheet of other apps (`share_target` in `public/manifest.webmanifest`). It takes text, links and any files. Apple doesn't let web apps do this.

1. The browser posts what was shared to `/share`. The service worker answers that itself and keeps it in the browser's cache storage, so our host doesn't see it. Only a browser that lost the service worker, for example with the site's data, would send it there, where nothing keeps it.
2. achat opens at the screen `share`, which asks for the conversation. If that has to wait, for example for signing in, a notice above the room list leads back to it.
3. Picking one puts the text in its text box, or the files in the dialog for sending files, where a photo's place is asked about as always. Then it's gone from the cache. Signing out deletes it too. What's shared while nobody is signed in waits for whoever signs in next.

Picking doesn't send, for two reasons: the wrong conversation is one slip away, and any website can post to `/share`.

A share opens achat anew. What was half written is still there afterwards ([decision 12](decisions/0012-keeping-what-isnt-sent.md)). Only the newest share waits.

## Without a connection

achat opens, and shows what's on the device: messages, photos that were seen, and search. What's written goes out later, if achat is open by then. Files can't be sent, but stay in their dialog.

- **Opening.** The service worker opens the last version that's complete on the device. A new one takes its place only with every part that a start needs, which the page names (`startParts` in `vite.config.ts`, `keepWhole` in `public/sw.js`). On the very first visit the service worker isn't there yet when achat is loaded, so achat tells it once it runs. Then it also deletes what only older versions used (`settle`). If the version that runs has another engine than the one that's kept, that one goes first: its engine might not get along with what the new one has stored. Until the new version is kept, achat then doesn't open without a connection. What's loaded only when somebody needs it, such as the emoji, works without a connection only if that has happened with this version.
- **Saying so.** A line over the app says when there has been no connection for five seconds, by the word of the browser and the engine (`src/app/connection.ts`). When syncing fails although the browser has a connection, there's another line instead, after five seconds too (see "When syncing fails again and again").

## Searching messages

The engine keeps an index of message text on the device, because no server can search encrypted messages.

- **Where it is.** A SQLite file in the browser's private file storage for this site (OPFS, folder `.opfs-sahpool`), not in IndexedDB with the rest. A second WebAssembly module in a worker of its own holds it (`src/engine/searchWorker.ts`). Like the message store, it isn't encrypted.
- **Signing out deletes it** (`deleteSearchIndex`), and so does erasing after a forced sign-out. If something still has it open, that goes on in a new page, as with the databases (see "Erasing goes on until it's done").
- **How it fills.** While the app is open and nothing else is going on, the engine slowly fetches older messages room by room and decrypts them, up to a limit. In a test, the oldest of 300 messages could be found after 33 seconds. New messages are added as they arrive. Until it's done, the interface says that some may be missing.
- **What matches.** Messages with every word, the newest first. Only if there are none, also those where the last word is just begun or misspelled, the best first (`src/chat/search.ts`).
- **What a result shows.** The part of the message with most of the words, near its start, so that two lines of a narrow list show them (`src/features/searchHighlight.ts`). The name of a chat stands once over results that follow each other. Opening one ends the search where the list stays beside the chat, and on a phone the results are still there on the way back.
- **What its sender hid.** A photo or video that somebody hid is called "Hidden photo" or "Hidden video", not by its name. The engine doesn't say so with a result, but its list of photos does, from the same index. In a room without encryption the server can find one that the index doesn't have yet, and then its name shows. **Words behind a spoiler show**, because the index has only plain text ([#508](https://github.com/Stvad/achat/issues/508)). achat could ask the server for each message it found, but that would tell the server what a search finds, and without a connection no words could be shown at all.
- **What the server sees.** A single word searched for in one unencrypted room, because the engine lets the server do those. Never the text for an encrypted room or for all rooms.
- **If its worker doesn't load**, the app goes on without search and tries again, waiting longer each time.
- A result doesn't say whether its message was encrypted. The conversation it opens does.
- Where the browser has no such storage, as in some private windows, or a frozen tab still has the files open, the index is only in memory: search works, and starts from nothing each time the app opens.
- The index starts with the app, not with the first search. The engine reads how far it got soon after starting, and without the index would fetch all history again. Opening the app didn't get measurably slower.

## Photos, files and links of a chat

`chat.shared` (`src/chat/shared.ts`) lists them for one room, the newest first. The engine reads them from the messages it has stored, so that needs no connection, and what's further back arrives while it fills the index for the search.

- **It doesn't say whether a message was encrypted.** So nothing on the page (`src/features/shared/`) can be used without passing a place that does: files and links lead to their message, and a photo is looked up (`shared.trustIssue`) once it's opened large, and can't be saved before that's done. That asks the server for the one message, and offline it says that it couldn't check. The server could answer with any other message, so the answer counts only if it has the same file by the same person. Looking up all of them would be a request for each.
- Voice messages are left out by their usual name, because the engine calls them files like any other sound.
- Links to people and rooms (matrix.to) are left out: every mention has one.

## Security boundaries

- **Its own origin.** Browsers isolate storage by origin, so anything served from the same one could read the keys. Nothing else may be hosted beside achat, previews included.
- **Content-Security-Policy** (`public/_headers`). Scripts only from this origin; network access only to matrix.org. Supporting another homeserver means adding it there and to `src/engine/servers.ts`, which is what the sign-in screen offers. A test holds the two together. Only on `localhost` can any server be typed, for the tests, which serve the build with a rule of their own.
- **Files** are never shown with a sender-chosen type that can run script (`safeMimeType`).
- **The recovery key** is held in memory only while an unlock runs or asks about the backup, or while a new one is on the screen. It goes to the clipboard, a file or the password manager only on a tap. `localStorage` notes that one was made and nobody has shown yet that they saved it, never the key.
- **An account's keys are never replaced by setting up** ([decision 14](decisions/0014-recovery-keys.md)). Entering the recovery key doesn't replace the backup either, without asking. `src/engine/recovery.ts` is the only place that makes any. For this it asks the server directly, with the engine's token.
- **One tab at a time** (`src/engine/soleTab.ts`). Refresh tokens work once, so two running clients would sign the device out, and both would write to one encryption store. A tab asks the one that has the engine to hand over, and takes its place unasked only if it's silent for 7 seconds, or still hasn't handed over after 30. A frozen tab is silent, and so is one with an open `confirm`, whose worker goes on. So the workers have a lock of their own: a new engine ends the one before, whatever its page is doing. While achat is closed, the service worker can renew the login ([decision 25](decisions/0025-fetching-keys-while-closed.md)). A new engine starts all the same, and waits for that only once it has to renew the login itself, nine seconds at most.
- **The push Worker** sends only to the push services of Google, Apple and Mozilla (`parseTarget`), so it can't be used to make requests elsewhere. Another site can't make changes to the delivery test or reminders through someone's browser. Anyone may call the Matrix gateway, as the protocol requires, but without a device's subscription that does nothing.
- **Trust labels** sit in the shell's message row, outside the replaceable renderer, so a customization can't hide that a message wasn't encrypted or its sender can't be confirmed. Messages whose keys came from the server backup get only a small shield that explains itself when tapped, because that's true of all history on a new device. It matters because a dishonest homeserver could add keys to the backup and forge old messages.
- **A chat that isn't encrypted** says so with its name, wherever people write in it (`src/app/NotEncrypted.tsx`). One that is says nothing there, so a new place that covers the header needs the warning, too, and while it isn't known, it says that.
- **Extensions of rooms run in the page** and can reach what achat can, keys included. Only what they contribute, and the chat they're given, is limited to their room. So they're for code by people you trust, and the page says so before it's turned on, with all of the code, hidden characters made visible. In a room that isn't encrypted, the server could offer other code, but only what someone turned on runs. Code that ran stays in the page until achat is loaded again, so nobody signs in on such a page. That can't hold against code that means harm: once turned on, it could change what achat keeps on the device.
- **A list of a room's members isn't older than what a sync has said** (`src/engine/memberList.ts`). The engine asks for all of them when a room is opened, and takes the answer for the newest there is. If a sync said meanwhile that somebody came or went, or left something out, achat asks again. A sync that comes while the engine is taking the list in, a moment, can still be undone.
- **A login is saved until it's on disk** (`src/engine/savedSession.ts`). Safari's storage now and then fails or never answers. After 10 seconds the engine is told that its login isn't saved, so that it can go on, but the worker goes on trying until it works or there's a newer one. Stopping the engine waits for that, up to 20 seconds.
- **Erasing goes on until it's done** (`src/engine/device.ts`). What shows while achat is closed, notifications and reminders, goes first, beside the request to the server. A database can't be deleted while something has it open, such as an engine that is slow to end. achat then reloads itself and erases the rest before it starts an engine. A note in `localStorage` says so, from the moment someone signs out until all of it is gone. Only the tab that has the engine writes one, and each is different. A tab erases only while its own note is there, because one that was frozen meanwhile could otherwise erase a new login, or take away the note of a later erasing. In Safari the process that keeps the databases also keeps the note, and passes on the messages by which React draws. If it ends over the erasing, the note can be lost and the page never changes again. So a tab that still has its place writes the note anew, and a page that can't draw any more is loaded again.
- **A forced sign-out erases nothing by itself.** The device may hold the only copy of some keys, so the person chooses. Signing in again as the same person keeps them. The engine does throw away the login itself, so even a server's mistake means signing in again. The cost: signing a lost phone out remotely doesn't wipe it. Reminders go on ringing there until achat is opened on another of the person's devices.

- **Other devices are never signed out by achat itself.** It leads to the server's own page, for a chosen device only while this one has the account's keys ([decision 17](decisions/0017-your-devices.md)).
- **The end of a comparison of emoji waits for the confirmation before it** (`src/engine/verificationOrder.ts`), because the engine would send them in any order, and the other device then hangs ([decision 17](decisions/0017-your-devices.md)).
- **No answer about keys is older than the keys this device made** (`src/engine/newIdentity.ts`). The engine deletes its private signing keys when the server names other public ones, also if that answer is from before it made them. The new recovery key would then open nothing. So achat asks the server again if new keys were uploaded since the engine asked.
- **A device with the account's keys never accepts a request to compare emoji.** Whoever is verified gets the keys, and the engine doesn't say which device asks. So it only starts a comparison itself, with one picked from the list (`src/chat/verification.ts`).
- **Only the engine's word makes someone look verified** (`src/chat/identities.ts`), never a finished comparison or anything a server sends. Names lose characters that look like the sign where one can stand beside them. When a verified person's identity changes, the text box makes way for a question. The engine itself would go on sending, so `guardSending.ts` looks right before each thing that goes out ([decision 21](decisions/0021-verifying-people.md)).
- **Locations** are links to Google Maps, never pictures of a map, so Google learns of one only when someone opens it ([decision 10](decisions/0010-locations.md)). Only achat's own page may ask the browser where the device is (`Permissions-Policy`), and it does so only while the sheet for sending a location is open.
- **Formatted text** arrives as HTML that the sender wrote. `src/features/text/Formatted.tsx` reads it as data and rebuilds it from a list of known elements. A link says where it goes if its words, with all up to the next spaces, name another address.
- **A name that two people in a room share** is shown with the Matrix id, because anyone can take any name.

The session token, the encryption keys, decrypted messages, recently opened files and what isn't sent yet sit in browser storage unencrypted, as in other web clients. Whoever has the unlocked device has the messages.

## When syncing fails again and again

While the server can be reached, the engine repeats a failed sync at once, about 100 times a second, even if the server said to wait. So its worker's requests go through `src/engine/syncBrake.ts`. Asking again from the same position, right after an answer, means that the last answer didn't help. Each time it has to wait longer, up to 15 seconds. When the device has a connection again, it asks at once. Chromium says so only to the page, which passes it on to the worker.

- **The server answered, and the engine fails over it again and again:** it lost track of something it has stored. (If it can use the answers and only the position stays, the server needs a moment, and it just asks less and less often.) The app starts a fresh engine, as reloading the page would. That happens at most every ten minutes, and never while someone records, sends or uploads something, is signing out, has a new recovery key on the screen, or is being asked about their backup.
- **Whatever the reason,** a line over the app says that new messages aren't arriving, until they do. It goes by one number (`src/engine/arrival.ts`): how long there was no answer about rooms that the engine could use, while the device was awake. It's said after 30 seconds when the server refuses, and after 65 when it's silent, because with no news a server holds the request for 30 itself, and a slow connection adds to that. How and how often something failed doesn't count, nor whether the server can be reached at all. Going from room to room ends the held request each time, so the server is asked not to hold the next one.

The one cause we know was [an opened thread whose first record is thrown away](https://github.com/Stvad/achat/issues/108) when a key arrives late. Our engine has a patch for that (`engine/patches/matrix-rust-sdk`), and this stays for the causes we don't know. Nothing stored was wrong for good then, and sending went on working, so without this it only looks as if nobody writes.

## What the engine does unasked

It does more than matrix-js-sdk did. What a person or server might notice:

- Inviting someone to an encrypted room sends them the keys to its earlier messages, if the room lets newcomers read those, which is the default. The app asks first.
- The server and the people in a room learn what you've read and when you're typing. Matrix has no way to say in which thread that is, so achat tells it to the others' devices apart (`src/chat/typing.ts`), not encrypted, like the thread of each message. The servers keep that until each device has got it. In other apps it shows as typing in the room. Both are on by default, as in other messengers, and each has a switch in Settings, under "What others see". The choices are kept on the device, so another device has its own. With reading turned off, the server still learns it, for your other devices.
- Reactions, and which message one answers, are not encrypted. The server can read them, and could change what a reply points at. So a quote shows its original's own warning, and nothing until that's known.
- Every sync says you're online, for as long as the app runs. Synapse ignores that in the sync that achat uses, so other apps may not show you as online. Where a server shows such things, they can still show when you last read, typed or wrote. The engine would also ask the older sync every 20 seconds or so who's online. achat answers that itself (`src/engine/onlineAsks.ts`), because the server would delete keys for it that the engine hasn't stored yet.
- Unlocking with the recovery key adds an encrypted `dev.zirco.msc4483.account_data.key` to the account, which protects Sable's own settings.
- It knows the addresses of some services, for link previews, GIFs and widgets. achat uses none of them, and the Content-Security-Policy blocks them.

Our patches turn three things off: deleting a backup that the recovery key doesn’t open (decision 14), creating encryption keys and a backup for an account that has none (nobody would know the only key was on this device; achat does it when the person asks), and adding a "dehydrated" device to the account that receives keys while you're offline.
