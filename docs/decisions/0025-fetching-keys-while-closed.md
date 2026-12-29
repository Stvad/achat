# 25. Getting keys while achat is closed

2026-12-28. **Built, and waits for the owner's agreement**, because it touches the login. [#24](https://github.com/Stvad/achat/issues/24) has what was measured before.

A message can come with a key that this device doesn't have yet. While achat is closed, nothing fetched it, so the notification said only "New message". Now the service worker gets it.

## Only looking (`public/sw/fetchKey.js`)

- Keys come in messages from device to device, which wait on the homeserver. It deletes them only up to the position that it's asked from. So the service worker asks **from the position that the engine has stored**, gets what the engine will get later, and decrypts it in memory. It writes nothing to the engine's databases, and holds none of them open while it waits for the server.
- That position has to be of the same login that it asks with: the store is the one that the login names, and the account in it must be the same. Otherwise it doesn't ask at all.
- The text shows only where achat would show it without a warning, by the engine's own rule for a new key: the sender's identity has signed the device that it came from, and if the person here verified the sender, that still holds. That goes by what this device last knew. Whatever changed since achat was closed, it doesn't know yet.
- What the server answered is kept in memory for the messages that follow, which mostly have the same key. That ends once the engine has stored another position, or its store is gone, as after signing out.
- One sender can't hold up the others for long: there's a limit to the time and to the steps of one search.
- **Rejected: the engine in the service worker.** Two of them would damage the key store, and nothing ends one for certain when achat opens. On a slowed-down processor it took 3 s and 160 MB, against 0.9 s and next to nothing.
- **Rejected: the key backup.** Whoever runs the homeserver could put keys there, so the text wouldn't surely be the sender's.

## The login (`public/sw/login.js`)

An access token lasts five minutes by default, so it usually has to be renewed, and a refresh token works once. If two parts of achat use the same one, the device can be signed out. No keys are lost by that, but it must not happen. What the login server of matrix.org does was read in its source (`scripts/browser/authServer.mjs` has it, and `scripts/login-orders.fuzz.test.mjs` tries it in any order): a used refresh token is taken again as long as nobody has used what it was exchanged for.

- **One at a time**, by a lock that the browser gives back when its owner ends. The service worker takes the lock for renewing and then looks for an engine. An engine makes itself known and then waits for that lock, for three seconds at most, because somebody waits for achat meanwhile. It loads during that wait. So one of them always sees the other.
- **Saved before it's used, and used before the lock is given back.** So an achat that opens finds a login that works. The engine's own renewals follow the first half of that, too: requests with a new login wait until it's on the device (`src/engine/renewals.ts`). Before, whoever closed achat in that moment could be signed out, also without a service worker.
- **Not used if achat has opened meanwhile**, which also covers an older achat that doesn't wait.
- **A renewal can reach the server late**, because it was given up or the browser ended the service worker with the request on its way. It then ends the login that came after it, as long as nobody has used that. But the one before works again. So it's kept on the device beside the newest. The service worker puts it back when the server refuses the newest for good. The engine's worker tries it, once (`src/engine/renewals.ts`), and leaves the one before, too, in the same step in which it saves a new login. Apart from each other, achat could be closed between the two. Once the login that it belongs to is gone, as after signing out, it's deleted in that same step. So this also helps an achat that was closed or loaded again while it renewed its login.
- **It takes two refusals to count as signed out.** The engine takes a refusal of its refresh token for the end of the login. So it hears of one only if the server refuses the one before as well. If that one can't be read, or the server doesn't answer, that's a failure, after which the engine asks again.
- **Not a login that an achat from before this change saved last.** Such an achat keeps nothing beside the newest, so a renewal that comes late could sign it out. The service worker sees that nothing is there, and leaves the login alone until this achat has renewed it once. That happens while it's open, as soon as the access token has run out.
- In any other doubt the service worker leaves the login alone, and it stays at "New message".

**What's left.** An old version can still be signed out in one case: it's opened just while the service worker's own renewal is on its way, although this achat has renewed the login before. It doesn't wait for that, and then the server can end its login. That's very rare: old versions hardly open any more once this one has run, and it comes down to a fraction of a second. Where the storage takes more than ten seconds to save a new login, or achat falls asleep while it saves, achat uses it all the same, and closing it just then can sign it out. The service worker has no part in that. A login server that never takes a used refresh token again would sign a device out whenever an answer is lost. matrix.org's isn't like that, and achat allows no other. Being signed out loses no keys: signing in again brings them back.

## While achat is open, but asleep

2026-12-29. A phone stops an achat that's in the background, and then its engine gets no keys. If it hasn't got one after three seconds, the service worker tries, too. **Beside an engine, it never renews the login and saves nothing. And it uses the access token on the device only if that engine has had an answer with it before.**

The second half matters as much as the first. The login server takes a used refresh token again only as long as nobody has used what it gave out for it. So the first use of an access token ends the login before it for good, and the engine may still have that one: the service worker can have renewed the login just before achat opened, and saved it too late for achat to read it. After its first use, using it again changes nothing on the server, whoever has which login. So the rule goes by that, and not by who did what in which order.

The engine says which one it has used with a lock that has the token's hash in its name (`src/engine/usedLogin.ts`). The browser takes that back when the engine ends. If achat fell asleep in the middle of writing its keys, nobody else can read them until it wakes up. Then the service worker gives up after 25 seconds, and that notification stays without its text (tried in Chromium and WebKit).

If there's no lock for exactly the token that's on the device, the service worker leaves the login alone. That's so beside an older achat, before the engine's first answer, after a renewal until the next answer, and with a login that isn't the engine's. In Safari it always does, because the text can't follow later there.

**On trial.** Reading and testing had found two ways to lose the login after we thought that there was none. So this is off, unless somebody turns it on for their device (Settings → Notifications, `src/features/textsWhileAsleep.tsx`). If that goes well for about a week, it's turned on for everybody, and the switch goes. While it's off, `borrowLogin` refuses a login whenever an engine is there, as before. Only the engine's lock is there for everybody, and nothing goes by it.

The switch is kept where the service worker can read it, in the browser's cache storage. An extension could turn it on there. There's no place that the service worker can read and an extension can't write: once turned on, its code runs in the page and reaches all that achat keeps on the device, the login included. So the switch gives it nothing that it doesn't have, and achat says so before one is turned on. What achat offers to extensions has no way to it.

**A closed achat can't come into the same case.** There the service worker takes a login from the device only while it has `achat-login` and nobody has `achat-engine`. A new one it uses before it gives `achat-login` back, after looking for an engine once more. One that still works it uses after that, when an engine can have come. But that engine has read the device later, and so has the same login or a newer one. `scripts/login-orders.fuzz.test.mjs` tries it: at every moment of a renewal at which achat can open, with each side fast or slow, the service worker never makes the first use of a login while an achat has an older one. Without the look after saving, that test fails.

That's as far as it goes. The login server gives an access token five minutes by default, and the engine gets a new one only when the last has run out. So when achat falls asleep, its token is good for between nothing and five more minutes. Of the messages that come one minute later, four of five can get their text this way, after two and a half minutes half, and after five minutes none.

**Who may write the login** (`achat-session`), and what each has to know before:

| Who | When | What it knows before |
|---|---|---|
| The engine's worker (`src/engine/savedSession.ts`) | Whenever the engine says so: after a renewal, at the start, on signing in or out | That it still has the lock `achat-engine`. It asks right before it writes. If the browser doesn't say within a second, it counts as a yes. |
| The service worker (`renewLogin` in `public/sw/login.js`) | After the server has refused the access token | That it has the lock `achat-login`, that nobody has `achat-engine`, and, in the same transaction, that the login there is still the one that it renewed. It asks for the engine before it renews, after that, and after saving. |
| The page (`src/engine/device.ts`), which deletes the whole database | On signing out, and on erasing this device | That somebody here has asked for it, by a note that stays until it's done. It ends the engine first, by force if that takes too long. |

**Rejected: renewing it in the engine's place** ([pull request 781](https://github.com/Stvad/achat/pull/781)). It would bring nearly all texts. But then two that are alive renew and save one login. Reviews found four ways to lose the login that way, one after the other, each fixed and tested, and nobody could say that there's no fifth.

## Switching it off

`public/sw/fetching.json` says `{"on": true}`. The service worker reads it each time before it uses the login, never from a cache, and does nothing if it says anything else or can't be read. With `false` there and a deploy, it's off on all phones from the next message on, also where achat isn't opened. A new service worker alone could take a day to reach a phone. It costs one small request to our own host, which can see from it that a phone is getting a key. Our Worker passes that phone's push on anyway.

## Not holding up other notifications

Browsers deliver a push only once the one before is over. So the push ends as soon as "New message" is there, and getting the key goes on after that. The service worker stays awake for it by a message to itself. In Safari, where the text can't follow later, a notification waits for its text, and all messages of a minute share two seconds for that. After the server or the connection failed, nobody asks again for ten seconds, or for as long as the server says. Then those that still have time try again, except in Safari.

## Limits

The text can come up to 25 seconds after the notification. If its sender has deleted the message in that time, the text appears all the same. Asking the server about that would take another request with the login for each message.

It stays at "New message" for the first key between two devices that never exchanged one, if more than 100 messages between devices wait on the server (the next ones could only be had by deleting these), if the key comes after the message, and while achat is asleep in the background, once its access token has run out. Settings → "Notifications without the text" says which it was.
