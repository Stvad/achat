# 17. Your devices

2026-12-26. **Built.** For other people, see [decision 19](0019-verifying-people.md).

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
- The engine also calls off two requests that are open at once. So achat takes back the new device's request, and waits for that, before it sends its own. If both devices ask at the same moment anyway, the one with the keys asks once more by itself. The signs of that aren't exact: rarely it asks again after a "No", or reads a crossing as a "No". Then "Try again" helps.
- On a poor connection, messages can overtake each other. Then a request can be called off by the end of the one before, and "Ask again" appears. Or both sides hang at "Almost done", and give up after a minute. Nothing is half verified then, and trying again works.
- Element doesn't have the key for reminders, so it can't pass it on. Then Settings asks for the recovery key once. Between two achats it comes along.
- Whoever is signed in to the account can stop every comparison by sending requests, because the engine calls off both of two. The recovery key works all the same.
- Two new devices that wait at the same time can take up each other's request. That ends in "That didn't finish", since neither has keys.

## What it can't know

Even with the backup working, a device can have keys that it never uploaded, for example one that was offline. So there's always a warning before the server's page.

A device that isn't verified itself can't tell which others are, so it says nothing about them.
