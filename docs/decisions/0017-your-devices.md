# 17. Your devices

2026-12-26. **Built.** For other people, see [decision 21](0021-verifying-people.md).

Settings lists where your account is signed in, which of those devices are verified, and how to sign one out. A new device can get the keys from another one by comparing emoji, instead of from the recovery key. Until now all that took Element.

## Signing out another device

- **On the server's own page**, such as account.matrix.org, which achat opens for exactly that device. achat never asks for the password. On a server without such a page it says so, and that Element can do it for a lost phone.
- **achat builds the address** from what the server says about its page ([specification](https://spec.matrix.org/latest/client-server-api/#account-management-url-discovery)). Rejected: the engine's `deleteDevice`. It gives the same address for matrix.org, but on other servers it first tries to sign the device out by itself.
- **Only from a device that can read the key backup.** Otherwise another device may hold the only copy of the keys, so achat gives the reason and leads to Recovery.
- **A lost or stolen phone** can't wait for that. So in that case there's a link to the server's page too, with a warning, and the person picks the device there.

## Comparing emoji

- **Whoever is verified gets the account's keys.** So a device that has them never accepts a request. It only starts a comparison, with a device picked from the list by its name and when it was last used.
- **When a new device asks**, there's only a line above the room list: "Did you just sign in somewhere?" "Yes" leads to the list. "No" declines, says what to do, and keeps further questions away for a day, because whoever knows the password can ask again and again.
- **The new device** takes up a comparison by itself only while "Use another device" is open on it. It has no keys to give away.
- **Nothing is confirmed without a tap on both sides.** If the emoji differ, the other side is told, and warns too.
- Requests from other accounts are ignored.

Rejected: accepting requests, as Element does, with a question that says who asks. The engine doesn't tell which device it is, and the server doesn't know when one was signed in. Telling them apart would take a new engine build, and people would still learn to say yes to a question that anyone with the password can bring up.

Seen while trying it on the test server:

- Only the side that asked may begin the comparison. If both do at the same moment, the engine calls off both.
- The engine also calls off two requests that are open at once. So achat takes back the new device's request, and waits for that, before it sends its own. If both devices ask at the same moment anyway, the one with the keys asks again by itself, up to twice: on a slow connection the first request can arrive after the news that it's called off, and the second one crosses with it. The signs of that aren't exact: rarely it asks again after a "No", or reads a crossing as a "No". Then "Try again" helps.
- On a poor connection, messages can overtake each other. Then a request can be called off by the end of the one before, and "Ask again" appears. The last two messages are a case of their own, below.
- The engine drops a request from a device whose keys it hasn't fetched yet, and nothing tells the device that asked. So after 15 seconds without an answer, achat offers "Ask again" there too. Not by itself, because that calls off the first request, which someone may be about to accept.
- Element doesn't have the key for reminders, so it can't pass it on. Then Settings asks for the recovery key once. Between two achats it comes along.
- The other device can lack the key of the backup, or have one that doesn't fit, or a request can fail when it arrives. Then this device is verified, but not connected to the backup. It's the same after another app replaced, deleted or turned off the backup. After five seconds in which the backup may still come, achat says so, and that new messages may be lost with the device. If only a request failed, opening achat again is enough, because the engine then tries once more. Otherwise achat asks for the recovery key, which also finds out what's wrong. "Later" counts until that's solved, for a week at most.
- Whoever is signed in to the account can stop every comparison by sending requests, because the engine calls off both of two. The recovery key works all the same.
- Two new devices that wait at the same time can take up each other's request. That ends in "That didn't finish", since neither has keys.

## When the end of a comparison gets lost

2026-12-28. Each side confirms the emoji ("mac") and then says that it has the other's confirmation ("done"). The engine's library sends the two by ways that don't wait for each other, and drops a "done" that comes first. If both people press at nearly the same moment, one device says "Verified", and the other waits for a minute until the library gives up. With the order forced, that happens each time, also with Element's library. By then the one that finished has signed the other, which counts as verified and has no keys.

- **achat keeps the order.** In the worker, a "done" waits for a "mac" that's on its way (`src/engine/verificationOrder.ts`), for ten seconds at most each, because the engine asks for nothing new meanwhile. The requests for the account's keys wait for the "done", also while it's only due, so for twenty seconds at most. The other device drops one that comes before the "done", because it hasn't verified this device yet, and the engine asks only once. Then this device counts as verified, and some of its keys never come. For another person, the messages are encrypted in the chat with them and can't be told apart there. So in each chat, whatever is encrypted goes out one after the other, with the same limit. It can still happen if a message is lost, or with another app.
- **Nobody waits in silence.** After 15 seconds achat says what may be the matter and offers "Start again", without calling anything off, because the other person may still be looking. A device that counts as verified by then says after five that its keys didn't arrive, so that nobody cancels in the belief that nothing was verified. After 100 seconds it ends by itself, also without a connection.
- **Cancelling on the device with the keys, after "They match",** can come too late, because the engine may have signed the other one by then. So that device's row in the list says that it may count as verified, and to sign it out if in doubt.
- **Only what both confirmed counts.** Then a late answer still does, and a warning that the emoji differ even after it gave up. Keys that come another way, such as with the recovery key, end the waiting on the device that lacked them.
- **A device that counts as verified and has no keys can compare again.** Not if the engine says that it has any, and that's asked once more right before.
- **The device with the keys** offers "Verify again" only while another one asks, and only if none of the others is new, or after "It's one that's verified already".

Rejected: sending the "done" once more from achat. It would be a message of the library's protocol that the library doesn't know of. The right place is the library, which could remember a "done" that comes early.

## What it can't know

Even with the backup working, a device can have keys that it never uploaded, for example one that was offline. So there's always a warning before the server's page.

A device that isn't verified itself can't tell which others are, so it says nothing about them.
