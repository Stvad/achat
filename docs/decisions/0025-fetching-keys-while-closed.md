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

**What's left.** An old version can still be signed out in one case: it's opened just while the service worker's own renewal is on its way, although this achat has renewed the login before. It doesn't wait for that, and then the server can end its login. That's very rare: old versions hardly open any more once this one has run, and it comes down to a fraction of a second. Where the storage takes more than ten seconds to save a new login, achat uses it all the same, and closing it just then can sign it out. A login server that never takes a used refresh token again would sign a device out whenever an answer is lost. matrix.org's isn't like that, and achat allows no other. Being signed out loses no keys: signing in again brings them back.

## While achat is open, but asleep

2026-12-29. **Built, and waits for the owner's agreement**, because it touches the login.

A phone stops an achat that's in the background, and then its engine gets no keys. It still has its place, so the service worker left the login alone, and the notification stayed at "New message". On a real phone that was most of the notifications without a text.

Now the service worker gets the key itself if an open achat hasn't got it after three seconds. It doesn't have to know whether achat is asleep. The two share the login in a way that's safe whenever either of them goes on:

- **The engine says that it shares the login**, by a lock (`achat-shares-login`) of the same worker that has the engine's place. Beside an engine that doesn't, from an older version, the service worker does nothing, as before.
- **Whoever renews the login holds it** from before the request until the new one is on the device. If the phone stops achat in the middle of that, the service worker leaves the login alone until achat goes on.
- **Before the engine renews its login, it looks at the device.** If the service worker has saved a newer one, that's its answer, and the server isn't asked. It looks once more before a refusal counts (`src/engine/renewals.ts`).
- **The engine never writes an older login over that one**, such as the one that it has just started with (`src/engine/savedSession.ts`).
- The service worker renews a login only after the server has refused its access token. So it never takes one away that an open achat still uses.

- **Only what has been on the device can have been renewed there.** A login that the engine has just got from the server is newer than any that it finds. Otherwise a storage that doesn't answer in time could leave it with one that the server has ended.

An engine isn't stopped by this. Coming back to achat takes no longer, except in one case: its login has run out, and the service worker is just renewing it. Then the engine waits for that, mostly about a second, and on a very bad connection up to eight. So the service worker doesn't begin once achat is on the screen again.

If a phone stops achat exactly while that renews its login, and somebody opens another tab of achat meanwhile, that one waits nine seconds at each renewal until the first one goes on or ends.

**Rejected:**
- **Only reading with an access token that's still good.** It lasts five minutes from when the engine got it, and nobody renews it while achat is asleep. So this would help for at most five minutes after achat fell asleep, and for half of that on average. It's the first thing that the service worker tries anyway.
- **Giving up the engine when the page is frozen, and starting it again after that.** Each return after some minutes would be a new start. Chrome says `freeze` only when it stops a page itself. Android can also stop the whole browser, and then nobody hears of it.
- **Asking the page first whether it's awake.** One that answers can still fall asleep a moment later, with the same login in its hands. So safety can't depend on the answer, and with the rules above it needn't.

## Switching it off

`public/sw/fetching.json` says `{"on": true}`. The service worker reads it each time before it uses the login, never from a cache, and does nothing if it says anything else or can't be read. With `false` there and a deploy, it's off on all phones from the next message on, also where achat isn't opened. A new service worker alone could take a day to reach a phone. It costs one small request to our own host, which can see from it that a phone is getting a key. Our Worker passes that phone's push on anyway.

## Not holding up other notifications

Browsers deliver a push only once the one before is over. So the push ends as soon as "New message" is there, and getting the key goes on after that. The service worker stays awake for it by a message to itself. In Safari, where the text can't follow later, a notification waits for its text, and all messages of a minute share two seconds for that. After the server or the connection failed, nobody asks again for ten seconds, or for as long as the server says. Then those that still have time try again, except in Safari.

## Limits

The text can come up to 25 seconds after the notification. If its sender has deleted the message in that time, the text appears all the same. Asking the server about that would take another request with the login for each message.

It stays at "New message" for the first key between two devices that never exchanged one, if more than 100 messages between devices wait on the server (the next ones could only be had by deleting these), if the key comes after the message, and in the first message after an update while an older achat is still open in the background. Settings → "Notifications without the text" says which it was.
