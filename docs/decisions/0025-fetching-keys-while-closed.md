# 25. Getting keys while achat is closed

2026-12-28. **Built, and on for everybody.** It touches the login. [#24](https://github.com/Stvad/achat/issues/24) has what was measured before.

A message can come with a key that this device doesn't have yet. While achat is closed, nothing fetched it, so the notification said only "New message". Now the service worker gets it.

## Only looking (`public/sw/fetchKey.js`)

- Keys come in messages from device to device, which wait on the homeserver. It deletes them only up to the position that it's asked from. So the service worker asks **from the position that the engine has stored**, gets what the engine will get later, and decrypts it in memory. It writes nothing to the engine's databases, and holds none of them open while it waits for the server.
- That position has to be of the same login that it asks with: the store is the one that the login names, and the account in it must be the same. Otherwise it doesn't ask at all.
- The text shows if there's a key for this message and this room that opens it, whoever that is from ([below](#whose-key-it-is)). Somebody can choose to see only what's certain. Then it shows only where achat would show it without a warning, by the engine's own rule for a new key: the sender's identity has signed the device that it came from, and if the person here verified the sender, that still holds. That goes by what this device last knew. Whatever changed since achat was closed, it doesn't know yet.
- What the server answered is kept in memory for the messages that follow, which mostly have the same key. That ends once the engine has stored another position, or its store is gone, as after signing out.
- One sender can't hold up the others for long: there's a limit to the time and to the steps of one search.
- **Rejected: the engine in the service worker.** Two of them would damage the key store, and nothing ends one for certain when achat opens. On a slowed-down processor it took 3 s and 160 MB, against 0.9 s and next to nothing.
- **Rejected: the key backup.** Whoever runs the homeserver could put keys there, so the text wouldn't surely be the sender's.

## Whose key it is

2026-12-30. Decided by the owner ([#846](https://github.com/Stvad/achat/issues/846)): show what can be shown, as Element does, and have a setting for who wants it stricter. Before, a text showed only if its key surely was the sender's own.

That left out all chats from a bridge. Its bot encrypts with its own device what people write elsewhere, and their accounts have no keys. It also left out messages whose key came from the backup, and those from a device that its owner hasn't confirmed.

- **By default** any key counts that was made for this room and opens the message.
- **With “Show the text only if it's certain who wrote it”** in Settings, for each device, it's as before. Chats from a bridge then say only “New message”. Chats that aren't encrypted show their text either way: who wrote it, only the homeserver ever says there.
- **Either way:** a key made for another room never counts, nor does a text for another room. What came without encryption into an encrypted room stays without its text. The choice of what notifications show, and an extension that wants less, go first.

**What the default gives up.** Who wrote a message, only the homeserver says then. It could make up a message from anybody, with a key of its own, and a notification would show it.

**What it doesn't.** Only those can do that who tell this device of the message: the homeserver, the sender's own if that's another one, and our Worker, which passes the push on. Others can send this device keys, but not put a message into a room that they aren't in, and what somebody in the room sends comes with their own name. Nor can they give out a false key in the place of a real one: a key's id is what signs it, and both readers compare that. Reasoned from the source, and tried only in parts.

Since anybody's keys count, anybody could send some that take long to look through. So the sender's own come first, and each account can use up only its own share of the time.

The choice is a new field in what achat leaves for the service worker. An achat from before it, open at the same time or after going back a version, leaves it out, and then the default counts again until somebody chooses anew.

**Rejected: a rule for one's own bridge**, whose bot a person confirms once. It was built, and showed no more than this does. Verifying the bot, or [MSC4350](https://github.com/matrix-org/matrix-spec-proposals/pull/4350) once bridges have it, could make bridged chats certain later.

## The login: one keeper (`public/sw/login.js`)

2026-12-29. An access token lasts five minutes by default, so it usually has to be renewed, and a refresh token works once. If two parts of achat use the same one, the device can be signed out. No keys are lost by that, but it must not happen. What the login server of matrix.org does was read in its source (`scripts/browser/authServer.mjs` has it): a used refresh token is taken again as long as nobody has used what it was exchanged for.

**What's on the device is the login.** Whoever needs a newer one than they had gets it from the keeper: the service worker for a notification, and the engine, which believes that it renews its login itself (`src/engine/renewals.ts`). Both run the same code. Is the login on the device newer than theirs? Then that. Otherwise it's renewed, saved, and only then handed over. A newer one that has nearly run out is renewed first, too, because the engine would take it for a failure and wait, longer each time. So the device also knows since when and for how long a login lasts.

So achat that a phone has put to sleep can wake up with an old login and lose nothing: the server refuses its access token, it asks, and gets the newest from the device. The engine takes that as the answer to its own request. It reads only the two tokens from it, and nothing else about it changes (read in its source, and tried with the real engine in Chromium and WebKit).

- **Nothing is used that isn't saved.** If saving fails, the new login is given up, and the server takes the same refresh token again.
- **Saving has a condition**: only over the login that was renewed, in one step. Whoever is too late takes what's there. The lock `achat-login` lets only one at a time renew, but that only saves requests. If a page that has it was put to sleep, the next one takes it away after nine seconds.
- **What the engine saves besides leaves the tokens alone** (`src/engine/savedSession.ts`). It brings its own only right after signing in.
- **The one before is kept beside it.** A renewal can reach the server late, because it was given up or the browser ended its worker. It then ends the login that came after it, as long as nobody has used that, and the one before works again.
- **It takes two refusals to count as signed out**: of the newest and of the one before, each with the server's own word for it (`invalid_grant`). Everything else, such as storage or locks that don't answer, or a server that's busy, is a failure, after which the engine asks again.
- **Only for the same person on the same device.** The engine counts its accounts from one again after signing out, so the account's number alone says nothing.

**An achat from before this** has its login in memory, and saves that over any other. It lacks the lock `achat-keeps-login`, which counts only from whoever has the engine's place: a page of this version that lost its place while it slept still has it. Beside such an achat nobody else renews the login, and one that was renewed while it opened isn't used. An even older one leaves nothing beside the newest, and couldn't save itself from a renewal that comes late. So the service worker doesn't renew what such a one saved last. On an iPad, a push can come to a second set of processes, which don't see the locks of an open achat. So there the service worker also goes by what's on the device: only this version notes when a login came, and one without that it doesn't renew. That a login is saved only over the one that was renewed holds there, too: two WebKit browsers on one profile made 901 such steps at once, and none got over another (December 2026). **Going back a version** is the same: what's on the device looks as before.

**What's left.** An older version can still be signed out in one case: it's opened just while the service worker's own renewal is on its way. That comes down to a fraction of a second. On an iPad it's longer: from its start until it has renewed the login itself, because until then what's on the device is still this version's. That can be hours if it falls asleep before. So before going back a version, [switch this off](#switching-it-off), and see that it's also off in what goes live then: the older versions say `true`. A login server that never takes a used refresh token again would sign a device out whenever an answer is lost. matrix.org's isn't like that, and achat allows no other. Being signed out loses no keys: signing in again brings them back. If the storage doesn't work at all, achat can't renew its login, and nothing new arrives until it does. Before, it went on with a login that nobody else knew.

**Rejected before this:**
- **Each with a login of their own** ([pull request 781](https://github.com/Stvad/achat/pull/781)). Both saved and compared, and reviews found four ways to lose the login. They're fixed cases in `scripts/login-orders.fuzz.test.mjs` now, which also tries any order.
- **Only reading beside an open achat** (29 December, for a day). That helped for five minutes at most after achat fell asleep.
- **achat ends its engine in the background.** Each return would have been a new start, and a tap on a notification would have taken two to three seconds.
- **Only the service worker renews.** Then achat would depend on one that the browser can end at any moment.

## Switching it off

`public/sw/fetching.json` says `{"on": true}`. The service worker reads it each time before it uses the login to get a key, never from a cache, and does nothing if it says anything else or can't be read. With `false` there and a deploy, it's off on all phones from the next message on, also where achat isn't opened. A new service worker alone could take a day to reach a phone. It costs one small request to our own host, which can see from it that a phone is getting a key. Our Worker passes that phone's push on anyway.

## Not holding up other notifications

Browsers deliver a push only once the one before is over. So the push ends as soon as "New message" is there, and getting the key goes on after that. The service worker stays awake for it by a message to itself. In Safari, where the text can't follow later, a notification waits for its text, and all messages of a minute share two seconds for that. After the server or the connection failed, nobody asks again for ten seconds, or for as long as the server says. Then those that still have time try again, except in Safari.

## Limits

The text can come up to 25 seconds after the notification. If its sender has deleted the message in that time, the text appears all the same. Asking the server about that would take another request with the login for each message.

It stays at "New message" for the first key between two devices that never exchanged one, or that have begun a new secure connection between them (opening it takes the engine's own one-time keys), if more than 100 messages between devices wait on the server (the next ones could only be had by deleting these), and if the key comes after the message. If achat fell asleep in the middle of writing its keys or its login, nobody else can read them until it wakes up, and a notification that needs them stays without its text. Settings → "Notifications without the text" says which it was.
