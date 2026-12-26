# 17. Your devices

2026-12-26. **The list and signing out are built.** Comparing emoji comes next.

Settings lists where your account is signed in, which of those devices are verified, and how to sign one out. Until now that took Element.

## Signing out another device

- **On the server's own page**, such as account.matrix.org, which achat opens for exactly that device. achat never asks for the password. On a server without such a page it says so, and that Element can do it for a lost phone.
- **achat builds the address** from what the server says about its page ([specification](https://spec.matrix.org/latest/client-server-api/#account-management-url-discovery)). Rejected: the engine's `deleteDevice`. It gives the same address for matrix.org, but on other servers it first tries to sign the device out by itself.
- **Only from a device that can read the key backup.** Otherwise another device may hold the only copy of the keys, so achat gives the reason and leads to Recovery.
- **A lost or stolen phone** can't wait for that. So in that case there's a link to the server's page too, with a warning, and the person picks the device there.

## What it can't know

Even with the backup working, a device can have keys that it never uploaded, for example one that was offline. So there's always a warning before the server's page.

A device that isn't verified itself can't tell which others are, so it says nothing about them.
